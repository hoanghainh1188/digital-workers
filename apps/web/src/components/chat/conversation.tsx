import { useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { ChevronLeft, Info, LoaderCircle, Plus, UserRound } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Callout } from '@/components/ui/callout';
import { WorkerAvatar, WorkerStatusBadge } from '@/components/workers/worker-badges';
import { t, tf } from '@/i18n/t';
import { ApiError } from '@/lib/api';
import {
  type ChatMessage,
  chatWorkersQuery,
  formatCount,
  MAX_MESSAGE_LENGTH,
  mergeMessages,
  openConversation,
  type RosterWorker,
  sendChatMessage,
} from '@/lib/chat';
import {
  type ChatSender,
  createSenderRegistry,
  type PendingMessage,
  type SenderHooks,
} from '@/lib/chat-send';
import { type Connection, useChatSocket } from '@/lib/chat-socket';
import { Composer } from './composer.tsx';
import { MessageList, shortName } from './message-list.tsx';
import { NewConversationDialog } from './new-conversation-dialog.tsx';

type Load = 'loading' | 'ready' | 'failed' | 'forbidden';

/** One registry for the page: queued messages are sent when back online, shown or not. */
const senders = createSenderRegistry({
  send: sendChatMessage,
  isOnline: () => navigator.onLine,
  newId: () => crypto.randomUUID(),
});
if (typeof window !== 'undefined') {
  window.addEventListener('online', () => void senders.flushAll());
}

/** Right pane: one conversation with one worker (design D3–D6). */
export function Conversation({ worker }: { readonly worker: RosterWorker }) {
  const queryClient = useQueryClient();
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [load, setLoad] = useState<Load>('loading');
  const [messages, setMessages] = useState<readonly ChatMessage[]>([]);
  const held = useRef<ChatMessage[]>([]);
  const senderRef = useRef<ChatSender | null>(null);
  const [pending, setPending] = useState<readonly PendingMessage[]>([]);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [dialog, setDialog] = useState({ open: false, busy: false, failed: false });

  const refreshRoster = useCallback(
    () => void queryClient.invalidateQueries({ queryKey: chatWorkersQuery.queryKey }),
    [queryClient],
  );

  const current = useRef<string | null>(null);
  const show = useCallback((id: string) => {
    setLoad('ready');
    // Re-opening the same conversation (after `NOT_FOUND`) keeps what is on screen.
    if (current.current === id) return;
    current.current = id;
    held.current = [];
    setMessages([]);
    setConversationId(id);
  }, []);

  const open = useCallback(
    async (fresh = false) => {
      try {
        show((await openConversation(worker.id, fresh)).id);
        if (fresh) refreshRoster();
      } catch (failure) {
        if (fresh) throw failure;
        const status = failure instanceof ApiError ? failure.status : 0;
        setLoad(status === 403 || status === 404 ? 'forbidden' : 'failed');
      }
    },
    [worker.id, show, refreshRoster],
  );

  useEffect(() => {
    void open();
  }, [open]);

  const receive = useCallback(
    (incoming: readonly ChatMessage[]) => {
      held.current = mergeMessages(held.current, incoming);
      setMessages(held.current);
      // The server copy of a message still shown as pending (socket before POST answer).
      const ids = incoming.flatMap((message) => message.clientMessageId ?? []);
      if (ids.length) senderRef.current?.acknowledge(ids);
      if (incoming.some((message) => message.role !== 'user')) refreshRoster();
    },
    [refreshRoster],
  );

  const socket = useChatSocket(load === 'ready' ? conversationId : null, {
    onMessages: receive,
    lastServerId: () => held.current.at(-1)?.id ?? null,
    onLost: () => void open(),
  });

  // Sender and draft live in the registry, keyed by conversation: they outlive this screen
  // when the person switches worker (review #62). The hooks read the latest callbacks.
  const [sender, setSender] = useState<ChatSender | null>(null);
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const hooks = useRef<SenderHooks | null>(null);
  hooks.current = {
    onChange: setPending,
    onSent: (result) => {
      receive(result.notice ? [result.message, result.notice] : [result.message]);
      refreshRoster();
    },
    onRejected: (text, reason) => {
      setDraft((current) => current || text);
      setError(
        reason === 'rate'
          ? t('chat.composer.rateLimited')
          : tf('chat.composer.invalid', { max: formatCount(MAX_MESSAGE_LENGTH) }),
      );
    },
    onForbidden: () => setLoad('forbidden'),
    onClosed: (text) => {
      setDraft((current) => current || text);
      setError(t('chat.composer.closed'));
      void open();
    },
  };

  useEffect(() => {
    if (!conversationId) return;
    const attached = senders.attach(conversationId, {
      onChange: (list) => hooks.current?.onChange(list),
      onSent: (result) => hooks.current?.onSent(result),
      onRejected: (text, reason) => hooks.current?.onRejected(text, reason),
      onForbidden: () => hooks.current?.onForbidden(),
      onClosed: (text) => hooks.current?.onClosed(text),
    });
    senderRef.current = attached;
    setSender(attached);
    // Sent while this screen was away: drop what the server already holds.
    attached.acknowledge(held.current.flatMap((message) => message.clientMessageId ?? []));
    setPending(attached.pending());
    const saved = senders.draft(conversationId);
    setDraft((current) => saved || current);
    return () => {
      senderRef.current = null;
      senders.setDraft(conversationId, draftRef.current);
      senders.detach(conversationId);
    };
  }, [conversationId]);

  const send = (text: string) => {
    if (!sender) return;
    setDraft('');
    setError(null);
    void sender.submit(text);
  };

  const startFresh = async () => {
    setDialog({ open: true, busy: true, failed: false });
    try {
      await open(true);
      setDraft('');
      setError(null);
      setDialog({ open: false, busy: false, failed: false });
    } catch {
      setDialog({ open: true, busy: false, failed: true });
    }
  };

  const name = shortName(worker.name);
  const stored = new Set(messages.flatMap((message) => message.clientMessageId ?? []));
  return (
    <section className="chat-convo" aria-labelledby="chat-convo-title">
      <header className="chat-convo-head">
        <Button asChild variant="ghost" size="icon" className="chat-back">
          <Link to="/chat" aria-label={t('chat.back')}>
            <ChevronLeft aria-hidden="true" />
          </Link>
        </Button>
        <WorkerAvatar name={worker.name} color={worker.avatarColor} />
        <div className="min-w-0">
          <h2 id="chat-convo-title">
            <span>{worker.name}</span>
            <WorkerStatusBadge status={worker.status} />
          </h2>
          <p>
            {worker.managerName
              ? tf('chat.head.meta', {
                  department: worker.departmentName,
                  manager: worker.managerName,
                })
              : tf('chat.head.metaNoManager', { department: worker.departmentName })}
          </p>
        </div>
        <div className="actions">
          <Button asChild variant="ghost">
            <Link to="/workers/$id" params={{ id: worker.id }} aria-label={t('chat.profile.label')}>
              <UserRound aria-hidden="true" />
              <span className="label">{t('chat.profile')}</span>
            </Link>
          </Button>
          <Button
            type="button"
            variant="outline"
            aria-label={t('chat.new')}
            disabled={load !== 'ready'}
            onClick={() => setDialog({ open: true, busy: false, failed: false })}
          >
            <Plus aria-hidden="true" />
            <span className="label">{t('chat.new')}</span>
          </Button>
        </div>
      </header>
      <Strip connection={socket.connection} probation={worker.status === 'probation'} />
      {load === 'ready' ? (
        <MessageList
          worker={worker}
          messages={messages}
          pending={pending.filter((entry) => !stored.has(entry.clientMessageId))}
          working={socket.working}
          onRetry={(id) => void sender?.retry(id)}
        />
      ) : (
        <div className="chat-log">
          {load === 'loading' ? (
            <p className="m-auto text-sm text-muted-foreground" role="status">
              {t('chat.loading')}
            </p>
          ) : load === 'failed' ? (
            <Callout tone="danger" role="alert" className="m-auto">
              {t('chat.loadFailed')}
            </Callout>
          ) : null}
        </div>
      )}
      {load === 'forbidden' ? (
        <footer className="chat-composer">
          <Callout tone="warning" role="alert">
            {t('chat.composer.forbidden')}
          </Callout>
        </footer>
      ) : (
        <Composer
          workerName={name}
          value={draft}
          error={error}
          busy={load !== 'ready' || !sender}
          onChange={(value) => {
            setDraft(value);
            if (error) setError(null);
          }}
          onSend={send}
        />
      )}
      <NewConversationDialog
        open={dialog.open}
        busy={dialog.busy}
        failed={dialog.failed}
        onOpenChange={(next) => setDialog({ open: next, busy: false, failed: false })}
        onConfirm={() => void startFresh()}
      />
    </section>
  );
}

/** At most one strip: the connection wins over probation (it decides whether anything works). */
function Strip({
  connection,
  probation,
}: {
  readonly connection: Connection;
  readonly probation: boolean;
}) {
  if (connection === 'reconnecting') {
    return (
      <div className="chat-strip" data-kind="offline" role="status">
        <LoaderCircle aria-hidden="true" />
        <span>{t('chat.strip.offline')}</span>
      </div>
    );
  }
  if (!probation) return null;
  return (
    <div className="chat-strip" data-kind="probation">
      <Info aria-hidden="true" />
      <span>
        <b>{t('chat.strip.probation.title')}</b>
        {t('chat.strip.probation.body')}
      </span>
    </div>
  );
}
