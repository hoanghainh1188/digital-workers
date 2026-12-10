import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { type ChatMessage, fetchMessages, SYNC_PAGE_LIMIT } from './chat.ts';
import { meQuery } from './queries.ts';

/**
 * WebSocket life cycle of one conversation (change add-webchat-ui, design D3). The logic is
 * a plain controller so it can be tested with a fake socket and fake timers; the hook only
 * wires it to the browser and React.
 */

/** Close code for an ended session / locked account (api chat-ws). */
export const SESSION_ENDED_CODE = 4401;
export const PING_MS = 30_000;
/** "Đang làm…" hides this long after the last `typing` (0.2 #168). */
export const TYPING_TIMEOUT_MS = 20_000;
const BACKOFF_START_MS = 1_000;
const BACKOFF_MAX_MS = 15_000;
const JITTER = 0.2;

export type Connection = 'connecting' | 'connected' | 'reconnecting' | 'ended';

export interface ChatSocketState {
  readonly connection: Connection;
  /** The worker is working on a Task ("… đang làm…"). */
  readonly working: boolean;
}

/** The part of `WebSocket` the controller uses. */
export interface SocketLike {
  onopen: (() => void) | null;
  onmessage: ((event: { readonly data: unknown }) => void) | null;
  onclose: ((event: { readonly code: number }) => void) | null;
  send(data: string): void;
  close(): void;
}

type Timer = ReturnType<typeof setTimeout>;

export interface ChatSocketDeps {
  readonly conversationId: string;
  readonly createSocket: () => SocketLike;
  /** One page of messages after `after` (from the start when null). */
  readonly fetchPage: (after: string | null, limit: number) => Promise<ChatMessage[]>;
  /** New or re-read messages; the caller merges them by id / seq. */
  readonly onMessages: (messages: readonly ChatMessage[]) => void;
  /** The id of the newest message the caller holds from the server. */
  readonly lastServerId: () => string | null;
  readonly onState: (state: ChatSocketState) => void;
  /** Close code 4401: the session ended; never reconnect. */
  readonly onSessionEnded: () => void;
  /** `error: NOT_FOUND`: access lost or conversation closed elsewhere. */
  readonly onLost: () => void;
  readonly onSyncError?: (error: unknown) => void;
  readonly random?: () => number;
  readonly pageLimit?: number;
}

export interface ChatSocketController {
  start(): void;
  stop(): void;
  /** Browser `online`: reconnect now instead of waiting for the back-off. */
  online(): void;
  /** Browser `offline`: show "Mất kết nối" at once. */
  offline(): void;
}

/** Back-off before reconnect attempt `attempt` (0-based): 1 s → 2 s → … → 15 s, ±20%. */
export function backoffMs(attempt: number, random: () => number = Math.random): number {
  const base = Math.min(BACKOFF_START_MS * 2 ** attempt, BACKOFF_MAX_MS);
  return Math.round(base * (1 + (random() * 2 - 1) * JITTER));
}

type Frame =
  | { type: 'subscribed' }
  | { type: 'message'; message: ChatMessage }
  | { type: 'typing' }
  | { type: 'error'; code: string };

function parseFrame(data: unknown): Frame | null {
  if (typeof data !== 'string') return null;
  try {
    const frame = JSON.parse(data) as Partial<Frame> | null;
    return frame && typeof frame.type === 'string' ? (frame as Frame) : null;
  } catch {
    return null;
  }
}

export function createChatSocket(deps: ChatSocketDeps): ChatSocketController {
  const limit = deps.pageLimit ?? SYNC_PAGE_LIMIT;
  let socket: SocketLike | null = null;
  let stopped = false;
  let attempt = 0;
  let reconnectTimer: Timer | null = null;
  let pingTimer: ReturnType<typeof setInterval> | null = null;
  let typingTimer: Timer | null = null;
  let state: ChatSocketState = { connection: 'connecting', working: false };
  let syncing = false;
  let syncAgain = false;

  const setState = (next: Partial<ChatSocketState>) => {
    const merged = { ...state, ...next };
    if (merged.connection === state.connection && merged.working === state.working) return;
    state = merged;
    deps.onState(state);
  };

  const stopWorking = () => {
    if (typingTimer) clearTimeout(typingTimer);
    typingTimer = null;
    setState({ working: false });
  };

  const receive = (messages: readonly ChatMessage[]) => {
    if (messages.length === 0) return;
    deps.onMessages(messages);
    // An answer or a notice ends "đang làm…"; a newer message of the person does not.
    if (messages.at(-1)?.role !== 'user') stopWorking();
  };

  /** Reads every page after the newest message held; one sync at a time (0.2 #168). */
  async function sync(): Promise<void> {
    if (syncing) {
      syncAgain = true;
      return;
    }
    syncing = true;
    try {
      let after = deps.lastServerId();
      for (;;) {
        const page = await deps.fetchPage(after, limit);
        if (stopped) return;
        receive(page);
        if (page.length < limit) break;
        after = page.at(-1)?.id ?? after;
      }
    } catch (error) {
      deps.onSyncError?.(error);
    } finally {
      syncing = false;
    }
    if (syncAgain && !stopped) {
      syncAgain = false;
      await sync();
    }
  }

  const clearPing = () => {
    if (pingTimer) clearInterval(pingTimer);
    pingTimer = null;
  };

  function handleFrame(frame: Frame): void {
    switch (frame.type) {
      case 'subscribed':
        attempt = 0;
        setState({ connection: 'connected' });
        void sync();
        return;
      case 'message':
        receive([frame.message]);
        return;
      case 'typing':
        setState({ working: true });
        if (typingTimer) clearTimeout(typingTimer);
        typingTimer = setTimeout(stopWorking, TYPING_TIMEOUT_MS);
        return;
      case 'error':
        if (frame.code === 'NOT_FOUND') deps.onLost();
        return;
    }
  }

  function scheduleReconnect(): void {
    if (stopped || reconnectTimer) return;
    setState({ connection: 'reconnecting' });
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
      current.send(JSON.stringify({ type: 'subscribe', conversationId: deps.conversationId }));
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
        setState({ connection: 'ended' });
        deps.onSessionEnded();
        return;
      }
      scheduleReconnect();
    };
  }

  return {
    start() {
      // The first read runs at once; the one after `subscribed` waits for it (no overlap).
      void sync();
      connect();
    },
    stop() {
      stopped = true;
      clearPing();
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (typingTimer) clearTimeout(typingTimer);
      const current = socket;
      socket = null;
      current?.close();
    },
    online() {
      if (stopped) return;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      reconnectTimer = null;
      attempt = 0;
      // A short network loss may leave the old socket open but stale: replace it, so the
      // new `subscribed` brings the state back to connected and catches up (review #62).
      const stale = socket;
      socket = null;
      clearPing();
      stale?.close();
      connect();
    },
    offline() {
      if (stopped) return;
      setState({ connection: 'reconnecting' });
    },
  };
}

/** A browser WebSocket behind the controller's small interface. */
export function browserSocket(url: string): SocketLike {
  const ws = new WebSocket(url);
  const adapter: SocketLike = {
    onopen: null,
    onmessage: null,
    onclose: null,
    send: (data) => ws.send(data),
    close: () => ws.close(),
  };
  ws.addEventListener('open', () => adapter.onopen?.());
  ws.addEventListener('message', (event) => adapter.onmessage?.({ data: event.data }));
  ws.addEventListener('close', (event) => adapter.onclose?.({ code: event.code }));
  return adapter;
}

/** The web chat socket, also used by the skill builder (`builder:<id>`). */
export function socketUrl(): string {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${window.location.host}/api/chat/ws`;
}

/**
 * Keeps `conversationId` subscribed while mounted: initial read, catch-up after every
 * `subscribed`, "đang làm…", reconnect with back-off, `online` / `offline`.
 */
export function useChatSocket(
  conversationId: string | null,
  handlers: {
    readonly onMessages: (messages: readonly ChatMessage[]) => void;
    readonly lastServerId: () => string | null;
    readonly onLost: () => void;
  },
): ChatSocketState {
  const queryClient = useQueryClient();
  const [state, setState] = useState<ChatSocketState>({
    connection: 'connecting',
    working: false,
  });
  const latest = useRef(handlers);
  latest.current = handlers;

  useEffect(() => {
    if (!conversationId) return;
    setState({ connection: 'connecting', working: false });
    const controller = createChatSocket({
      conversationId,
      createSocket: () => browserSocket(socketUrl()),
      fetchPage: (after, limit) => fetchMessages(conversationId, { after, limit }),
      onMessages: (messages) => latest.current.onMessages(messages),
      lastServerId: () => latest.current.lastServerId(),
      onState: setState,
      onSessionEnded: () => void queryClient.invalidateQueries({ queryKey: meQuery.queryKey }),
      onLost: () => latest.current.onLost(),
    });
    const goOnline = () => controller.online();
    const goOffline = () => controller.offline();
    window.addEventListener('online', goOnline);
    window.addEventListener('offline', goOffline);
    controller.start();
    if (!navigator.onLine) controller.offline();
    return () => {
      window.removeEventListener('online', goOnline);
      window.removeEventListener('offline', goOffline);
      controller.stop();
    };
  }, [conversationId, queryClient]);

  return state;
}
