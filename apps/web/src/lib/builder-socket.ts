import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import {
  backoffMs,
  browserSocket,
  type Connection,
  PING_MS,
  SESSION_ENDED_CODE,
  type SocketLike,
  socketUrl,
} from './chat-socket.ts';
import { meQuery } from './queries.ts';
import { BUSY_POLL_MS } from './skill-builder.ts';

/**
 * Live updates of one skill builder session (change add-skill-builder-ui D3): subscribe to
 * `builder:<id>` on the web chat socket and read the session again after `subscribed` and
 * every `builder` frame. While the socket is down and the assistant works, ask again every
 * 5 s, since a frame sent while the socket was down is lost. A plain controller so it is
 * tested with a fake socket and fake timers; the hook wires it to the browser and React.
 */

export interface BuilderSocketDeps {
  readonly sessionId: string;
  readonly createSocket: () => SocketLike;
  /** Reads the session again; failures are the caller's (a 404 ends the session). */
  readonly read: () => Promise<void>;
  /** The assistant is working, as last read. */
  readonly isBusy: () => boolean;
  readonly onConnection: (connection: Connection) => void;
  /** Close code 4401: the sign-in ended; never reconnect. */
  readonly onSessionEnded: () => void;
  readonly random?: () => number;
}

export interface BuilderSocketController {
  start(): void;
  stop(): void;
  online(): void;
  offline(): void;
  /** A command made the assistant busy: poll if the socket is down (D3). */
  busyChanged(): void;
}

type Timer = ReturnType<typeof setTimeout>;
type Frame = { type: 'subscribed' } | { type: 'builder' } | { type: 'error'; code: string };

function parseFrame(data: unknown): Frame | null {
  if (typeof data !== 'string') return null;
  try {
    const frame = JSON.parse(data) as Partial<Frame> | null;
    return frame && typeof frame.type === 'string' ? (frame as Frame) : null;
  } catch {
    return null;
  }
}

export function createBuilderSocket(deps: BuilderSocketDeps): BuilderSocketController {
  let socket: SocketLike | null = null;
  let stopped = false;
  let attempt = 0;
  let connection: Connection = 'connecting';
  let reconnectTimer: Timer | null = null;
  let pingTimer: ReturnType<typeof setInterval> | null = null;
  let pollTimer: Timer | null = null;
  let reading = false;
  let readAgain = false;

  const setConnection = (next: Connection) => {
    if (next === connection) return;
    connection = next;
    deps.onConnection(next);
  };

  /** One read at a time; a frame during a read asks for exactly one more. */
  async function read(): Promise<void> {
    if (reading) {
      readAgain = true;
      return;
    }
    reading = true;
    try {
      await deps.read();
    } catch {
      // The caller shows read errors (D5); the controller only keeps the cadence.
    } finally {
      reading = false;
    }
    if (readAgain && !stopped) {
      readAgain = false;
      await read();
    }
  }

  const stopPoll = () => {
    if (pollTimer) clearTimeout(pollTimer);
    pollTimer = null;
  };

  function schedulePoll(): void {
    if (stopped || pollTimer || connection === 'connected' || !deps.isBusy()) return;
    pollTimer = setTimeout(async () => {
      pollTimer = null;
      if (stopped || connection === 'connected' || !deps.isBusy()) return;
      await read();
      schedulePoll();
    }, BUSY_POLL_MS);
  }

  const clearPing = () => {
    if (pingTimer) clearInterval(pingTimer);
    pingTimer = null;
  };

  function handleFrame(frame: Frame): void {
    switch (frame.type) {
      case 'subscribed':
        attempt = 0;
        setConnection('connected');
        stopPoll();
        void read();
        return;
      case 'builder':
        void read();
        return;
      case 'error':
        // NOT_FOUND: the session is gone; the read shows why (D5).
        if (frame.code === 'NOT_FOUND') void read();
        return;
    }
  }

  function scheduleReconnect(): void {
    if (stopped) return;
    setConnection('reconnecting');
    schedulePoll();
    if (reconnectTimer) return;
    const delay = backoffMs(attempt, deps.random);
    attempt += 1;
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      connect();
    }, delay);
  }

  function connect(): void {
    if (stopped) return;
    const current = deps.createSocket();
    socket = current;
    current.onopen = () => {
      current.send(
        JSON.stringify({ type: 'subscribe', conversationId: `builder:${deps.sessionId}` }),
      );
      clearPing();
      pingTimer = setInterval(() => current.send(JSON.stringify({ type: 'ping' })), PING_MS);
    };
    current.onmessage = (event) => {
      if (socket !== current) return;
      const frame = parseFrame(event.data);
      if (frame) handleFrame(frame);
    };
    current.onclose = (event) => {
      if (socket !== current) return;
      socket = null;
      clearPing();
      if (stopped) return;
      if (event.code === SESSION_ENDED_CODE) {
        stopped = true;
        stopPoll();
        setConnection('ended');
        deps.onSessionEnded();
        return;
      }
      scheduleReconnect();
    };
  }

  return {
    start() {
      connect();
    },
    stop() {
      stopped = true;
      clearPing();
      stopPoll();
      if (reconnectTimer) clearTimeout(reconnectTimer);
      const current = socket;
      socket = null;
      current?.close();
    },
    online() {
      if (stopped) return;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      reconnectTimer = null;
      attempt = 0;
      const stale = socket;
      socket = null;
      clearPing();
      stale?.close();
      connect();
    },
    offline() {
      if (stopped) return;
      setConnection('reconnecting');
      schedulePoll();
    },
    busyChanged() {
      schedulePoll();
    },
  };
}

/**
 * Keeps the session subscribed while mounted. `read` re-reads the session query; `isBusy`
 * reads the latest cached `busy`.
 */
export function useBuilderSocket(
  sessionId: string | null,
  handlers: { readonly read: () => Promise<void>; readonly isBusy: () => boolean },
): { connection: Connection; busyChanged: () => void } {
  const queryClient = useQueryClient();
  const [connection, setConnection] = useState<Connection>('connecting');
  const latest = useRef(handlers);
  latest.current = handlers;
  const controller = useRef<BuilderSocketController | null>(null);

  useEffect(() => {
    if (!sessionId) return;
    setConnection('connecting');
    const current = createBuilderSocket({
      sessionId,
      createSocket: () => browserSocket(socketUrl()),
      read: () => latest.current.read(),
      isBusy: () => latest.current.isBusy(),
      onConnection: setConnection,
      onSessionEnded: () => void queryClient.invalidateQueries({ queryKey: meQuery.queryKey }),
    });
    controller.current = current;
    const goOnline = () => current.online();
    const goOffline = () => current.offline();
    window.addEventListener('online', goOnline);
    window.addEventListener('offline', goOffline);
    current.start();
    if (!navigator.onLine) current.offline();
    return () => {
      window.removeEventListener('online', goOnline);
      window.removeEventListener('offline', goOffline);
      current.stop();
      controller.current = null;
    };
  }, [sessionId, queryClient]);

  return { connection, busyChanged: () => controller.current?.busyChanged() };
}
