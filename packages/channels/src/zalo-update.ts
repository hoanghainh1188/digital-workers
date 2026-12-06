import { createHash } from 'node:crypto';
import { z } from 'zod';
import { dropNul } from './telegram-update.ts';

/**
 * Zalo webhook body → what the webhook does with it (change add-channel-zalo-dm design D3,
 * D4; shapes from zalo-probe.md 0.1 / 0.4). Only used fields are validated; extra fields are
 * ignored. Pure: no database, no network.
 */

const sender = z.object({
  id: z.union([z.string(), z.number()]).transform(String),
  is_bot: z.boolean().optional(),
  display_name: z.string().optional(),
});

const chat = z.object({
  id: z.union([z.string(), z.number()]).transform(String),
  chat_type: z.string(),
});

const message = z.object({
  message_id: z.union([z.string(), z.number()]).transform(String),
  date: z.number(),
  chat: chat.optional(),
  from: sender.optional(),
  text: z.string().optional(),
});

const body = z.object({
  event_name: z.string(),
  message: message.optional(),
});

const FILE_EVENTS = new Set([
  'message.image.received',
  'message.sticker.received',
  'message.voice.received',
  'message.file.received',
]);

export type ZaloIgnoreReason =
  | 'invalid'
  | 'webhook_test'
  | 'not_private'
  | 'not_a_person'
  | 'unsupported'
  | 'unknown_event';

export type ZaloContent =
  | { readonly type: 'text'; readonly text: string }
  /** Zalo drops the words sent with a link (zalo-probe C): answered with a fixed reply. */
  | { readonly type: 'link' }
  /** Photo, sticker, voice, file: answered "text only". */
  | { readonly type: 'file' };

export type ZaloParsedUpdate =
  | {
      readonly kind: 'ignore';
      readonly reason: ZaloIgnoreReason;
      /** Logged for `unknown_event` (D3). */
      readonly eventName: string | null;
    }
  | {
      readonly kind: 'message';
      /** Dedup key for `channel_updates.update_id` (D4). */
      readonly updateId: number;
      readonly messageId: string;
      /** In a 1:1 chat, the sender's per-bot user id. */
      readonly chatId: string;
      readonly sender: { readonly id: string; readonly displayName: string };
      readonly receivedAt: Date;
      readonly content: ZaloContent;
    };

/**
 * `channel_updates.update_id` key for a Zalo `message_id` (D4): the first bytes of
 * SHA-256("zalo:" + id) as a signed integer. Kept to 53 bits because the column is read as a
 * JS number; per bot, a clash stays around n²/2⁵⁴.
 */
export function zaloUpdateId(messageId: string): number {
  const digest = createHash('sha256').update(`zalo:${messageId}`).digest();
  return Number(BigInt.asIntN(53, digest.readBigUInt64BE(0)));
}

export function parseZaloUpdate(raw: unknown): ZaloParsedUpdate {
  const parsed = body.safeParse(raw);
  if (!parsed.success) return ignore('invalid');
  const { event_name: eventName, message: msg } = parsed.data;
  if (eventName === 'webhook.test') return ignore('webhook_test');
  if (eventName === 'message.unsupported.received') return ignore('unsupported');
  const content = contentOf(eventName, msg?.text);
  if (!content) return ignore('unknown_event', eventName);
  if (!msg?.chat || !msg.from) return ignore('invalid');
  if (msg.chat.chat_type !== 'PRIVATE') return ignore('not_private');
  if (msg.from.is_bot) return ignore('not_a_person');
  if (content.type === 'text' && content.text === '') return ignore('invalid');
  return {
    kind: 'message',
    updateId: zaloUpdateId(msg.message_id),
    messageId: msg.message_id,
    chatId: msg.chat.id,
    sender: { id: msg.from.id, displayName: dropNul(msg.from.display_name ?? '') },
    receivedAt: new Date(msg.date),
    content,
  };
}

function contentOf(eventName: string, text: string | undefined): ZaloContent | null {
  if (eventName === 'message.text.received') {
    return { type: 'text', text: dropNul(text ?? '').trim() };
  }
  if (eventName === 'message.link.received') return { type: 'link' };
  if (FILE_EVENTS.has(eventName)) return { type: 'file' };
  return null;
}

function ignore(reason: ZaloIgnoreReason, eventName: string | null = null): ZaloParsedUpdate {
  return { kind: 'ignore', reason, eventName };
}
