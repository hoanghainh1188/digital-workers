import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import {
  afterCommit,
  type IntakeWorker,
  type ParsedUpdate,
  parseTelegramUpdate,
  receiveInTransaction,
  type TelegramChannel,
} from '@dw/channels';
import {
  CHANNEL_MESSAGE_NAMESPACE,
  CHANNEL_TEXTS,
  type CoalesceWindow,
  LINK_CODE_TTL_MS,
  LINK_CODES_PER_HOUR,
  linkCodeFor,
  linkCodeHash,
  uuidV5,
} from '@dw/core';
import {
  bumpActivity,
  type CompanyTx,
  channelIdentities,
  channelLinkCodes,
  channelUpdateFailures,
  channelUpdates,
  chatConversations,
  chatGroups,
  type Database,
  insertMessage,
  lockConversation,
  type WebhookChannel,
  withCompany,
  workerChannelForWebhook,
} from '@dw/db';
import { and, count, eq, gt, isNull, sql } from '@dw/db/drizzle';
import type { ApprovalQueue, ChannelQueue, TaskQueue } from '@dw/db/queue';
import { approvalCallback, type CallbackEffect } from './approval-callback.ts';

/**
 * POST /webhooks/telegram/:workerChannelId (change add-channel-telegram design D2, D5–D7).
 * The channel comes from the URL and is authenticated by its secret; company and worker
 * come from the channel, never from the update. Everything an update causes — the "seen"
 * row, messages, codes, groups and jobs — commits together or not at all (0.2 #161).
 */

/** Groups waiting for registration per bot (0.2 #157). */
export const MAX_PENDING_GROUPS = 10;
const PENDING_GROUP_DAYS = 7;

export interface WebhookDeps {
  readonly database: Pick<Database, 'db' | 'pool'>;
  readonly window: CoalesceWindow;
  readonly queue: TaskQueue;
  readonly channels: ChannelQueue;
  /** `deriveLinkKey(ENCRYPTION_KEY)`. */
  readonly linkKey: Buffer;
  readonly onBudgetExhausted?: (companyId: string, worker: IntakeWorker) => Promise<void>;
  readonly onQueueError?: (error: unknown) => void;
  readonly now?: () => Date;
  /**
   * Fixed replies to an unlinked person: at most one per bot and person every `gapMs`, so a
   * flood of messages cannot fill the job queue (security review, 0.2 #163).
   */
  readonly linkReplies?: ReplyThrottle;
  /** Logs a dropped update (ids and counts only, never content). */
  readonly logger?: { readonly error: (fields: Record<string, unknown>, message: string) => void };
  /** Approval buttons (change add-approval-inbox D11): decisions enqueue execute / sync. */
  readonly approvals: ApprovalQueue;
  /** Answers a button press and edits its message, after commit. */
  readonly telegram?: Pick<TelegramChannel, 'answerCallback' | 'updateApproval' | 'editKeyboard'>;
}

/** Failed tries after which an update is dropped (0.2 #165). */
export const MAX_UPDATE_FAILURES = 5;

/** In memory: there is one api process (NFR-10). Keys are dropped once their gap ends. */
export interface ReplyThrottle {
  readonly allowed: (key: string, atMs: number) => boolean;
  readonly record: (key: string, atMs: number) => void;
}

export function createReplyThrottle(gapMs = 30_000, maxEntries = 50_000): ReplyThrottle {
  const last = new Map<string, number>();
  return {
    allowed: (key, atMs) => {
      const at = last.get(key);
      return at === undefined || atMs - at >= gapMs;
    },
    record: (key, atMs) => {
      if (last.size >= maxEntries) {
        for (const [k, at] of last) if (atMs - at >= gapMs) last.delete(k);
        if (last.size >= maxEntries) last.clear();
      }
      last.set(key, atMs);
    },
  };
}

export type WebhookResult =
  | { readonly status: 200; readonly handled: string }
  | { readonly status: 401 };

const sha256 = (value: string) => createHash('sha256').update(value).digest();

function secretMatches(channel: WebhookChannel, header: string | undefined): boolean {
  if (!header) return false;
  const given = sha256(header);
  return (
    given.length === channel.webhookSecretHash.length &&
    timingSafeEqual(given, channel.webhookSecretHash)
  );
}

/** Authenticates the request; null means 401 (no detail on purpose). */
export async function webhookChannel(
  deps: Pick<WebhookDeps, 'database'>,
  channelId: string,
  secretHeader: string | undefined,
): Promise<WebhookChannel | null> {
  const channel = await workerChannelForWebhook(deps.database, channelId);
  if (channel?.kind !== 'telegram' || channel.status === 'disconnected') return null;
  return secretMatches(channel, secretHeader) ? channel : null;
}

export async function handleTelegramUpdate(
  deps: WebhookDeps,
  channel: WebhookChannel,
  body: unknown,
): Promise<WebhookResult> {
  const parsed = parseTelegramUpdate(body, {
    id: Number(channel.botExternalId),
    username: channel.botUsername,
  });
  if (parsed.updateId === null) return { status: 200, handled: 'invalid' };
  const updateId = parsed.updateId;
  const key = and(
    eq(channelUpdateFailures.workerChannelId, channel.id),
    eq(channelUpdateFailures.updateId, updateId),
  );
  let outcome: Dispatched;
  try {
    outcome = await withCompany(deps.database, channel.companyId, async (tx) => {
      const seen = await tx
        .insert(channelUpdates)
        .values({ companyId: channel.companyId, workerChannelId: channel.id, updateId })
        .onConflictDoNothing()
        .returning({ updateId: channelUpdates.updateId });
      if (seen.length === 0) return done('duplicate');
      const [failed] = await tx
        .select({ failures: channelUpdateFailures.failures })
        .from(channelUpdateFailures)
        .where(key);
      if ((failed?.failures ?? 0) >= MAX_UPDATE_FAILURES) {
        // Keep the "seen" row and nothing else: Telegram stops redelivering it (#165).
        deps.logger?.error(
          { workerChannelId: channel.id, updateId, failures: failed?.failures },
          'telegram update dead_letter',
        );
        return done('dead_letter');
      }
      return dispatch(deps, tx, channel, parsed);
    });
  } catch (error) {
    // Counted outside the failed transaction, which rolled back (#165).
    await withCompany(deps.database, channel.companyId, (tx) =>
      tx
        .insert(channelUpdateFailures)
        .values({ companyId: channel.companyId, workerChannelId: channel.id, updateId })
        .onConflictDoUpdate({
          target: [channelUpdateFailures.workerChannelId, channelUpdateFailures.updateId],
          set: {
            failures: sql`${channelUpdateFailures.failures} + 1`,
            lastFailedAt: sql`now()`,
          },
        }),
    ).catch(() => undefined);
    throw error;
  }
  // Only a committed reply counts against the throttle: a rolled-back update is answered on retry.
  if (outcome.throttled) deps.linkReplies?.record(outcome.throttled, nowMs(deps));
  if (outcome.budget) {
    await afterCommit(deps, channel.companyId, { start: null, budget: outcome.budget });
  }
  if (outcome.callback) await answerPress(deps, channel, outcome.callback);
  return { status: 200, handled: outcome.handled };
}

export interface Dispatched {
  readonly handled: string;
  readonly budget: IntakeWorker | null;
  /** Throttle key of a fixed reply to an unlinked person sent by this update. */
  readonly throttled?: string;
  /** A button press: what to answer and which message to edit, after commit. */
  readonly callback?: CallbackEffect;
  /** A Zalo approval command's answer, sent after commit and not stored (add-channel-zalo-dm D7). */
  readonly zaloReply?: string;
}

/** Bot API calls of a button press, made only once the decision is committed. */
async function answerPress(
  deps: WebhookDeps,
  channel: WebhookChannel,
  effect: CallbackEffect,
): Promise<void> {
  if (!deps.telegram) return;
  try {
    if (effect.edit) {
      await deps.telegram.updateApproval(
        {
          companyId: channel.companyId,
          chatExternalId: effect.edit.chatId,
          workerChannelId: channel.id,
        },
        effect.edit.messageId,
        effect.edit.card,
      );
    }
    if (effect.keyboard) {
      await deps.telegram.editKeyboard({
        companyId: channel.companyId,
        workerChannelId: channel.id,
        chatId: effect.keyboard.chatId,
        messageId: effect.keyboard.messageId,
        keyboard: effect.keyboard.keyboard,
      });
    }
    await deps.telegram.answerCallback(
      channel.companyId,
      channel.id,
      effect.callbackId,
      effect.answer,
    );
  } catch (error) {
    deps.logger?.error(
      { workerChannelId: channel.id, error: error instanceof Error ? error.name : 'unknown' },
      'telegram button answer failed',
    );
  }
}

export const nowMs = (deps: Pick<WebhookDeps, 'now'>) => (deps.now?.() ?? new Date()).getTime();

/** False when this person got a fixed reply from this bot too recently. */
export function mayReply(deps: WebhookDeps, key: string): boolean {
  return deps.linkReplies?.allowed(key, nowMs(deps)) ?? true;
}

export const done = (handled: string): Dispatched => ({ handled, budget: null });

async function dispatch(
  deps: WebhookDeps,
  tx: CompanyTx,
  channel: WebhookChannel,
  update: ParsedUpdate,
): Promise<Dispatched> {
  switch (update.kind) {
    case 'ignore':
      return done(update.reason);
    case 'migrated':
      await tx
        .update(chatGroups)
        .set({ externalChatId: update.toChatId, updatedAt: sql`now()` })
        .where(
          and(
            eq(chatGroups.workerChannelId, channel.id),
            eq(chatGroups.externalChatId, update.fromChatId),
          ),
        );
      await tx
        .update(chatConversations)
        .set({ externalChatId: update.toChatId })
        .where(
          and(
            eq(chatConversations.workerChannelId, channel.id),
            eq(chatConversations.externalChatId, update.fromChatId),
          ),
        );
      return done('migrated');
    case 'membership':
      if (update.chat.type !== 'group') return done('membership_direct');
      return update.joined
        ? done(await groupJoined(deps, tx, channel, update.chat, update.by.id))
        : done(await groupLeft(tx, channel, update.chat.id));
    case 'message':
      return update.chat.type === 'group'
        ? groupMessage(deps, tx, channel, update)
        : directMessage(deps, tx, channel, update);
    case 'callback': {
      const pressed = await approvalCallback(
        tx,
        update,
        { workerId: channel.workerId, workerChannelId: channel.id },
        deps.approvals,
      );
      return { handled: pressed.handled, budget: null, callback: pressed.effect };
    }
  }
}

type MessageUpdate = Extract<ParsedUpdate, { kind: 'message' }>;

async function identityOf(tx: CompanyTx, externalUserId: string) {
  const [row] = await tx
    .select({ memberId: channelIdentities.memberId })
    .from(channelIdentities)
    .where(
      and(
        eq(channelIdentities.kind, 'telegram'),
        eq(channelIdentities.externalUserId, externalUserId),
      ),
    );
  return row ?? null;
}

// ── 1:1 ──────────────────────────────────────────────────────────────────────

async function directMessage(
  deps: WebhookDeps,
  tx: CompanyTx,
  channel: WebhookChannel,
  update: MessageUpdate,
): Promise<Dispatched> {
  const identity = await identityOf(tx, update.sender.id);
  if (!identity) {
    // Not linked: instructions only — no content stored, no Task (FR-05-03). Counted for
    // the monitor even when the reply is throttled (D12).
    await bumpActivity(tx, channel.workerId, 'strangerMessages');
    const key = `${channel.id}:${update.sender.id}`;
    if (!mayReply(deps, key)) return done('link_throttled');
    await sendLinkInstructions(deps, tx, channel, 'telegram', update.sender, update.chat.id);
    return { handled: 'link_instructions', budget: null, throttled: key };
  }
  const conversationId = await directConversation(tx, channel, identity.memberId, update.chat.id);
  if (update.hasMedia || update.text === '') {
    await storeNotice(deps, tx, channel.companyId, conversationId, CHANNEL_TEXTS.textOnly());
    return done('text_only');
  }
  return receive(deps, tx, channel, telegramText(update), {
    conversationId,
    memberId: identity.memberId,
    senderMemberId: undefined,
  });
}

/** A link code (reused while valid, at most LINK_CODES_PER_HOUR) and the instructions job. */
export async function sendLinkInstructions(
  deps: WebhookDeps,
  tx: CompanyTx,
  channel: WebhookChannel,
  kind: 'telegram' | 'zalo',
  sender: { readonly id: string; readonly displayName: string; readonly username?: string | null },
  chatId: string,
): Promise<void> {
  const now = deps.now?.() ?? new Date();
  // Zalo user ids differ per bot (D9): a Zalo code belongs to the bot that made it.
  const mine = and(
    eq(channelLinkCodes.kind, kind),
    eq(channelLinkCodes.externalUserId, sender.id),
    ...(kind === 'zalo' ? [eq(channelLinkCodes.workerChannelId, channel.id)] : []),
  );
  const [valid] = await tx
    .select({ id: channelLinkCodes.id })
    .from(channelLinkCodes)
    .where(and(mine, isNull(channelLinkCodes.usedAt), gt(channelLinkCodes.expiresAt, now)))
    .orderBy(sql`${channelLinkCodes.createdAt} desc`)
    .limit(1);
  let codeId = valid?.id ?? null;
  if (!codeId) {
    const [made] = await tx
      .select({ n: count() })
      .from(channelLinkCodes)
      .where(and(mine, gt(channelLinkCodes.createdAt, new Date(now.getTime() - 3_600_000))));
    if ((made?.n ?? 0) < LINK_CODES_PER_HOUR) {
      codeId = randomUUID();
      await tx.insert(channelLinkCodes).values({
        id: codeId,
        companyId: channel.companyId,
        workerChannelId: channel.id,
        kind,
        externalUserId: sender.id,
        displayName: sender.displayName,
        username: sender.username ?? null,
        codeHash: linkCodeHash(linkCodeFor(deps.linkKey, codeId)),
        expiresAt: new Date(now.getTime() + LINK_CODE_TTL_MS),
      });
    }
  }
  await deps.channels.send(
    {
      kind: 'link_instructions',
      companyId: channel.companyId,
      workerChannelId: channel.id,
      chatId,
      codeId,
    },
    { tx },
  );
}

export async function directConversation(
  tx: CompanyTx,
  channel: WebhookChannel,
  memberId: string,
  chatId: string,
  kind: 'telegram' | 'zalo' = 'telegram',
): Promise<string> {
  const find = async () => {
    const [row] = await tx
      .select({ id: chatConversations.id })
      .from(chatConversations)
      .where(
        and(
          eq(chatConversations.workerId, channel.workerId),
          eq(chatConversations.memberId, memberId),
          eq(chatConversations.kind, kind),
          eq(chatConversations.status, 'open'),
          isNull(chatConversations.chatGroupId),
        ),
      );
    return row?.id ?? null;
  };
  const existing = await find();
  if (existing) {
    // A new bot of the same worker answers in its own chat.
    await tx
      .update(chatConversations)
      .set({ workerChannelId: channel.id, externalChatId: chatId })
      .where(eq(chatConversations.id, existing));
    return existing;
  }
  const [created] = await tx
    .insert(chatConversations)
    .values({
      companyId: channel.companyId,
      workerId: channel.workerId,
      memberId,
      kind,
      workerChannelId: channel.id,
      externalChatId: chatId,
    })
    .onConflictDoNothing()
    .returning({ id: chatConversations.id });
  const id = created?.id ?? (await find());
  if (!id) throw new Error('direct conversation vanished');
  return id;
}

// ── Groups ───────────────────────────────────────────────────────────────────

async function groupRow(tx: CompanyTx, channelId: string, chatId: string) {
  const [row] = await tx
    .select()
    .from(chatGroups)
    .where(and(eq(chatGroups.workerChannelId, channelId), eq(chatGroups.externalChatId, chatId)));
  return row ?? null;
}

/**
 * The bot joined a group (or wrote in one it did not know). Registered → nothing; rejected →
 * leave again silently; otherwise a pending group within the limit, else leave (0.2 #157).
 */
async function groupJoined(
  deps: WebhookDeps,
  tx: CompanyTx,
  channel: WebhookChannel,
  chat: { readonly id: string; readonly title: string },
  addedBy: string | null,
): Promise<string> {
  // Two updates racing for the 10th place must not both get it.
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${channel.id}, 11))`);
  const existing = await groupRow(tx, channel.id, chat.id);
  if (existing?.status === 'registered' || existing?.status === 'pending') return 'group_known';
  const leave = (groupId: string) =>
    deps.channels.send({ kind: 'leave_group', companyId: channel.companyId, groupId }, { tx });
  if (existing?.status === 'rejected') {
    await leave(existing.id);
    return 'group_rejected';
  }
  const [pending] = await tx
    .select({ n: count() })
    .from(chatGroups)
    .where(and(eq(chatGroups.workerChannelId, channel.id), eq(chatGroups.status, 'pending')));
  const full = (pending?.n ?? 0) >= MAX_PENDING_GROUPS;
  const values = full
    ? { status: 'left' as const, leftReason: 'pending_limit' }
    : { status: 'pending' as const, leftReason: null };
  const groupId =
    existing?.id ??
    (
      await tx
        .insert(chatGroups)
        .values({
          companyId: channel.companyId,
          workerChannelId: channel.id,
          externalChatId: chat.id,
          title: chat.title.slice(0, 255) || chat.id,
          addedByExternalId: addedBy,
          ...values,
        })
        .returning({ id: chatGroups.id })
    )[0]?.id;
  if (!groupId) throw new Error('group not stored');
  if (existing) {
    await tx
      .update(chatGroups)
      .set({
        ...values,
        title: chat.title.slice(0, 255) || existing.title,
        addedByExternalId: addedBy,
        adminsNotifiedAt: null,
        decidedAt: null,
        decidedByMemberId: null,
        updatedAt: sql`now()`,
      })
      .where(eq(chatGroups.id, groupId));
  }
  if (full) {
    await leave(groupId);
    return 'group_over_limit';
  }
  const now = deps.now?.() ?? new Date();
  const nextHour = new Date(Math.floor(now.getTime() / 3_600_000) * 3_600_000 + 3_600_000);
  await deps.channels.send(
    { kind: 'group_not_registered', companyId: channel.companyId, groupId },
    { tx },
  );
  // One e-mail per company per hour lists every new group (0.2 #157).
  await deps.channels.send(
    { kind: 'group_alert', companyId: channel.companyId },
    { tx, startAfter: nextHour, singletonKey: `${channel.companyId}:${nextHour.toISOString()}` },
  );
  await deps.channels.send(
    { kind: 'group_expire', companyId: channel.companyId, groupId },
    { tx, startAfter: new Date(now.getTime() + PENDING_GROUP_DAYS * 86_400_000) },
  );
  return 'group_pending';
}

async function groupLeft(tx: CompanyTx, channel: WebhookChannel, chatId: string): Promise<string> {
  await tx
    .update(chatGroups)
    .set({ status: 'left', leftReason: 'kicked', updatedAt: sql`now()` })
    .where(
      and(
        eq(chatGroups.workerChannelId, channel.id),
        eq(chatGroups.externalChatId, chatId),
        sql`${chatGroups.status} IN ('pending', 'registered')`,
      ),
    );
  return 'group_left';
}

async function groupMessage(
  deps: WebhookDeps,
  tx: CompanyTx,
  channel: WebhookChannel,
  update: MessageUpdate,
): Promise<Dispatched> {
  const group = await groupRow(tx, channel.id, update.chat.id);
  if (!group) {
    // Added before the webhook was set: handle as a join (D6).
    return done(await groupJoined(deps, tx, channel, update.chat, null));
  }
  // Unregistered groups are not served at all, mentions included (FR-05-05).
  if (group.status !== 'registered') return done('group_not_registered');
  // Not for the worker: dropped, nothing stored (FR-05-04, 0.2 #151).
  if (!update.addressed) return done('not_addressed');
  const identity = await identityOf(tx, update.sender.id);
  if (!identity) {
    await bumpActivity(tx, channel.workerId, 'strangerMessages');
    const key = `${channel.id}:${update.sender.id}`;
    if (!mayReply(deps, key)) return done('link_throttled');
    await deps.channels.send(
      {
        kind: 'link_in_group',
        companyId: channel.companyId,
        workerChannelId: channel.id,
        chatId: update.chat.id,
        replyTo: update.messageId,
      },
      { tx },
    );
    return { handled: 'link_in_group', budget: null, throttled: key };
  }
  const conversationId = await groupConversation(tx, channel, group.id, update.chat.id);
  if (update.hasMedia || update.text === '') {
    await storeNotice(deps, tx, channel.companyId, conversationId, CHANNEL_TEXTS.textOnly());
    return done('text_only');
  }
  return receive(deps, tx, channel, telegramText(update), {
    conversationId,
    memberId: identity.memberId,
    senderMemberId: identity.memberId,
  });
}

async function groupConversation(
  tx: CompanyTx,
  channel: WebhookChannel,
  groupId: string,
  chatId: string,
): Promise<string> {
  const find = async () => {
    const [row] = await tx
      .select({ id: chatConversations.id })
      .from(chatConversations)
      .where(and(eq(chatConversations.chatGroupId, groupId), eq(chatConversations.status, 'open')));
    return row?.id ?? null;
  };
  const existing = await find();
  if (existing) return existing;
  const [created] = await tx
    .insert(chatConversations)
    .values({
      companyId: channel.companyId,
      workerId: channel.workerId,
      memberId: null,
      kind: 'telegram',
      workerChannelId: channel.id,
      externalChatId: chatId,
      chatGroupId: groupId,
    })
    .onConflictDoNothing()
    .returning({ id: chatConversations.id });
  const id = created?.id ?? (await find());
  if (!id) throw new Error('group conversation vanished');
  return id;
}

// ── Shared ───────────────────────────────────────────────────────────────────

const telegramText = (update: MessageUpdate): ReceivedText => ({
  text: update.text,
  chatId: update.chat.id,
  messageId: update.messageId,
  source: 'telegram',
});

export async function storeNotice(
  deps: WebhookDeps,
  tx: CompanyTx,
  companyId: string,
  conversationId: string,
  text: string,
): Promise<void> {
  await lockConversation(tx, conversationId);
  const { message } = await insertMessage(tx, {
    companyId,
    conversationId,
    taskId: null,
    role: 'notice',
    content: text,
    deliveryStatus: 'pending',
  });
  await deps.channels.deliver({ companyId, messageIds: [message.id] }, { tx });
}

/** What `receive` needs of an incoming chat-app message. */
export interface ReceivedText {
  readonly text: string;
  readonly chatId: string;
  readonly messageId: string;
  readonly source: 'telegram' | 'zalo';
}

export async function receive(
  deps: WebhookDeps,
  tx: CompanyTx,
  channel: WebhookChannel,
  update: ReceivedText,
  where: {
    readonly conversationId: string;
    readonly memberId: string;
    readonly senderMemberId: string | undefined;
  },
): Promise<Dispatched> {
  const outcome = await receiveInTransaction(tx, deps.window, {
    companyId: channel.companyId,
    workerId: channel.workerId,
    memberId: where.memberId,
    conversationId: where.conversationId,
    text: update.text,
    clientMessageId: uuidV5(
      `${channel.id}:${update.chatId}:${update.messageId}`,
      CHANNEL_MESSAGE_NAMESPACE,
    ),
    source: update.source,
    channel: 'real',
    senderMemberId: where.senderMemberId,
    externalMessageId: update.messageId,
  });
  const { result } = outcome;
  if (result.kind !== 'stored') return done(result.kind);
  if (result.notice) {
    await deps.channels.deliver(
      { companyId: channel.companyId, messageIds: [result.notice.id] },
      { tx },
    );
  }
  if (outcome.start) {
    await deps.queue.sendStart(
      { companyId: channel.companyId, taskId: outcome.start.taskId },
      outcome.start.afterMs,
      { tx },
    );
  }
  return {
    handled: result.taskId ? 'task' : result.notice ? 'notice' : 'stored',
    budget: outcome.budget,
  };
}
