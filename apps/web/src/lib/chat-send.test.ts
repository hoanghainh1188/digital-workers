import { describe, expect, it, vi } from 'vitest';
import { ApiError } from './api.ts';
import type { SendResult } from './chat.ts';
import { classifySendError, createChatSender, type PendingMessage } from './chat-send.ts';

const ok = (text: string, id: string): SendResult => ({
  message: {
    id: `srv-${id}`,
    seq: 1,
    role: 'user',
    content: text,
    createdAt: '2026-12-01T03:00:00.000Z',
    taskId: null,
    noticeKind: null,
  },
  notice: null,
});

function setUp(options: { online?: boolean; responses?: Array<'ok' | unknown> } = {}) {
  let online = options.online ?? true;
  const responses = [...(options.responses ?? [])];
  const calls: Array<{ text: string; id: string }> = [];
  const changes: Array<readonly PendingMessage[]> = [];
  let counter = 0;
  const events = {
    sent: vi.fn(),
    rejected: vi.fn(),
    forbidden: vi.fn(),
    closed: vi.fn(),
  };
  const sender = createChatSender({
    send: async (text, id) => {
      calls.push({ text, id });
      const next = responses.shift() ?? 'ok';
      if (next !== 'ok') throw next;
      return ok(text, id);
    },
    isOnline: () => online,
    newId: () => `client-${++counter}`,
    onChange: (pending) => changes.push(pending),
    onSent: events.sent,
    onRejected: events.rejected,
    onForbidden: events.forbidden,
    onClosed: events.closed,
  });
  return { sender, calls, changes, events, setOnline: (value: boolean) => (online = value) };
}

describe('sending (design D4)', () => {
  it('sends at once and drops the local copy when the server stored it', async () => {
    const t = setUp();
    await t.sender.submit('Báo giá');
    expect(t.calls).toEqual([{ text: 'Báo giá', id: 'client-1' }]);
    expect(t.sender.pending()).toEqual([]);
    expect(t.events.sent).toHaveBeenCalledOnce();
  });

  it('a network error → "failed"; Gửi lại uses the same clientMessageId (0.2 #135)', async () => {
    const t = setUp({ responses: [new TypeError('Failed to fetch'), 'ok'] });
    await t.sender.submit('Thêm đại lý Kim Ngân');
    expect(t.sender.pending()).toMatchObject([{ clientMessageId: 'client-1', state: 'failed' }]);
    await t.sender.retry('client-1');
    expect(t.calls.map((c) => c.id)).toEqual(['client-1', 'client-1']);
    expect(t.sender.pending()).toEqual([]);
  });

  it('a 5xx is treated like a network error', () => {
    expect(classifySendError(new ApiError(503, 'UNAVAILABLE'))).toBe('network');
  });

  it('offline → "queued", nothing sent; back online → sent with its own id', async () => {
    const t = setUp({ online: false });
    await t.sender.submit('Một');
    await t.sender.submit('Hai');
    expect(t.calls).toEqual([]);
    expect(t.sender.pending().map((p) => p.state)).toEqual(['queued', 'queued']);
    t.setOnline(true);
    await t.sender.flushQueued();
    expect(t.calls).toEqual([
      { text: 'Một', id: 'client-1' },
      { text: 'Hai', id: 'client-2' },
    ]);
  });

  it('online with the socket reconnecting still sends at once (0.2 #169)', async () => {
    // The sender never looks at the socket: only the browser's online flag matters.
    const t = setUp({ online: true });
    await t.sender.submit('Gửi ngay');
    expect(t.calls).toHaveLength(1);
    expect(t.changes.flat().some((p) => p.state === 'queued')).toBe(false);
  });

  it('429 / 400 → the text goes back to the composer, no local copy left', async () => {
    const t = setUp({
      responses: [new ApiError(429, 'RATE_LIMITED'), new ApiError(400, 'VALIDATION')],
    });
    await t.sender.submit('Nhanh quá');
    await t.sender.submit('Dài quá');
    expect(t.events.rejected.mock.calls).toEqual([
      ['Nhanh quá', 'rate'],
      ['Dài quá', 'invalid'],
    ]);
    expect(t.sender.pending()).toEqual([]);
  });

  it('403 → forbidden; 409 → closed with the text kept', async () => {
    const t = setUp({
      responses: [new ApiError(403, 'NOT_A_TESTER'), new ApiError(409, 'CONVERSATION_CLOSED')],
    });
    await t.sender.submit('Bị gỡ');
    await t.sender.submit('Đã đóng');
    expect(t.events.forbidden).toHaveBeenCalledOnce();
    expect(t.events.closed).toHaveBeenCalledWith('Đã đóng');
  });
});
