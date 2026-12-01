import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { MessagesSquare } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Conversation } from '@/components/chat/conversation';
import { ChatRoster } from '@/components/chat/roster';
import { Button } from '@/components/ui/button';
import { Callout } from '@/components/ui/callout';
import { t } from '@/i18n/t';
import { chatWorkersQuery } from '@/lib/chat';

const WIDE = '(min-width: 901px)';

function useWide(): boolean {
  const [wide, setWide] = useState(() => window.matchMedia(WIDE).matches);
  useEffect(() => {
    const query = window.matchMedia(WIDE);
    const update = () => setWide(query.matches);
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);
  return wide;
}

/**
 * /chat and /chat/$workerId (change add-webchat-ui, design D2). Wide screens show the list
 * and the conversation side by side; below 900px one pane at a time.
 */
export function ChatPage({ workerId }: { readonly workerId?: string }) {
  const roster = useQuery(chatWorkersQuery);
  const navigate = useNavigate();
  const wide = useWide();
  const first = roster.data?.workers[0]?.id;

  useEffect(() => {
    if (!workerId && wide && first) {
      void navigate({ to: '/chat/$workerId', params: { workerId: first }, replace: true });
    }
  }, [workerId, wide, first, navigate]);

  if (roster.isPending) {
    return (
      <p className="p-6 text-sm text-muted-foreground" role="status">
        {t('app.loading')}
      </p>
    );
  }
  if (roster.isError) {
    return (
      <div className="p-6">
        <Callout tone="danger" role="alert">
          {t('app.error.generic')}
        </Callout>
      </div>
    );
  }
  const data = roster.data;
  if (data.workers.length === 0 && data.probationHints.length === 0) {
    return (
      <div className="chat" data-single="">
        <h1 className="sr-only">{t('chat.title')}</h1>
        <Nobody />
      </div>
    );
  }
  const worker = workerId ? data.workers.find((entry) => entry.id === workerId) : undefined;
  return (
    <div className="chat" data-pane={workerId ? 'convo' : 'list'}>
      <ChatRoster roster={data} activeId={workerId ?? null} />
      {worker ? (
        <Conversation key={worker.id} worker={worker} />
      ) : (
        <section className="chat-convo chat-placeholder" aria-label={t('chat.title')}>
          {data.workers.length === 0 ? (
            <Nobody />
          ) : (
            <p className="m-auto p-6 text-center text-sm text-muted-foreground">{t('chat.pick')}</p>
          )}
        </section>
      )}
    </div>
  );
}

function Nobody() {
  return (
    <section className="chat-nobody" aria-labelledby="chat-nobody-title">
      <span className="art" aria-hidden="true">
        <MessagesSquare />
      </span>
      <h2 id="chat-nobody-title">{t('chat.nobody.title')}</h2>
      <p>{t('chat.nobody.body')}</p>
      <Button asChild variant="outline">
        <Link to="/workers">{t('chat.nobody.link')}</Link>
      </Button>
    </section>
  );
}
