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
    pending: () => list,
  };
}
