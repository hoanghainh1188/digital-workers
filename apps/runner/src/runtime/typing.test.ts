import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { repeatTyping, typingRepeatMs } from './typing.ts';

describe('"đang làm…" repeat (change 5b D9, 0.2 #167)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('web: 10 s by default, Telegram keeps 4 s', () => {
    expect(typingRepeatMs('web', {})).toBe(10_000);
    expect(typingRepeatMs('telegram', {})).toBe(4_000);
    expect(typingRepeatMs('web', { webTypingRepeatMs: 50 })).toBe(50);
    expect(typingRepeatMs('telegram', { typingRepeatMs: 20, webTypingRepeatMs: 50 })).toBe(20);
  });

  it('a 60-second web Task gets "typing" at once, then at most every 10 s, none after it ends', () => {
    const sentAt: number[] = [];
    const send = () => void sentAt.push(Date.now());
    send();
    const stop = repeatTyping('web', {}, send);
    const start = sentAt[0] ?? 0;
    vi.advanceTimersByTime(60_000);
    stop();
    const count = sentAt.length;
    vi.advanceTimersByTime(60_000);

    expect(sentAt[0]).toBe(start);
    expect(count).toBe(7);
    for (let i = 1; i < sentAt.length; i += 1) {
      expect((sentAt[i] ?? 0) - (sentAt[i - 1] ?? 0)).toBeLessThanOrEqual(10_000);
    }
    expect(sentAt).toHaveLength(count);
  });

  it('Telegram repeats every 4 s', () => {
    let sent = 1;
    const stop = repeatTyping('telegram', {}, () => {
      sent += 1;
    });
    vi.advanceTimersByTime(20_000);
    stop();
    expect(sent).toBe(6);
  });
});
