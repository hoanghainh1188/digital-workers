/**
 * Whether a chat-app message is meant for the worker (FR-05-04, change add-channel-telegram
 * design D6). Pure: works on the few fields of a Telegram message it needs, so core does not
 * depend on grammY. Offsets are UTF-16 code units, as in JavaScript strings.
 */

export interface MessageEntityLike {
  readonly type: string;
  readonly offset: number;
  readonly length: number;
  readonly user?: { readonly id: number };
}

export interface ChatMessageLike {
  readonly chat: { readonly type: string };
  readonly text?: string;
  readonly entities?: readonly MessageEntityLike[];
  readonly reply_to_message?: { readonly from?: { readonly id: number } };
}

export interface BotIdentity {
  /** The bot's user id (`getMe.id`). */
  readonly id: number;
  /** Without "@". */
  readonly username: string;
}

export interface Addressed {
  readonly addressed: boolean;
  /** The text with the bot's own mentions removed, trimmed. */
  readonly text: string;
}

export function isGroupChat(chatType: string): boolean {
  return chatType === 'group' || chatType === 'supergroup';
}

/**
 * 1:1 → always addressed. Group → a `@bot` mention, a text_mention of the bot, a
 * `/command@bot`, or a reply to one of the bot's messages. Mentions of other bots or people
 * do not count.
 */
export function addressedToWorker(message: ChatMessageLike, bot: BotIdentity): Addressed {
  const text = message.text ?? '';
  const own = `@${bot.username}`.toLowerCase();
  const cuts: Array<readonly [number, number]> = [];
  let addressed = !isGroupChat(message.chat.type);
  for (const entity of message.entities ?? []) {
    const slice = text.slice(entity.offset, entity.offset + entity.length);
    if (entity.type === 'mention' && slice.toLowerCase() === own) {
      addressed = true;
      cuts.push([entity.offset, entity.offset + entity.length]);
    } else if (entity.type === 'text_mention' && entity.user?.id === bot.id) {
      addressed = true;
    } else if (entity.type === 'bot_command') {
      const at = slice.indexOf('@');
      if (at >= 0 && slice.slice(at).toLowerCase() === own) {
        addressed = true;
        cuts.push([entity.offset + at, entity.offset + entity.length]);
      }
    }
  }
  if (message.reply_to_message?.from?.id === bot.id) addressed = true;
  return { addressed, text: removeRanges(text, cuts).replace(/\s+/g, ' ').trim() };
}

function removeRanges(text: string, ranges: ReadonlyArray<readonly [number, number]>): string {
  const sorted = [...ranges].sort((x, y) => x[0] - y[0]);
  let out = '';
  let from = 0;
  for (const [start, end] of sorted) {
    out += text.slice(from, start);
    from = Math.max(from, end);
  }
  return out + text.slice(from);
}
