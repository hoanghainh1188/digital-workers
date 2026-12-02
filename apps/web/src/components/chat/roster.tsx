import { Link } from '@tanstack/react-router';
import { Search } from 'lucide-react';
import { useState } from 'react';
import { Callout } from '@/components/ui/callout';
import { WorkerAvatar, WorkerStatusBadge } from '@/components/workers/worker-badges';
import { t, tf } from '@/i18n/t';
import { matchesName, type Roster, type RosterWorker, rosterTime } from '@/lib/chat';

interface ChatRosterProps {
  readonly roster: Roster;
  readonly activeId: string | null;
}

/** Left pane: workers the viewer may chat with, a name search and the Owner hints. */
export function ChatRoster({ roster, activeId }: ChatRosterProps) {
  const [query, setQuery] = useState('');
  const shown = query.trim()
    ? roster.workers.filter((worker) => matchesName(worker.name, query))
    : roster.workers;
  return (
    <aside className="chat-roster" aria-labelledby="chat-roster-title">
      <div className="chat-roster-head">
        <h1 id="chat-roster-title">{t('chat.title')}</h1>
        <div className="chat-search">
          <Search aria-hidden="true" />
          <label className="sr-only" htmlFor="chat-search">
            {t('chat.search.label')}
          </label>
          <input
            id="chat-search"
            type="search"
            value={query}
            placeholder={t('chat.search.placeholder')}
            onChange={(event) => setQuery(event.target.value)}
          />
        </div>
      </div>
      {roster.probationHints.map((hint) => (
        <Callout key={hint.id} tone="info" className="chat-roster-hint">
          {tf('chat.roster.hint', { name: hint.name })}{' '}
          <Link to="/workers/$id" params={{ id: hint.id }}>
            {t('chat.roster.hintLink')}
          </Link>
        </Callout>
      ))}
      <ul aria-label={t('chat.roster.label')}>
        {shown.map((worker) => (
          <li key={worker.id}>
            <Peer worker={worker} active={worker.id === activeId} />
          </li>
        ))}
        {shown.length === 0 && query.trim() ? (
          <li className="px-2.5 py-3 text-sm text-muted-foreground">
            {tf('chat.roster.noMatch', { q: query.trim() })}
          </li>
        ) : null}
      </ul>
    </aside>
  );
}

function Peer({ worker, active }: { readonly worker: RosterWorker; readonly active: boolean }) {
  const last = worker.lastMessage;
  const time = last ? rosterTime(last.createdAt, new Date()) : null;
  return (
    <Link
      to="/chat/$workerId"
      params={{ workerId: worker.id }}
      className="chat-peer"
      aria-current={active ? 'page' : undefined}
    >
      <WorkerAvatar name={worker.name} color={worker.avatarColor} />
      <b>{worker.name}</b>
      {last && time ? (
        <time dateTime={last.createdAt}>
          {time === 'yesterday' ? t('chat.day.yesterday') : time}
        </time>
      ) : (
        <span />
      )}
      <span className="last">
        <WorkerStatusBadge status={worker.status} />
        <span>{last ? last.content : t('chat.roster.noMessages')}</span>
      </span>
    </Link>
  );
}
