import type { SecretBox } from '@dw/crypto';
import {
  type ConversationChannel,
  channelForSend,
  conversationChannel,
  type Database,
  insertMessage,
  lockConversation,
  markChannelError,
  pendingMessages,
  setDelivery,
  withCompany,
} from '@dw/db';
import { splitText } from './split-text.ts';
import { tokenAad } from './telegram.ts';
import type {
  ApprovalCard,
  ApprovalDestination,
  ChannelAdapter,
  ChannelTarget,
  OutgoingMessage,
} from './types.ts';
import { createZaloClient, type ZaloClient, type ZaloResult } from './zalo-client.ts';

/**
 * Zalo adapter (change add-channel-zalo-dm design D5, D10). 1:1 text only: no groups, no
 * buttons, no files, at most 2,000 UTF-16 units per message (zalo-probe 0.4). Each part of
 * an answer is stored `pending` before it is sent and ends `delivered` or `failed`, as on
 * Telegram (#159, #164, #162). Only `network` is retried: Zalo's 429 means the month's quota
 * is gone, so retrying cannot help.
 */

export const ZALO_MAX_TEXT_LENGTH = 2000;
const TOKEN_CACHE_MS = 5 * 60 * 1000;
const MAX_RETRIES = 3;
const MIN_GAP_MS = 1_000;

export interface ZaloLogger {
  readonly warn: (fields: Record<string, unknown>, message: string) => void;
}

export interface ZaloChannelOptions {
  readonly database: Pick<Database, 'db'>;
  readonly secrets: SecretBox;
  /** `ZALO_API_BASE`; the fake Zalo in tests. */
  readonly apiBase?: string;
  readonly logger: ZaloLogger;
  /** Called once when the channel's token stops working (401, D10). */
  readonly onTokenRevoked?: (companyId: string, workerChannelId: string) => Promise<void>;
  /** Called on every 429; the callee e-mails once a month per bot (D10). */
  readonly onQuotaExhausted?: (companyId: string, workerChannelId: string) => Promise<void>;
  readonly sleep?: (ms: number) => Promise<void>;
  readonly now?: () => number;
  /** Injected in tests. */
  readonly client?: ZaloClient;
}

export interface ZaloNotice {
  readonly companyId: string;
  readonly workerChannelId: string;
  readonly chatId: string;
  readonly text: string;
}

export type ZaloSendOutcome =
  | { readonly kind: 'delivered'; readonly messageId: string }
  | { readonly kind: 'failed'; readonly error: string };

interface StoredPart {
  readonly id: string;
  readonly content: string;
}

export interface ZaloChannel extends ChannelAdapter {
  readonly deliverStored: (companyId: string, messageIds: readonly string[]) => Promise<boolean>;
  readonly sendNotice: (notice: ZaloNotice) => Promise<ZaloSendOutcome>;
  /** Plain-text approval request (#021): the card text already says how to answer. */
  readonly sendApproval: NonNullable<ChannelAdapter['sendApproval']>;
  /** The client, for the api's Admin actions (getMe, setWebhook …). */
  readonly client: ZaloClient;
}

export function createZaloChannel(options: ZaloChannelOptions): ZaloChannel {
  const sleep = options.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  const now = options.now ?? Date.now;
  const client =
    options.client ?? createZaloClient({ apiBase: options.apiBase, logger: options.logger });
  const tokens = new Map<string, { token: string; updatedAt: number; at: number }>();
  const lastSent = new Map<string, number>();

  /** The token of an active channel, or null when the channel may not send (#162). */
  async function activeToken(companyId: string, channelId: string): Promise<string | null> {
    const row = await withCompany(options.database, companyId, (tx) =>
      channelForSend(tx, channelId),
    );
    if (row?.status !== 'active' || !row.tokenCiphertext) {
      tokens.delete(channelId);
      return null;
    }
    const cached = tokens.get(channelId);
    const updatedAt = row.updatedAt.getTime();
    if (cached && cached.updatedAt === updatedAt && now() - cached.at < TOKEN_CACHE_MS) {
      return cached.token;
    }
    const token = options.secrets.open(row.tokenCiphertext, tokenAad(channelId));
    tokens.set(channelId, { token, updatedAt, at: now() });
    return token;
  }

  async function pace(key: string): Promise<void> {
    const wait = (lastSent.get(key) ?? 0) + MIN_GAP_MS - now();
    if (wait > 0) await sleep(wait);
    lastSent.set(key, now());
  }

  /** One text to one chat with the retry policy of D5 / D10. */
  async function deliver(
    companyId: string,
    channelId: string,
    chatId: string,
    text: string,
  ): Promise<ZaloSendOutcome & { readonly attempts: number }> {
    let attempts = 0;
    for (;;) {
      const token = await activeToken(companyId, channelId);
      if (!token) return { kind: 'failed', error: 'channel_inactive', attempts };
      await pace(`${channelId}:${chatId}`);
      attempts += 1;
      const sent: ZaloResult<{ messageId: string }> = await client.sendMessage(token, {
        chatId,
        text,
      });
      if (sent.ok) return { kind: 'delivered', messageId: sent.result.messageId, attempts };
      const error = sent.code === null ? `zalo_${sent.kind}` : `zalo_${sent.code}`;
      if (sent.kind === 'invalid_token') {
        const first = await withCompany(options.database, companyId, (tx) =>
          markChannelError(tx, channelId),
        );
        tokens.delete(channelId);
        if (first && options.onTokenRevoked) {
          await options.onTokenRevoked(companyId, channelId).catch(() => undefined);
        }
        return { kind: 'failed', error, attempts };
      }
      if (sent.kind === 'quota') {
        await options.onQuotaExhausted?.(companyId, channelId).catch(() => undefined);
        return { kind: 'failed', error, attempts };
      }
      // 5xx may have been delivered already: never send twice (#164).
      if (sent.kind !== 'network' || attempts > MAX_RETRIES) {
        return { kind: 'failed', error, attempts };
      }
      await sleep(1_000 * 2 ** (attempts - 1));
    }
  }

  /** Sends stored `pending` parts in order; stops at the first failure. Returns how many arrived. */
  async function deliverRows(
    companyId: string,
    where: ConversationChannel,
    rows: readonly StoredPart[],
    taskId: string | null,
  ): Promise<number> {
    let broken = false;
    let delivered = 0;
    for (const row of rows) {
      if (broken) {
        await withCompany(options.database, companyId, (tx) =>
          setDelivery(tx, row.id, { status: 'failed', attempts: 0, error: 'previous_part_failed' }),
        );
        continue;
      }
      const outcome = await deliver(companyId, where.channel.id, where.externalChatId, row.content);
      await withCompany(options.database, companyId, (tx) =>
        setDelivery(
          tx,
          row.id,
          outcome.kind === 'delivered'
            ? {
                status: 'delivered',
                attempts: outcome.attempts,
                externalMessageId: outcome.messageId,
              }
            : { status: 'failed', attempts: outcome.attempts, error: outcome.error },
        ),
      );
      if (outcome.kind === 'delivered') {
        delivered += 1;
      } else {
        broken = true;
        options.logger.warn(
          {
            companyId,
            taskId,
            messageId: row.id,
            error: outcome.error,
            attempts: outcome.attempts,
          },
          'zalo send failed',
        );
      }
    }
    return delivered;
  }

  async function notice(
    companyId: string,
    channelId: string,
    chatId: string,
    text: string,
    what: string,
  ): Promise<ZaloSendOutcome> {
    // One message: the first part, cut where splitText cuts (never inside an emoji).
    const first = splitText(text, ZALO_MAX_TEXT_LENGTH)[0] ?? '';
    const outcome = await deliver(companyId, channelId, chatId, first);
    if (outcome.kind === 'failed') {
      options.logger.warn({ companyId, workerChannelId: channelId, error: outcome.error }, what);
      return { kind: 'failed', error: outcome.error };
    }
    return { kind: 'delivered', messageId: outcome.messageId };
  }

  const adapter: ZaloChannel = {
    kind: 'zalo',
    maxTextLength: ZALO_MAX_TEXT_LENGTH,
    capabilities: Object.freeze({ groups: false, buttons: false, files: false }),
    client,

    send: async (target: ChannelTarget, message: OutgoingMessage) => {
      const parts = splitText(message.text, ZALO_MAX_TEXT_LENGTH);
      const stored = await withCompany(options.database, target.companyId, async (tx) => {
        const where = await conversationChannel(tx, target.chatExternalId);
        if (!where) return null;
        await lockConversation(tx, target.chatExternalId);
        const rows: StoredPart[] = [];
        for (const part of parts) {
          const { message: row } = await insertMessage(tx, {
            companyId: target.companyId,
            conversationId: target.chatExternalId,
            taskId: message.taskId,
            role: message.role,
            content: part,
            deliveryStatus: 'pending',
          });
          rows.push({ id: row.id, content: part });
        }
        return { where, rows };
      });
      if (!stored) return { externalIds: [], delivered: false, deliveredParts: 0 };
      // Zalo has no quoted replies: replyToExternalId is ignored (D5).
      const deliveredParts = await deliverRows(
        target.companyId,
        stored.where,
        stored.rows,
        message.taskId,
      );
      return {
        externalIds: stored.rows.map((row) => row.id),
        delivered: deliveredParts === stored.rows.length,
        deliveredParts,
      };
    },

    deliverStored: async (companyId, messageIds) => {
      const found = await withCompany(options.database, companyId, async (tx) => {
        const rows = await pendingMessages(tx, messageIds);
        const conversationId = rows[0]?.conversationId;
        if (!conversationId) return null;
        const where = await conversationChannel(tx, conversationId);
        return where
          ? { where, rows: rows.filter((row) => row.conversationId === conversationId) }
          : null;
      });
      if (!found) return false;
      return (await deliverRows(companyId, found.where, found.rows, null)) === found.rows.length;
    },

    sendTyping: async (target: ChannelTarget) => {
      const where = await withCompany(options.database, target.companyId, (tx) =>
        conversationChannel(tx, target.chatExternalId),
      );
      if (!where) return;
      const token = await activeToken(target.companyId, where.channel.id);
      if (!token) return;
      // Best effort: the client never throws, and a failed "typing" must not stop the Task.
      await client.sendChatAction(token, { chatId: where.externalChatId, action: 'typing' });
    },

    sendApproval: async (to: ApprovalDestination, card: ApprovalCard) => {
      if (!to.workerChannelId) return { delivered: false, error: 'no_channel' };
      const outcome = await notice(
        to.companyId,
        to.workerChannelId,
        to.chatExternalId,
        card.text,
        'zalo approval request failed',
      );
      return outcome.kind === 'delivered'
        ? { delivered: true, externalId: outcome.messageId }
        : { delivered: false, error: outcome.error };
    },

    sendNotice: (n: ZaloNotice) =>
      notice(n.companyId, n.workerChannelId, n.chatId, n.text, 'zalo notice failed'),
  };
  return Object.freeze(adapter);
}
