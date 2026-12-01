import { useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { ChevronLeft, Info, LoaderCircle, Plus, UserRound } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
import { createChatSender, type PendingMessage } from '@/lib/chat-send';
import { type Connection, useChatSocket } from '@/lib/chat-socket';
import { Composer } from './composer.tsx';
import { MessageList, shortName } from './message-list.tsx';
import { NewConversationDialog } from './new-conversation-dialog.tsx';

type Load = 'loading' | 'ready' | 'failed' | 'forbidden';

/** Right pane: one conversation with one worker (design D3–D6). */
export function Conversation({ worker }: { readonly worker: RosterWorker }) {
  const queryClient = useQueryClient();
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [load, setLoad] = useState<Load>('loading');
  const [messages, setMessages] = useState<readonly ChatMessage[]>([]);
  const held = useRef<ChatMessage[]>([]);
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
    setPending([]);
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
      if (incoming.some((message) => message.role !== 'user')) refreshRoster();
    },
    [refreshRoster],
  );

  const socket = useChatSocket(load === 'ready' ? conversationId : null, {
    onMessages: receive,
    lastServerId: () => held.current.at(-1)?.id ?? null,
    onLost: () => void open(),
  });

  const sender = useMemo(() => {
    if (!conversationId) return null;
    return createChatSender({
      send: (text, clientMessageId) => sendChatMessage(conversationId, text, clientMessageId),
      isOnline: () => navigator.onLine,
      newId: () => crypto.randomUUID(),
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
    });
  }, [conversationId, receive, refreshRoster, open]);

  useEffect(() => {
    if (!sender) return;
    const flush = () => void sender.flushQueued();
    window.addEventListener('online', flush);
    return () => window.removeEventListener('online', flush);
  }, [sender]);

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
          pending={pending}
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
