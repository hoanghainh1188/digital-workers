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
import { Api, GrammyError, HttpError } from 'grammy';
import { approvalKeyboard } from './approval-buttons.ts';
import { splitText } from './split-text.ts';
import type {
  ApprovalCard,
  ApprovalDestination,
  ChannelAdapter,
  ChannelTarget,
  OutgoingMessage,
} from './types.ts';

/**
 * Telegram adapter (change add-channel-telegram design D1, D1a). grammY is used only as a Bot
 * API client — no `Bot`, no polling — so one process serves every worker's bot. Each part of
 * an answer is stored `pending` before it is sent and ends `delivered` or `failed`.
 */

export const TELEGRAM_MAX_TEXT_LENGTH = 4096;
const TOKEN_CACHE_MS = 5 * 60 * 1000;
const MAX_RETRIES = 3;
/** Telegram: ~1 message / second per chat, 20 / minute per group. */
const MIN_GAP_MS = { direct: 1_000, group: 3_000 } as const;
const MAX_RETRY_AFTER_MS = 30_000;

export interface TelegramLogger {
  readonly warn: (fields: Record<string, unknown>, message: string) => void;
}

export interface TelegramChannelOptions {
  readonly database: Pick<Database, 'db'>;
  readonly secrets: SecretBox;
  /** `https://api.telegram.org` in production; the fake Bot API in tests. */
  readonly apiRoot: string;
  readonly logger: TelegramLogger;
  /** Called once per channel when its token stops working (spec "Token bị thu hồi"). */
  readonly onTokenRevoked?: (companyId: string, workerChannelId: string) => Promise<void>;
  readonly sleep?: (ms: number) => Promise<void>;
  readonly now?: () => number;
}

/** A fixed reply that is not part of a conversation (link instructions, group notices). */
export interface TelegramNotice {
  readonly companyId: string;
  readonly workerChannelId: string;
  readonly chatId: string;
  readonly text: string;
  readonly replyToMessageId?: string;
  /** Inline buttons (the morning report's approval rows, change 13 D8). */
  readonly keyboard?: { readonly inline_keyboard: ReadonlyArray<ReadonlyArray<InlineButton>> };
}

/** grammY wants mutable arrays; our keyboards are built read-only. */
const mutableKeyboard = (keyboard: NonNullable<TelegramNotice['keyboard']>) => ({
  inline_keyboard: keyboard.inline_keyboard.map((row) => row.map((button) => ({ ...button }))),
});

type InlineButton =
  | { readonly text: string; readonly callback_data: string }
  | { readonly text: string; readonly url: string };

export type SendFailure = { readonly kind: 'failed'; readonly error: string };
export type SendOutcome = { readonly kind: 'delivered'; readonly messageId: string } | SendFailure;

interface StoredPart {
  readonly id: string;
  readonly content: string;
}

export interface TelegramChannel extends ChannelAdapter {
  /** Sends messages already stored `pending` (fixed replies from the webhook, design D1a). */
  readonly deliverStored: (companyId: string, messageIds: readonly string[]) => Promise<boolean>;
  readonly sendNotice: (notice: TelegramNotice) => Promise<SendOutcome>;
  /** Replaces only the buttons of a sent message (morning report rows, D8). Best effort. */
  readonly editKeyboard: (
    message: Omit<TelegramNotice, 'text' | 'replyToMessageId'> & { readonly messageId: string },
  ) => Promise<boolean>;
  /** Bot API calls the api makes for Admin actions (getMe, setWebhook …) with a known token. */
  readonly apiFor: (token: string) => Api;
  readonly sendApproval: NonNullable<ChannelAdapter['sendApproval']>;
  readonly updateApproval: NonNullable<ChannelAdapter['updateApproval']>;
  /** Ends the spinner of a button press, with a short text (design D11). Best effort. */
  readonly answerCallback: (
    companyId: string,
    workerChannelId: string,
    callbackId: string,
    text: string,
  ) => Promise<void>;
}

/** Sealed tokens are bound to their row (packages/crypto aad). */
export function tokenAad(workerChannelId: string): string {
  return `worker_channel:${workerChannelId}:token`;
}

export function createTelegramChannel(options: TelegramChannelOptions): TelegramChannel {
  const sleep = options.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  const now = options.now ?? Date.now;
  const tokens = new Map<string, { token: string; updatedAt: number; at: number }>();
  const lastSent = new Map<string, number>();
  const apis = new Map<string, Api>();

  const apiFor = (token: string): Api => {
    let api = apis.get(token);
    if (!api) {
      api = new Api(token, { apiRoot: options.apiRoot, timeoutSeconds: 15 });
      apis.set(token, api);
    }
    return api;
  };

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

  async function pace(key: string, gapMs: number): Promise<void> {
    const wait = (lastSent.get(key) ?? 0) + gapMs - now();
    if (wait > 0) await sleep(wait);
    lastSent.set(key, now());
  }

  /** One Bot API send with the retry policy of design D1a. */
  async function deliver(
    companyId: string,
    channelId: string,
    call: (api: Api) => Promise<{ message_id: number }>,
    paceKey: string,
    gapMs: number,
  ): Promise<SendOutcome & { readonly attempts: number }> {
    let attempts = 0;
    for (;;) {
      const token = await activeToken(companyId, channelId);
      if (!token) return { kind: 'failed', error: 'channel_inactive', attempts };
      await pace(paceKey, gapMs);
      attempts += 1;
      try {
        const sent = await call(apiFor(token));
        return { kind: 'delivered', messageId: String(sent.message_id), attempts };
      } catch (error) {
        const verdict = classify(error);
        if (verdict.kind === 'revoked') {
          const first = await withCompany(options.database, companyId, (tx) =>
            markChannelError(tx, channelId),
          );
          tokens.delete(channelId);
          if (first && options.onTokenRevoked) {
            await options.onTokenRevoked(companyId, channelId).catch(() => undefined);
          }
          return { kind: 'failed', error: verdict.code, attempts };
        }
        if (verdict.kind === 'permanent' || attempts > MAX_RETRIES) {
          return { kind: 'failed', error: verdict.code, attempts };
        }
        await sleep(verdict.waitMs ?? 1_000 * 2 ** (attempts - 1));
      }
    }
  }

  /** Sends stored `pending` parts in order; stops at the first failure (D1a). Returns how many arrived. */
  async function deliverRows(
    companyId: string,
    where: ConversationChannel,
    rows: readonly StoredPart[],
    replyToExternalId: string | undefined,
    taskId: string | null,
  ): Promise<number> {
    const gap = where.chatGroupId ? MIN_GAP_MS.group : MIN_GAP_MS.direct;
    const paceKey = `${where.channel.id}:${where.externalChatId}`;
    let broken = false;
    let delivered = 0;
    for (const [index, row] of rows.entries()) {
      if (broken) {
        // The person would get half an answer: stop at the failed part (D1a).
        await withCompany(options.database, companyId, (tx) =>
          setDelivery(tx, row.id, { status: 'failed', attempts: 0, error: 'previous_part_failed' }),
        );
        continue;
      }
      const replyTo = index === 0 ? replyToExternalId : undefined;
      const outcome = await deliver(
        companyId,
        where.channel.id,
        (api) =>
          api.sendMessage(where.externalChatId, row.content, {
            ...(replyTo
              ? {
                  reply_parameters: {
                    message_id: Number(replyTo),
                    allow_sending_without_reply: true,
                  },
                }
              : {}),
            link_preview_options: { is_disabled: true },
          }),
        paceKey,
        gap,
      );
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
      if (outcome.kind === 'delivered') delivered += 1;
      if (outcome.kind === 'failed') {
        broken = true;
        options.logger.warn(
          {
            companyId,
            taskId,
            messageId: row.id,
            error: outcome.error,
            attempts: outcome.attempts,
          },
          'telegram send failed',
        );
      }
    }
    return broken ? delivered : rows.length;
  }

  const adapter: TelegramChannel = {
    kind: 'telegram',
    maxTextLength: TELEGRAM_MAX_TEXT_LENGTH,
    capabilities: Object.freeze({ groups: true, buttons: true, files: false }),
    apiFor,

    send: async (target: ChannelTarget, message: OutgoingMessage) => {
      const parts = splitText(message.text, TELEGRAM_MAX_TEXT_LENGTH);
      // Store every part `pending` first: a crash mid-send leaves a trace (D1a).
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
      const deliveredParts = await deliverRows(
        target.companyId,
        stored.where,
        stored.rows,
        message.replyToExternalId,
        message.taskId,
      );
      return {
        externalIds: stored.rows.map((row) => row.id),
        delivered: deliveredParts === stored.rows.length,
        deliveredParts,
      };
    },

    deliverStored: async (companyId: string, messageIds: readonly string[]) => {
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
      return (
        (await deliverRows(companyId, found.where, found.rows, undefined, null)) ===
        found.rows.length
      );
    },

    sendTyping: async (target: ChannelTarget) => {
      const where = await withCompany(options.database, target.companyId, (tx) =>
        conversationChannel(tx, target.chatExternalId),
      );
      if (!where) return;
      const token = await activeToken(target.companyId, where.channel.id);
      if (!token) return;
      // "Đang làm…" is best effort: a failure must not stop the Task.
      await apiFor(token)
        .sendChatAction(where.externalChatId, 'typing')
        .catch(() => undefined);
    },

    // Approval requests go privately to the approver with the worker's bot (design D8).
    sendApproval: async (to: ApprovalDestination, card: ApprovalCard) => {
      if (!to.workerChannelId) return { delivered: false, error: 'no_channel' };
      const keyboard = approvalKeyboard(card);
      const outcome = await deliver(
        to.companyId,
        to.workerChannelId,
        (api) =>
          api.sendMessage(to.chatExternalId, card.text.slice(0, TELEGRAM_MAX_TEXT_LENGTH), {
            ...(keyboard ? { reply_markup: keyboard } : {}),
            link_preview_options: { is_disabled: true },
          }),
        `${to.workerChannelId}:${to.chatExternalId}`,
        MIN_GAP_MS.direct,
      );
      if (outcome.kind === 'failed') {
        options.logger.warn(
          { companyId: to.companyId, workerChannelId: to.workerChannelId, error: outcome.error },
          'telegram approval request failed',
        );
        return { delivered: false, error: outcome.error };
      }
      return { delivered: true, externalId: outcome.messageId };
    },

    updateApproval: async (to: ApprovalDestination, externalId: string, card: ApprovalCard) => {
      if (!to.workerChannelId) return false;
      const token = await activeToken(to.companyId, to.workerChannelId);
      if (!token) return false;
      const keyboard = approvalKeyboard(card);
      try {
        await apiFor(token).editMessageText(
          to.chatExternalId,
          Number(externalId),
          card.text.slice(0, TELEGRAM_MAX_TEXT_LENGTH),
          {
            // An empty keyboard removes the buttons (design D11).
            reply_markup: keyboard ?? { inline_keyboard: [] },
            link_preview_options: { is_disabled: true },
          },
        );
        return true;
      } catch (error) {
        options.logger.warn(
          {
            companyId: to.companyId,
            workerChannelId: to.workerChannelId,
            error: classify(error).code,
          },
          'telegram approval edit failed',
        );
        return false;
      }
    },

    answerCallback: async (companyId, workerChannelId, callbackId, text) => {
      const token = await activeToken(companyId, workerChannelId);
      if (!token) return;
      await apiFor(token)
        .answerCallbackQuery(callbackId, text ? { text: text.slice(0, 200) } : {})
        .catch((error: unknown) =>
          options.logger.warn(
            { companyId, workerChannelId, error: classify(error).code },
            'telegram callback answer failed',
          ),
        );
    },

    sendNotice: async (notice: TelegramNotice) => {
      const isGroup = notice.chatId.startsWith('-');
      const outcome = await deliver(
        notice.companyId,
        notice.workerChannelId,
        (api) =>
          api.sendMessage(notice.chatId, notice.text.slice(0, TELEGRAM_MAX_TEXT_LENGTH), {
            ...(notice.replyToMessageId
              ? {
                  reply_parameters: {
                    message_id: Number(notice.replyToMessageId),
                    allow_sending_without_reply: true,
                  },
                }
              : {}),
            ...(notice.keyboard ? { reply_markup: mutableKeyboard(notice.keyboard) } : {}),
            link_preview_options: { is_disabled: true },
          }),
        `${notice.workerChannelId}:${notice.chatId}`,
        isGroup ? MIN_GAP_MS.group : MIN_GAP_MS.direct,
      );
      if (outcome.kind === 'failed') {
        options.logger.warn(
          {
            companyId: notice.companyId,
            workerChannelId: notice.workerChannelId,
            error: outcome.error,
          },
          'telegram notice failed',
        );
        return { kind: 'failed', error: outcome.error };
      }
      return { kind: 'delivered', messageId: outcome.messageId };
    },

    editKeyboard: async (message) => {
      const token = await activeToken(message.companyId, message.workerChannelId);
      if (!token) return false;
      try {
        await apiFor(token).editMessageReplyMarkup(message.chatId, Number(message.messageId), {
          reply_markup: message.keyboard
            ? mutableKeyboard(message.keyboard)
            : { inline_keyboard: [] },
        });
        return true;
      } catch (error) {
        options.logger.warn(
          {
            companyId: message.companyId,
            workerChannelId: message.workerChannelId,
            error: classify(error).code,
          },
          'telegram keyboard edit failed',
        );
        return false;
      }
    },
  };
  return Object.freeze(adapter);
}

type Verdict =
  | { readonly kind: 'retry'; readonly code: string; readonly waitMs?: number }
  | { readonly kind: 'permanent'; readonly code: string }
  | { readonly kind: 'revoked'; readonly code: string };

/**
 * Telegram error → what to do (D1a). Only the error code is kept: a GrammyError's payload
 * holds the message text and must never reach a log.
 */
export function classify(error: unknown): Verdict {
  if (error instanceof GrammyError) {
    const code = `telegram_${error.error_code}`;
    if (error.error_code === 429) {
      const after = Number(error.parameters.retry_after ?? 1);
      return { kind: 'retry', code, waitMs: Math.min(after * 1000, MAX_RETRY_AFTER_MS) };
    }
    if (error.error_code === 401 || error.error_code === 404) return { kind: 'revoked', code };
    // 5xx: Telegram may have delivered it already — never send twice (D1a, 0.2 #164).
    return { kind: 'permanent', code };
  }
  // Only a request that provably never reached Telegram is sent again.
  if (error instanceof HttpError && neverSent(error.error))
    return { kind: 'retry', code: 'network' };
  return { kind: 'permanent', code: error instanceof HttpError ? 'network' : 'unknown' };
}

const NOT_SENT = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'EHOSTUNREACH', 'ENETUNREACH']);

function neverSent(cause: unknown): boolean {
  for (let current = cause, depth = 0; current && depth < 4; depth += 1) {
    const code = (current as { code?: unknown }).code;
    if (typeof code === 'string' && NOT_SENT.has(code)) return true;
    current = (current as { cause?: unknown }).cause;
  }
  return false;
}
