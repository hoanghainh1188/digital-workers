import { describe, expect, it, vi } from 'vitest';
import { ApiError } from './api.ts';
import type { SendResult } from './chat.ts';
import {
  classifySendError,
  createChatSender,
  createSenderRegistry,
  type PendingMessage,
  type SenderHooks,
} from './chat-send.ts';

const ok = (text: string, id: string): SendResult => ({
  message: {
    id: `srv-${id}`,
    seq: 1,
    role: 'user',
    content: text,
    createdAt: '2026-12-01T03:00:00.000Z',
    taskId: null,
    clientMessageId: null,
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

describe('acknowledge (review #62)', () => {
  it('drops the local copy when the server copy arrives before the POST answer', async () => {
    let finish: (() => void) | null = null;
    const changes: Array<readonly PendingMessage[]> = [];
    const sender = createChatSender({
      send: (text, id) =>
        new Promise((resolve) => {
          finish = () => resolve(ok(text, id));
        }),
      isOnline: () => true,
      newId: () => 'client-1',
      onChange: (pending) => changes.push(pending),
      onSent: () => {},
      onRejected: () => {},
      onForbidden: () => {},
      onClosed: () => {},
    });
    const sending = sender.submit('Báo giá');
    expect(sender.pending()).toHaveLength(1);
    sender.acknowledge(['client-1']); // the WebSocket `message` came first
    expect(sender.pending()).toEqual([]);
    (finish as (() => void) | null)?.();
    await sending;
    expect(sender.pending()).toEqual([]);
  });
});

describe('sender registry (review #62)', () => {
  const hooks = (): SenderHooks & { seen: Array<readonly PendingMessage[]> } => {
    const seen: Array<readonly PendingMessage[]> = [];
    return {
      seen,
      onChange: (pending) => seen.push(pending),
      onSent: () => {},
      onRejected: () => {},
      onForbidden: () => {},
      onClosed: () => {},
    };
  };

  it('keeps queued messages and the draft when the screen switches worker, sends them later', async () => {
    let online = false;
    const sent: Array<[string, string, string]> = [];
    let counter = 0;
    const registry = createSenderRegistry({
      send: async (conversationId, text, id) => {
        sent.push([conversationId, text, id]);
        return ok(text, id);
      },
      isOnline: () => online,
      newId: () => `client-${++counter}`,
    });
    const first = registry.attach('c1', hooks());
    await first.submit('Đang chờ mạng');
    registry.setDraft('c1', 'Chữ đang gõ');
    registry.detach('c1'); // the person opens another worker

    const again = registry.attach('c1', hooks());
    expect(again).toBe(first);
    expect(again.pending().map((p) => [p.text, p.state])).toEqual([['Đang chờ mạng', 'queued']]);
    expect(registry.draft('c1')).toBe('Chữ đang gõ');
    registry.detach('c1');

    online = true;
    await registry.flushAll();
    expect(sent).toEqual([['c1', 'Đang chờ mạng', 'client-1']]);
  });

  it('forgets a conversation with nothing pending and no draft', () => {
    const registry = createSenderRegistry({
      send: async (_c, text, id) => ok(text, id),
      isOnline: () => true,
      newId: () => 'x',
    });
    const first = registry.attach('c1', hooks());
    registry.detach('c1');
    expect(registry.attach('c1', hooks())).not.toBe(first);
  });
});
