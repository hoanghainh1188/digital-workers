import { createHash, timingSafeEqual } from 'node:crypto';
import {
  afterCommit,
  parseZaloUpdate,
  type ZaloChannel,
  type ZaloParsedUpdate,
} from '@dw/channels';
import { CHANNEL_TEXTS } from '@dw/core';
import {
  bumpActivity,
  type CompanyTx,
  channelUpdates,
  memberByChatUser,
  type WebhookChannel,
  withCompany,
  workerChannelForWebhook,
} from '@dw/db';
import {
  type Dispatched,
  directConversation,
  done,
  mayReply,
  nowMs,
  type ReplyThrottle,
  receive,
  sendLinkInstructions,
  storeNotice,
  type WebhookDeps,
  type WebhookResult,
} from './webhook.ts';

/**
 * POST /webhooks/zalo/:workerChannelId (change add-channel-zalo-dm design D2, D3). Same path
 * as Telegram: the channel comes from the URL and is authenticated by its secret; company and
 * worker come from the channel; one transaction per update. Zalo never resends an update the
 * webhook failed on (zalo-probe 0.3), so instead of a dead-letter count the sender is asked
 * to send again — only once the secret matched and the channel is active.
 */

export interface ZaloWebhookDeps extends WebhookDeps {
  /** Sends the "send again" reply after a failed update. */
  readonly zalo?: Pick<ZaloChannel, 'sendNotice'>;
  /** At most one "send again" reply per bot and chat a minute (D2). */
  readonly zaloResendReplies?: ReplyThrottle;
  /** Zalo approval commands (`1|2 <mã> [xác nhận]`, D7); null when the text is not one. */
  readonly zaloCommand?: (
    tx: CompanyTx,
    channel: WebhookChannel,
    input: { readonly memberId: string; readonly text: string },
  ) => Promise<Dispatched | null>;
}

const sha256 = (value: string) => createHash('sha256').update(value).digest();

/** Authenticates the request; null means 401 (no detail on purpose). */
export async function zaloWebhookChannel(
  deps: Pick<WebhookDeps, 'database'>,
  channelId: string,
  secretHeader: string | undefined,
): Promise<WebhookChannel | null> {
  const channel = await workerChannelForWebhook(deps.database, channelId);
  if (channel?.kind !== 'zalo' || channel.status === 'disconnected') return null;
  // A missing header is hashed like any other value: equal length, constant time (D2).
  const given = sha256(secretHeader ?? '');
  const ok =
    given.length === channel.webhookSecretHash.length &&
    timingSafeEqual(given, channel.webhookSecretHash);
  return ok ? channel : null;
}

type ZaloMessage = Extract<ZaloParsedUpdate, { kind: 'message' }>;

export async function handleZaloUpdate(
  deps: ZaloWebhookDeps,
  channel: WebhookChannel,
  body: unknown,
): Promise<WebhookResult> {
  const parsed = parseZaloUpdate(body);
  if (parsed.kind === 'ignore') {
    // Groups, bots, unsupported and the webhook test: 200, nothing stored, no reply (D3).
    if (parsed.reason === 'unknown_event') {
      deps.logger?.error(
        { workerChannelId: channel.id, eventName: parsed.eventName?.slice(0, 64) },
        'zalo update ignored',
      );
    } else if (parsed.reason === 'invalid') {
      deps.logger?.error({ workerChannelId: channel.id }, 'zalo update unparsable');
    }
    return { status: 200, handled: parsed.reason };
  }
  let outcome: Dispatched;
  try {
    outcome = await withCompany(deps.database, channel.companyId, async (tx) => {
      const seen = await tx
        .insert(channelUpdates)
        .values({
          companyId: channel.companyId,
          workerChannelId: channel.id,
          updateId: parsed.updateId,
        })
        .onConflictDoNothing()
        .returning({ updateId: channelUpdates.updateId });
      if (seen.length === 0) return done('duplicate');
      return directMessage(deps, tx, channel, parsed);
    });
  } catch (error) {
    deps.logger?.error({ workerChannelId: channel.id }, 'zalo update failed');
    askToResend(deps, channel, parsed.chatId);
    throw error;
  }
  if (outcome.throttled) deps.linkReplies?.record(outcome.throttled, nowMs(deps));
  if (outcome.zaloReply) await sendReply(deps, channel, parsed.chatId, outcome.zaloReply);
  if (outcome.budget) {
    await afterCommit(deps, channel.companyId, { start: null, budget: outcome.budget });
  }
  return { status: 200, handled: outcome.handled };
}

/** An approval command's answer, after commit (D7); a lost answer is asked again by the person. */
async function sendReply(
  deps: ZaloWebhookDeps,
  channel: WebhookChannel,
  chatId: string,
  text: string,
): Promise<void> {
  // Awaited like a Telegram button's answer; a failure never undoes the committed decision.
  await deps.zalo
    ?.sendNotice({ companyId: channel.companyId, workerChannelId: channel.id, chatId, text })
    .catch(() => deps.logger?.error({ workerChannelId: channel.id }, 'zalo command reply failed'));
}

/** Fire and forget, outside the rolled-back transaction; never mentions the message (D2). */
function askToResend(deps: ZaloWebhookDeps, channel: WebhookChannel, chatId: string): void {
  if (!deps.zalo || channel.status !== 'active') return;
  const key = `${channel.id}:${chatId}`;
  const at = nowMs(deps);
  if (deps.zaloResendReplies && !deps.zaloResendReplies.allowed(key, at)) return;
  deps.zaloResendReplies?.record(key, at);
  void deps.zalo
    .sendNotice({
      companyId: channel.companyId,
      workerChannelId: channel.id,
      chatId,
      text: CHANNEL_TEXTS.receiveFailed(),
    })
    .catch(() => undefined);
}

async function directMessage(
  deps: ZaloWebhookDeps,
  tx: CompanyTx,
  channel: WebhookChannel,
  update: ZaloMessage,
): Promise<Dispatched> {
  // Zalo links belong to one bot (D9).
  const memberId = await memberByChatUser(tx, 'zalo', update.sender.id, channel.botExternalId);
  if (!memberId) {
    // Not linked: instructions only — no content stored, no Task. Counted for the monitor
    // even when the reply is throttled (change 11 D12).
    await bumpActivity(tx, channel.workerId, 'strangerMessages');
    const key = `${channel.id}:${update.sender.id}`;
    if (!mayReply(deps, key)) return done('link_throttled');
    await sendLinkInstructions(deps, tx, channel, 'zalo', update.sender, update.chatId);
    return { handled: 'link_instructions', budget: null, throttled: key };
  }
  // An approval command is read before anything is stored (D7).
  if (update.content.type === 'text') {
    const command = await deps.zaloCommand?.(tx, channel, {
      memberId,
      text: update.content.text,
    });
    if (command) return command;
  }
  const conversationId = await directConversation(tx, channel, memberId, update.chatId, 'zalo');
  switch (update.content.type) {
    case 'file':
      await storeNotice(deps, tx, channel.companyId, conversationId, CHANNEL_TEXTS.textOnly());
      return done('text_only');
    case 'link':
      // link_url, title and description are not stored (D3).
      await storeNotice(
        deps,
        tx,
        channel.companyId,
        conversationId,
        CHANNEL_TEXTS.zaloLinkMessage(),
      );
      return done('link_message');
    case 'text': {
      return receive(
        deps,
        tx,
        channel,
        {
          text: update.content.text,
          chatId: update.chatId,
          messageId: update.messageId,
          source: 'zalo',
        },
        { conversationId, memberId, senderMemberId: undefined },
      );
    }
  }
}
