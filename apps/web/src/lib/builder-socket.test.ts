import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createBuilderSocket } from './builder-socket.ts';
import { type Connection, SESSION_ENDED_CODE, type SocketLike } from './chat-socket.ts';

/** Change add-skill-builder-ui task 1.3 (design D3). */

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

function setUp() {
  const sockets: FakeSocket[] = [];
  const connections: Connection[] = [];
  let busy = false;
  let reads = 0;
  let release: (() => void) | null = null;
  let hold = false;
  const ended = vi.fn();
  const controller = createBuilderSocket({
    sessionId: 's1',
    createSocket: () => {
      const socket = new FakeSocket();
      sockets.push(socket);
      return socket;
    },
    read: () => {
      reads += 1;
      if (!hold) return Promise.resolve();
      return new Promise<void>((resolve) => {
        release = resolve;
      });
    },
    isBusy: () => busy,
    onConnection: (connection) => connections.push(connection),
    onSessionEnded: ended,
    random: () => 0.5,
  });
  return {
    controller,
    sockets,
    connections,
    ended,
    get reads() {
      return reads;
    },
    setBusy: (value: boolean) => {
      busy = value;
    },
    holdReads: (value: boolean) => {
      hold = value;
    },
    release: () => {
      const done = release;
      release = null;
      done?.();
    },
    last: () => sockets.at(-1) as FakeSocket,
  };
}

const flush = () => vi.advanceTimersByTimeAsync(0);

describe('builder socket', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('subscribes to builder:<id> and reads after subscribed and every builder frame', async () => {
    const t = setUp();
    t.controller.start();
    t.last().open();
    expect(t.last().sent[0]).toEqual({ type: 'subscribe', conversationId: 'builder:s1' });
    t.last().frame({ type: 'subscribed', conversationId: 'builder:s1' });
    await flush();
    expect(t.connections.at(-1)).toBe('connected');
    expect(t.reads).toBe(1);
    t.last().frame({ type: 'builder', sessionId: 's1', kind: 'turn' });
    await flush();
    expect(t.reads).toBe(2);
    t.controller.stop();
  });

  it('frames during a read ask for exactly one more read', async () => {
    const t = setUp();
    t.controller.start();
    t.last().open();
    t.holdReads(true);
    t.last().frame({ type: 'subscribed' });
    t.last().frame({ type: 'builder' });
    t.last().frame({ type: 'builder' });
    t.last().frame({ type: 'builder' });
    expect(t.reads).toBe(1);
    t.holdReads(false);
    t.release();
    await flush();
    expect(t.reads).toBe(2);
    t.controller.stop();
  });

  it('socket drops while busy → a read every 5 s, stopping when busy is false', async () => {
    const t = setUp();
    t.controller.start();
    t.last().open();
    t.last().frame({ type: 'subscribed' });
    await flush();
    const before = t.reads;
    t.setBusy(true);
    t.last().drop();
    expect(t.connections.at(-1)).toBe('reconnecting');
    // The reconnect attempt keeps failing: the server is unreachable.
    await vi.advanceTimersByTimeAsync(1_000);
    t.last().drop();
    await vi.advanceTimersByTimeAsync(4_000);
    expect(t.reads).toBe(before + 1);
    t.setBusy(false);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(t.reads).toBe(before + 1);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(t.reads).toBe(before + 1);
    t.controller.stop();
  });

  it('no polling when the socket drops while idle', async () => {
    const t = setUp();
    t.controller.start();
    t.last().open();
    t.last().frame({ type: 'subscribed' });
    await flush();
    const before = t.reads;
    t.last().drop();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(t.reads).toBe(before);
    t.controller.stop();
  });

  it('reconnects with back-off and subscribes again; polling stops once connected', async () => {
    const t = setUp();
    t.controller.start();
    t.last().open();
    t.last().frame({ type: 'subscribed' });
    await flush();
    t.setBusy(true);
    t.last().drop();
    expect(t.sockets).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(t.sockets).toHaveLength(2);
    t.last().open();
    expect(t.last().sent[0]).toEqual({ type: 'subscribe', conversationId: 'builder:s1' });
    t.last().frame({ type: 'subscribed' });
    await flush();
    const after = t.reads;
    await vi.advanceTimersByTimeAsync(15_000);
    expect(t.reads).toBe(after);
    expect(t.connections.at(-1)).toBe('connected');
    t.controller.stop();
  });

  it('a command while offline starts polling', async () => {
    const t = setUp();
    t.controller.start();
    t.controller.offline();
    t.setBusy(true);
    t.controller.busyChanged();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(t.reads).toBe(1);
    t.controller.stop();
  });

  it('close code 4401 ends without reconnecting', async () => {
    const t = setUp();
    t.controller.start();
    t.last().open();
    t.last().drop(SESSION_ENDED_CODE);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(t.ended).toHaveBeenCalledOnce();
    expect(t.sockets).toHaveLength(1);
    expect(t.connections.at(-1)).toBe('ended');
  });

  it('error NOT_FOUND reads the session so the page shows why it ended', async () => {
    const t = setUp();
    t.controller.start();
    t.last().open();
    t.last().frame({ type: 'error', code: 'NOT_FOUND' });
    await flush();
    expect(t.reads).toBe(1);
    t.controller.stop();
  });
});
