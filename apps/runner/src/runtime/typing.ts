import type { ChannelKind } from '@dw/channels';

export const DEFAULT_TYPING_REPEAT_MS = 4_000;
export const DEFAULT_WEB_TYPING_REPEAT_MS = 10_000;

export interface TypingRepeat {
  /** Chat apps (Telegram shows "typing" for ~5 s). */
  readonly typingRepeatMs?: number;
  /** Web chat hides "đang làm…" after 20 s without one (change 5b D9, 0.2 #167). */
  readonly webTypingRepeatMs?: number;
}

/** How often "đang làm…" is repeated on a channel while a Task runs. */
export function typingRepeatMs(kind: ChannelKind, repeat: TypingRepeat): number {
  return kind === 'web'
    ? (repeat.webTypingRepeatMs ?? DEFAULT_WEB_TYPING_REPEAT_MS)
    : (repeat.typingRepeatMs ?? DEFAULT_TYPING_REPEAT_MS);
}

/**
 * Repeats "typing" every `typingRepeatMs` after the first one (which the caller sends and
 * awaits before calling the model) until the returned stop is called. The caller stops it
 * on every way a Task ends (answer, stop, error).
 */
export function repeatTyping(
  kind: ChannelKind,
  repeat: TypingRepeat,
  send: () => void,
): () => void {
  const timer = setInterval(send, typingRepeatMs(kind, repeat));
  return () => clearInterval(timer);
}
