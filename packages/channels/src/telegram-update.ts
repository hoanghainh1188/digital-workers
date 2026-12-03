import { addressedToWorker, type BotIdentity, isGroupChat } from '@dw/core';
import { z } from 'zod';

/**
 * Telegram update → what the webhook does with it (change add-channel-telegram design D2, D6).
 * Only the fields used are validated; unknown fields are ignored so Bot API additions do not
 * break parsing. Pure: no database, no network.
 */

const user = z.object({
  id: z.number().int(),
  is_bot: z.boolean().optional(),
  first_name: z.string(),
  last_name: z.string().optional(),
  username: z.string().optional(),
});

const chat = z.object({
  id: z.number().int(),
  type: z.enum(['private', 'group', 'supergroup', 'channel']),
  title: z.string().optional(),
});

const entity = z.object({
  type: z.string(),
  offset: z.number().int().nonnegative(),
  length: z.number().int().nonnegative(),
  user: z.object({ id: z.number().int() }).optional(),
});

const message = z.object({
  message_id: z.number().int(),
  from: user.optional(),
  chat,
  date: z.number().int(),
  text: z.string().optional(),
  entities: z.array(entity).optional(),
  caption: z.string().optional(),
  photo: z.array(z.unknown()).optional(),
  document: z.unknown().optional(),
  voice: z.unknown().optional(),
  audio: z.unknown().optional(),
  video: z.unknown().optional(),
  video_note: z.unknown().optional(),
  sticker: z.unknown().optional(),
  animation: z.unknown().optional(),
  migrate_to_chat_id: z.number().int().optional(),
  reply_to_message: z
    .object({
      message_id: z.number().int(),
      from: z.object({ id: z.number().int() }).optional(),
      text: z.string().optional(),
    })
    .optional(),
});

const memberStatus = z.enum(['creator', 'administrator', 'member', 'restricted', 'left', 'kicked']);

const update = z.object({
  update_id: z.number().int().nonnegative(),
  message: message.optional(),
  edited_message: z.unknown().optional(),
  /** A button press on an approval request (change add-approval-inbox D11). */
  callback_query: z
    .object({
      id: z.string().max(100),
      from: user,
      data: z.string().max(64).optional(),
      message: z.object({ message_id: z.number().int(), chat }).optional(),
    })
    .optional(),
  my_chat_member: z
    .object({
      chat,
      from: user,
      new_chat_member: z.object({ status: memberStatus, user: z.object({ id: z.number().int() }) }),
    })
    .optional(),
});

export interface TelegramSender {
  readonly id: string;
  readonly displayName: string;
  readonly username: string | null;
}

export interface TelegramChat {
  readonly id: string;
  readonly type: 'direct' | 'group';
  readonly title: string;
}

export type ParsedUpdate =
  | { readonly kind: 'ignore'; readonly updateId: number | null; readonly reason: string }
  | {
      readonly kind: 'message';
      readonly updateId: number;
      readonly chat: TelegramChat;
      readonly sender: TelegramSender;
      readonly messageId: string;
      readonly receivedAt: Date;
      /** Text with the bot's own mentions removed; '' for media. */
      readonly text: string;
      readonly addressed: boolean;
      /** Photo, file, voice, sticker…: answered "text only" (0.2 #155). */
      readonly hasMedia: boolean;
      /** The message being replied to, as data (design D10). */
      readonly replyTo: { readonly messageId: string; readonly text: string | null } | null;
    }
  | {
      readonly kind: 'membership';
      readonly updateId: number;
      readonly chat: TelegramChat;
      readonly by: TelegramSender;
      readonly joined: boolean;
    }
  | {
      readonly kind: 'migrated';
      readonly updateId: number;
      readonly fromChatId: string;
      readonly toChatId: string;
    }
  | {
      readonly kind: 'callback';
      readonly updateId: number;
      readonly callbackId: string;
      readonly from: TelegramSender;
      /** The message carrying the button; null when Telegram no longer has it. */
      readonly chat: TelegramChat | null;
      readonly messageId: string | null;
      readonly data: string;
    };

export function parseTelegramUpdate(raw: unknown, bot: BotIdentity): ParsedUpdate {
  const parsed = update.safeParse(raw);
  if (!parsed.success) {
    const id = (raw as { update_id?: unknown } | null)?.update_id;
    return { kind: 'ignore', updateId: typeof id === 'number' ? id : null, reason: 'invalid' };
  }
  const value = parsed.data;
  if (value.callback_query) {
    const query = value.callback_query;
    return {
      kind: 'callback',
      updateId: value.update_id,
      callbackId: query.id,
      from: toSender(query.from),
      chat: query.message ? toChat(query.message.chat) : null,
      messageId: query.message ? String(query.message.message_id) : null,
      data: query.data ?? '',
    };
  }
  if (value.my_chat_member) {
    const member = value.my_chat_member;
    if (member.new_chat_member.user.id !== bot.id || member.chat.type === 'channel') {
      return { kind: 'ignore', updateId: value.update_id, reason: 'not_this_bot' };
    }
    const status = member.new_chat_member.status;
    return {
      kind: 'membership',
      updateId: value.update_id,
      chat: toChat(member.chat),
      by: toSender(member.from),
      joined: status === 'member' || status === 'administrator' || status === 'restricted',
    };
  }
  const msg = value.message;
  if (!msg) {
    return {
      kind: 'ignore',
      updateId: value.update_id,
      reason: value.edited_message ? 'edited' : 'unsupported',
    };
  }
  if (msg.migrate_to_chat_id !== undefined) {
    return {
      kind: 'migrated',
      updateId: value.update_id,
      fromChatId: String(msg.chat.id),
      toChatId: String(msg.migrate_to_chat_id),
    };
  }
  if (msg.chat.type === 'channel' || !msg.from || msg.from.is_bot) {
    return { kind: 'ignore', updateId: value.update_id, reason: 'not_a_person' };
  }
  const hasMedia = Boolean(
    msg.photo ??
      msg.document ??
      msg.voice ??
      msg.audio ??
      msg.video ??
      msg.video_note ??
      msg.sticker ??
      msg.animation,
  );
  if (msg.text === undefined && !hasMedia) {
    // Service messages (members joined, title changed…).
    return { kind: 'ignore', updateId: value.update_id, reason: 'service' };
  }
  const addressed = addressedToWorker(
    {
      chat: msg.chat,
      text: msg.text ?? msg.caption ?? '',
      entities: msg.entities,
      reply_to_message: msg.reply_to_message,
    },
    bot,
  );
  return {
    kind: 'message',
    updateId: value.update_id,
    chat: toChat(msg.chat),
    sender: toSender(msg.from),
    messageId: String(msg.message_id),
    receivedAt: new Date(msg.date * 1000),
    text: msg.text === undefined ? '' : dropNul(addressed.text).trim(),
    addressed: addressed.addressed,
    hasMedia,
    replyTo: msg.reply_to_message
      ? {
          messageId: String(msg.reply_to_message.message_id),
          text: msg.reply_to_message.text === undefined ? null : dropNul(msg.reply_to_message.text),
        }
      : null,
  };
}

/**
 * PostgreSQL text cannot hold U+0000: an update carrying it would fail on every redelivery and
 * hold up the bot's later updates (0.2 #165). Removed after mentions are found (offsets).
 */
export function dropNul(value: string): string {
  return value.includes('\u0000') ? value.replaceAll('\u0000', '') : value;
}

function toChat(value: z.infer<typeof chat>): TelegramChat {
  return {
    id: String(value.id),
    type: isGroupChat(value.type) ? 'group' : 'direct',
    title: dropNul(value.title ?? ''),
  };
}

function toSender(value: z.infer<typeof user>): TelegramSender {
  return {
    id: String(value.id),
    displayName: dropNul([value.first_name, value.last_name].filter(Boolean).join(' ')),
    username: value.username ? dropNul(value.username) : null,
  };
}
