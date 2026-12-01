import { ApiError } from './api.ts';
import type { SendResult } from './chat.ts';

/**
 * Optimistic sending (change add-webchat-ui, design D4). Sending goes over HTTP and never
 * waits for the WebSocket (0.2 #169); a message waits as "Đang chờ mạng…" only while the
 * browser says it is offline. A retry always reuses the first `clientMessageId` (0.2 #135).
 */

export interface PendingMessage {
  readonly clientMessageId: string;
  readonly text: string;
  readonly createdAt: string;
  readonly state: 'sending' | 'queued' | 'failed';
}

export type SendFailure = 'network' | 'rate' | 'invalid' | 'forbidden' | 'closed';

/** What a failed POST …/messages means for the screen. */
export function classifySendError(error: unknown): SendFailure {
  if (!(error instanceof ApiError)) return 'network';
  if (error.status === 429) return 'rate';
  if (error.status === 400) return 'invalid';
  if (error.status === 403) return 'forbidden';
  if (error.status === 409) return 'closed';
  return 'network';
}

export interface ChatSenderDeps {
  readonly send: (text: string, clientMessageId: string) => Promise<SendResult>;
  readonly isOnline: () => boolean;
  readonly newId: () => string;
  readonly now?: () => Date;
  readonly onChange: (pending: readonly PendingMessage[]) => void;
  readonly onSent: (result: SendResult) => void;
  /** 429 / 400: the text goes back into the composer with an error. */
  readonly onRejected: (text: string, reason: 'rate' | 'invalid') => void;
  /** 403: no longer allowed to give this worker work. */
  readonly onForbidden: () => void;
  /** 409: the conversation was closed elsewhere; the text goes back too. */
  readonly onClosed: (text: string) => void;
}

export interface ChatSender {
  submit(text: string): Promise<void>;
  retry(clientMessageId: string): Promise<void>;
  /** Browser back online: sends queued messages in order, with their own ids. */
  flushQueued(): Promise<void>;
  /** The server copy arrived (socket or catch-up): drop these local copies (review #62). */
  acknowledge(clientMessageIds: readonly string[]): void;
  pending(): readonly PendingMessage[];
}

export function createChatSender(deps: ChatSenderDeps): ChatSender {
  let list: readonly PendingMessage[] = [];
  const now = deps.now ?? (() => new Date());

  const update = (next: readonly PendingMessage[]) => {
    list = next;
    deps.onChange(list);
  };
  const setState = (id: string, state: PendingMessage['state']) =>
    update(list.map((item) => (item.clientMessageId === id ? { ...item, state } : item)));
  const remove = (id: string) => update(list.filter((item) => item.clientMessageId !== id));

  async function deliver(item: PendingMessage): Promise<void> {
    if (!deps.isOnline()) {
      setState(item.clientMessageId, 'queued');
      return;
    }
    setState(item.clientMessageId, 'sending');
    try {
      const result = await deps.send(item.text, item.clientMessageId);
      remove(item.clientMessageId);
      deps.onSent(result);
    } catch (error) {
      const failure = classifySendError(error);
      if (failure === 'network') {
        setState(item.clientMessageId, deps.isOnline() ? 'failed' : 'queued');
        return;
      }
      remove(item.clientMessageId);
      if (failure === 'forbidden') deps.onForbidden();
      else if (failure === 'closed') deps.onClosed(item.text);
      else deps.onRejected(item.text, failure);
    }
  }

  return {
    async submit(text) {
      const item: PendingMessage = {
        clientMessageId: deps.newId(),
        text,
        createdAt: now().toISOString(),
        state: 'sending',
      };
      update([...list, item]);
      await deliver(item);
    },
    async retry(clientMessageId) {
      const item = list.find((entry) => entry.clientMessageId === clientMessageId);
      if (item && item.state !== 'sending') await deliver(item);
    },
    async flushQueued() {
      for (const item of list.filter((entry) => entry.state === 'queued')) {
        await deliver(item);
      }
    },
    acknowledge(clientMessageIds) {
      const known = new Set(clientMessageIds);
      if (list.some((item) => known.has(item.clientMessageId))) {
        update(list.filter((item) => !known.has(item.clientMessageId)));
      }
    },
    pending: () => list,
  };
}

/** What a mounted conversation listens to; null while no conversation screen shows it. */
export type SenderHooks = Pick<
  ChatSenderDeps,
  'onChange' | 'onSent' | 'onRejected' | 'onForbidden' | 'onClosed'
>;

export interface SenderRegistry {
  /** The conversation's sender (created once), now reporting to `hooks`. */
  attach(conversationId: string, hooks: SenderHooks): ChatSender;
  /** The screen left: queued / failed messages and the draft stay for when it comes back. */
  detach(conversationId: string): void;
  draft(conversationId: string): string;
  setDraft(conversationId: string, text: string): void;
  /** Browser back online: every conversation's queued messages, shown or not. */
  flushAll(): Promise<void>;
}

/**
 * Senders and drafts per conversation, outliving the conversation screen: switching to
 * another worker keeps "Đang chờ mạng…" messages and the typed text (review #62).
 */
export function createSenderRegistry(
  base: Pick<ChatSenderDeps, 'isOnline' | 'newId' | 'now'> & {
    readonly send: (
      conversationId: string,
      text: string,
      clientMessageId: string,
    ) => Promise<SendResult>;
  },
): SenderRegistry {
  interface Entry {
    readonly sender: ChatSender;
    hooks: SenderHooks | null;
    draft: string;
  }
  const entries = new Map<string, Entry>();

  function entryFor(conversationId: string): Entry {
    const existing = entries.get(conversationId);
    if (existing) return existing;
    const entry: Entry = {
      hooks: null,
      draft: '',
      sender: createChatSender({
        ...base,
        send: (text, id) => base.send(conversationId, text, id),
        onChange: (pending) => entry.hooks?.onChange(pending),
        onSent: (result) => entry.hooks?.onSent(result),
        onRejected: (text, reason) => {
          if (entry.hooks) entry.hooks.onRejected(text, reason);
          else entry.draft ||= text;
        },
        onForbidden: () => entry.hooks?.onForbidden(),
        onClosed: (text) => {
          if (entry.hooks) entry.hooks.onClosed(text);
          else entry.draft ||= text;
        },
      }),
    };
    entries.set(conversationId, entry);
    return entry;
  }

  return {
    attach(conversationId, hooks) {
      const entry = entryFor(conversationId);
      entry.hooks = hooks;
      return entry.sender;
    },
    detach(conversationId) {
      const entry = entries.get(conversationId);
      if (!entry) return;
      entry.hooks = null;
      if (entry.sender.pending().length === 0 && entry.draft === '') entries.delete(conversationId);
    },
    draft: (conversationId) => entries.get(conversationId)?.draft ?? '',
    setDraft(conversationId, text) {
      entryFor(conversationId).draft = text;
    },
    async flushAll() {
      for (const entry of [...entries.values()]) await entry.sender.flushQueued();
    },
  };
}
