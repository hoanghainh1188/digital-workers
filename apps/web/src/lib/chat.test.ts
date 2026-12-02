import { describe, expect, it } from 'vitest';
import {
  type ChatMessage,
  dayLabel,
  groupByDay,
  matchesName,
  mergeMessages,
  parseWorkerText,
  rosterTime,
  vnDayKey,
} from './chat.ts';

const msg = (seq: number, overrides: Partial<ChatMessage> = {}): ChatMessage => ({
  id: `m${seq}`,
  seq,
  role: 'user',
  content: `tin ${seq}`,
  createdAt: '2026-12-01T03:00:00.000Z',
  taskId: null,
  clientMessageId: null,
  noticeKind: null,
  ...overrides,
});

describe('parseWorkerText (design D5)', () => {
  it('keeps raw HTML as text: no tag survives as markup', () => {
    const blocks = parseWorkerText('<img src=x onerror=alert(1)>\n<script>alert(1)</script>');
    expect(blocks).toEqual([
      { kind: 'paragraph', lines: ['<img src=x onerror=alert(1)>', '<script>alert(1)</script>'] },
    ]);
  });

  it('splits paragraphs on blank lines and keeps line breaks inside one', () => {
    expect(parseWorkerText('Dòng 1\nDòng 2\n\nĐoạn 2')).toEqual([
      { kind: 'paragraph', lines: ['Dòng 1', 'Dòng 2'] },
      { kind: 'paragraph', lines: ['Đoạn 2'] },
    ]);
  });

  it('reads "- " and "* " lines as one list between paragraphs', () => {
    expect(parseWorkerText('Nên gọi trước:\n- Hoa Sen\n* Tân Phát\nCảm ơn')).toEqual([
      { kind: 'paragraph', lines: ['Nên gọi trước:'] },
      { kind: 'list', items: ['Hoa Sen', 'Tân Phát'] },
      { kind: 'paragraph', lines: ['Cảm ơn'] },
    ]);
  });

  it('leaves links as plain text and handles CRLF and empty text', () => {
    expect(parseWorkerText('Xem https://example.com\r\nnhé')).toEqual([
      { kind: 'paragraph', lines: ['Xem https://example.com', 'nhé'] },
    ]);
    expect(parseWorkerText('')).toEqual([]);
  });
});

describe('mergeMessages (design D3)', () => {
  it('adds by id, sorts by seq, never duplicates', () => {
    const merged = mergeMessages([msg(1), msg(3)], [msg(2), msg(3), msg(4)]);
    expect(merged.map((m) => m.seq)).toEqual([1, 2, 3, 4]);
  });

  it('sorts by seq even when createdAt disagrees', () => {
    const merged = mergeMessages(
      [msg(2, { createdAt: '2026-12-01T03:00:00.000Z' })],
      [msg(1, { createdAt: '2026-12-01T04:00:00.000Z' })],
    );
    expect(merged.map((m) => m.seq)).toEqual([1, 2]);
  });

  it('does not change the list it was given', () => {
    const current = [msg(1)];
    mergeMessages(current, [msg(2)]);
    expect(current).toHaveLength(1);
  });
});

describe('days in Vietnam time', () => {
  const now = new Date('2026-12-01T10:00:00.000Z'); // 17:00 in Hà Nội

  it('uses Asia/Ho_Chi_Minh, not UTC', () => {
    // 2026-11-30 18:30 UTC is already 1 December in Vietnam.
    expect(vnDayKey('2026-11-30T18:30:00.000Z')).toBe('2026-12-01');
  });

  it('labels today, yesterday and older days', () => {
    expect(dayLabel('2026-12-01', now)).toBe('today');
    expect(dayLabel('2026-11-30', now)).toBe('yesterday');
    expect(dayLabel('2026-11-25', now)).toBe('25/11/2026');
    expect(rosterTime('2026-12-01T02:42:00.000Z', now)).toBe('09:42');
    expect(rosterTime('2026-11-25T03:20:00.000Z', now)).toBe('25/11');
  });

  it('groups messages by day in order', () => {
    const groups = groupByDay([
      msg(1, { createdAt: '2026-11-30T03:00:00.000Z' }),
      msg(2, { createdAt: '2026-12-01T03:00:00.000Z' }),
      msg(3, { createdAt: '2026-12-01T04:00:00.000Z' }),
    ]);
    expect(groups.map((g) => [g.day, g.items.length])).toEqual([
      ['2026-11-30', 1],
      ['2026-12-01', 2],
    ]);
  });
});

describe('matchesName', () => {
  it('ignores case and Vietnamese accents', () => {
    expect(matchesName('Đức · Báo giá', 'duc')).toBe(true);
    expect(matchesName('An · Chăm sóc đại lý', 'CHAM SOC')).toBe(true);
    expect(matchesName('An · Chăm sóc đại lý', 'bình')).toBe(false);
  });
});
