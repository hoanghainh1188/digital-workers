import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type ChatMessage, mergeMessages } from './chat.ts';
import {
  backoffMs,
  type ChatSocketState,
  createChatSocket,
  SESSION_ENDED_CODE,
  type SocketLike,
} from './chat-socket.ts';

class FakeSocket implements SocketLike {
  onopen: (() => void) | null = null;
  onmessage: ((event: { readonly data: unknown }) => void) | null = null;
  onclose: ((event: { readonly code: number }) => void) | null = null;
  readonly sent: unknown[] = [];
  closed = false;
  send(data: string) {
    this.sent.push(JSON.parse(data));
  }
  close() {
    this.closed = true;
  }
  open() {
    this.onopen?.();
  }
  frame(frame: object) {
    this.onmessage?.({ data: JSON.stringify(frame) });
  }
  drop(code = 1006) {
    this.onclose?.({ code });
  }
}

const msg = (seq: number, role: ChatMessage['role'] = 'worker'): ChatMessage => ({
  id: `m${String(seq).padStart(4, '0')}`,
  seq,
  role,
  content: `tin ${seq}`,
  createdAt: '2026-12-01T03:00:00.000Z',
  taskId: null,
  clientMessageId: null,
  noticeKind: null,
});

/** A server holding `server` messages; pages like GET …/messages?after=&limit=. */
function setUp(server: ChatMessage[] = []) {
  const sockets: FakeSocket[] = [];
  const states: ChatSocketState[] = [];
  const reads: Array<{ after: string | null; limit: number }> = [];
  let held: ChatMessage[] = [];
  let pending: Array<() => void> | null = null;
  const ended = vi.fn();
  const lost = vi.fn();
  const controller = createChatSocket({
    conversationId: 'c1',
    createSocket: () => {
      const socket = new FakeSocket();
      sockets.push(socket);
      return socket;
    },
    fetchPage: async (after, limit) => {
      reads.push({ after, limit });
      if (pending) await new Promise<void>((resolve) => pending?.push(resolve));
      const from = after ? server.findIndex((m) => m.id === after) + 1 : 0;
      return server.slice(from, from + limit);
    },
    onMessages: (incoming) => {
      held = mergeMessages(held, incoming);
    },
    lastServerId: () => held.at(-1)?.id ?? null,
    onState: (state) => states.push(state),
    onSessionEnded: ended,
    onLost: lost,
    random: () => 0.5,
  });
  return {
    controller,
    sockets,
    states,
    reads,
    ended,
    lost,
    held: () => held,
    state: () => states.at(-1),
    /** Holds every read until `release()`. */
    hold: () => {
      pending = [];
    },
    release: () => {
      const waiting = pending ?? [];
      pending = null;
      for (const resolve of waiting) resolve();
    },
  };
}

const flush = async () => {
  for (let i = 0; i < 20; i += 1) await Promise.resolve();
};

describe('chat socket controller (design D3, 0.2 #168)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('subscribes on open and pings every 30 s', async () => {
    const t = setUp();
    t.controller.start();
    t.sockets[0]?.open();
    expect(t.sockets[0]?.sent).toEqual([{ type: 'subscribe', conversationId: 'c1' }]);
    vi.advanceTimersByTime(60_000);
    expect(t.sockets[0]?.sent.filter((f) => (f as { type: string }).type === 'ping')).toHaveLength(
      2,
    );
    t.controller.stop();
  });

  it('a message that arrives between the first read and `subscribed` shows exactly once', async () => {
    const server = [msg(1, 'user')];
    const t = setUp(server);
    t.controller.start(); // first read: [1]
    await flush();
    server.push(msg(2)); // the worker answers before the socket is subscribed
    const socket = t.sockets[0] as FakeSocket;
    socket.open();
    socket.frame({ type: 'subscribed', conversationId: 'c1' });
    await flush();
    socket.frame({ type: 'message', conversationId: 'c1', message: msg(2) }); // late push
    expect(t.held().map((m) => m.seq)).toEqual([1, 2]);
    expect(t.reads.map((r) => r.after)).toEqual([null, 'm0001']);
  });

  it('never runs two catch-ups at once: a `subscribed` during a read waits, then reads again', async () => {
    const server = [msg(1)];
    const t = setUp(server);
    t.hold();
    t.controller.start();
    const socket = t.sockets[0] as FakeSocket;
    socket.open();
    socket.frame({ type: 'subscribed', conversationId: 'c1' });
    await flush();
    expect(t.reads).toHaveLength(1);
    t.release();
    await flush();
    expect(t.reads.map((r) => r.after)).toEqual([null, 'm0001']);
  });

  it('reconnects with back-off and reads 250 missed messages in 2 pages, in seq order', async () => {
    const server = [msg(1, 'user')];
    const t = setUp(server);
    t.controller.start();
    await flush();
    let socket = t.sockets[0] as FakeSocket;
    socket.open();
    socket.frame({ type: 'subscribed', conversationId: 'c1' });
    await flush();

    socket.drop();
    expect(t.state()?.connection).toBe('reconnecting');
    for (let seq = 2; seq <= 251; seq += 1) server.push(msg(seq));
    vi.advanceTimersByTime(999);
    expect(t.sockets).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(t.sockets).toHaveLength(2);
    socket = t.sockets[1] as FakeSocket;
    socket.open();
    socket.frame({ type: 'subscribed', conversationId: 'c1' });
    await flush();

    expect(t.state()?.connection).toBe('connected');
    const seqs = t.held().map((m) => m.seq);
    expect(seqs).toHaveLength(251);
    expect(seqs).toEqual([...seqs].sort((a, b) => a - b));
    expect(new Set(seqs).size).toBe(251);
    const catchUp = t.reads.slice(-2);
    expect(catchUp).toEqual([
      { after: 'm0001', limit: 200 },
      { after: 'm0201', limit: 200 },
    ]);
  });

  it('backs off 1 s → 2 s → 4 s → 8 s → 15 s max, ±20%', () => {
    expect([0, 1, 2, 3, 4, 5].map((n) => backoffMs(n, () => 0.5))).toEqual([
      1000, 2000, 4000, 8000, 15000, 15000,
    ]);
    expect(backoffMs(0, () => 0)).toBe(800);
    expect(backoffMs(0, () => 1)).toBe(1200);
  });

  it('close code 4401: no reconnect, session ended', async () => {
    const t = setUp();
    t.controller.start();
    (t.sockets[0] as FakeSocket).drop(SESSION_ENDED_CODE);
    vi.advanceTimersByTime(60_000);
    expect(t.sockets).toHaveLength(1);
    expect(t.ended).toHaveBeenCalledOnce();
    expect(t.state()?.connection).toBe('ended');
  });

  it('`typing` every 10 s keeps "đang làm…" to second 60; the answer hides it', async () => {
    const t = setUp();
    t.controller.start();
    const socket = t.sockets[0] as FakeSocket;
    socket.open();
    socket.frame({ type: 'typing', conversationId: 'c1' });
    for (let second = 10; second <= 60; second += 10) {
      vi.advanceTimersByTime(10_000);
      expect(t.state()?.working).toBe(true);
      if (second < 60) socket.frame({ type: 'typing', conversationId: 'c1' });
    }
    socket.frame({ type: 'message', conversationId: 'c1', message: msg(9) });
    expect(t.state()?.working).toBe(false);
  });

  it('hides "đang làm…" after 20 s without `typing`', () => {
    const t = setUp();
    t.controller.start();
    const socket = t.sockets[0] as FakeSocket;
    socket.open();
    socket.frame({ type: 'typing', conversationId: 'c1' });
    vi.advanceTimersByTime(19_999);
    expect(t.state()?.working).toBe(true);
    vi.advanceTimersByTime(1);
    expect(t.state()?.working).toBe(false);
  });

  it('a new message of the person keeps "đang làm…"; a notice ends it', () => {
    const t = setUp();
    t.controller.start();
    const socket = t.sockets[0] as FakeSocket;
    socket.frame({ type: 'typing', conversationId: 'c1' });
    socket.frame({ type: 'message', conversationId: 'c1', message: msg(5, 'user') });
    expect(t.state()?.working).toBe(true);
    socket.frame({ type: 'message', conversationId: 'c1', message: msg(6, 'notice') });
    expect(t.state()?.working).toBe(false);
  });

  it('offline shows the strip at once; online reconnects without waiting', () => {
    const t = setUp();
    t.controller.start();
    (t.sockets[0] as FakeSocket).drop();
    t.controller.offline();
    expect(t.state()?.connection).toBe('reconnecting');
    t.controller.online();
    expect(t.sockets).toHaveLength(2);
  });

  it('offline → online with the socket never closed: replaced, back to connected, catches up', async () => {
    const server = [msg(1)];
    const t = setUp(server);
    t.controller.start();
    await flush();
    const first = t.sockets[0] as FakeSocket;
    first.open();
    first.frame({ type: 'subscribed', conversationId: 'c1' });
    await flush();
    expect(t.state()?.connection).toBe('connected');

    t.controller.offline();
    expect(t.state()?.connection).toBe('reconnecting');
    server.push(msg(2));
    t.controller.online();
    expect(first.closed).toBe(true);
    expect(t.sockets).toHaveLength(2);
    // A late close of the old socket must not schedule another reconnect.
    first.drop();
    vi.advanceTimersByTime(60_000);
    expect(t.sockets).toHaveLength(2);

    const second = t.sockets[1] as FakeSocket;
    second.open();
    second.frame({ type: 'subscribed', conversationId: 'c1' });
    await flush();
    expect(t.state()?.connection).toBe('connected');
    expect(t.held().map((m) => m.seq)).toEqual([1, 2]);
  });

  it('error NOT_FOUND reports the conversation as lost', () => {
    const t = setUp();
    t.controller.start();
    (t.sockets[0] as FakeSocket).frame({ type: 'error', code: 'NOT_FOUND' });
    expect(t.lost).toHaveBeenCalledOnce();
  });
});
