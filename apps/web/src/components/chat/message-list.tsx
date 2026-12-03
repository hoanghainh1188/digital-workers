import { CalendarClock, CircleAlert, CircleStop, Info, TriangleAlert } from 'lucide-react';
import { type ReactNode, useLayoutEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { WorkerAvatar } from '@/components/workers/worker-badges';
import { t, tf } from '@/i18n/t';
import { type ChatMessage, dayLabel, groupByDay, type RosterWorker, vnTime } from '@/lib/chat';
import type { PendingMessage } from '@/lib/chat-send';
import { ApprovalCard } from './approval-card.tsx';
import { WorkerText } from './message-text.tsx';

/** "Near the bottom": new messages scroll into view only then (design D6). */
const STICK_PX = 80;

type Item =
  | { readonly kind: 'message'; readonly createdAt: string; readonly message: ChatMessage }
  | { readonly kind: 'pending'; readonly createdAt: string; readonly pending: PendingMessage };

interface MessageListProps {
  readonly worker: RosterWorker;
  readonly messages: readonly ChatMessage[];
  readonly pending: readonly PendingMessage[];
  readonly working: boolean;
  readonly onRetry: (clientMessageId: string) => void;
}

/** The message log (`role="log"`): day groups, three kinds of message, "đang làm…". */
export function MessageList({ worker, messages, pending, working, onRetry }: MessageListProps) {
  const logRef = useRef<HTMLDivElement>(null);
  const nearBottom = useRef(true);
  const [behind, setBehind] = useState(false);
  const items: Item[] = [
    ...messages.map((message) => ({
      kind: 'message' as const,
      createdAt: message.createdAt,
      message,
    })),
    ...pending.map((entry) => ({
      kind: 'pending' as const,
      createdAt: entry.createdAt,
      pending: entry,
    })),
  ];
  const lastKey = `${messages.at(-1)?.id}:${pending.length}:${working}`;

  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the content changes (lastKey).
  useLayoutEffect(() => {
    const log = logRef.current;
    if (!log) return;
    if (nearBottom.current) {
      log.scrollTop = log.scrollHeight;
      setBehind(false);
    } else {
      setBehind(true);
    }
  }, [lastKey]);

  const onScroll = () => {
    const log = logRef.current;
    if (!log) return;
    nearBottom.current = log.scrollHeight - log.scrollTop - log.clientHeight <= STICK_PX;
    if (nearBottom.current) setBehind(false);
  };
  const jump = () => {
    const log = logRef.current;
    if (!log) return;
    log.scrollTop = log.scrollHeight;
    nearBottom.current = true;
    setBehind(false);
  };
  const now = new Date();

  return (
    <div className="chat-log-wrap">
      <div
        ref={logRef}
        className="chat-log"
        role="log"
        aria-live="polite"
        aria-label={t('chat.log.label')}
        // A scrolling region must be reachable by keyboard (axe scrollable-region-focusable).
        // biome-ignore lint/a11y/noNoninteractiveTabindex: keyboard users scroll the log.
        tabIndex={0}
        onScroll={onScroll}
      >
        {items.length === 0 ? (
          <div className="chat-hello">
            <WorkerAvatar name={worker.name} color={worker.avatarColor} size="lg" />
            <h3>{tf('chat.hello.title', { name: shortName(worker.name) })}</h3>
            <p>{tf('chat.hello.body', { name: shortName(worker.name) })}</p>
          </div>
        ) : (
          groupByDay(items).map((group) => (
            <DayGroup key={group.day} label={dayText(dayLabel(group.day, now))}>
              {group.items.map((item) =>
                item.kind === 'message' ? (
                  <Message key={item.message.id} worker={worker} message={item.message} />
                ) : (
                  <Pending
                    key={item.pending.clientMessageId}
                    entry={item.pending}
                    onRetry={onRetry}
                  />
                ),
              )}
            </DayGroup>
          ))
        )}
        {working ? (
          <div className="chat-working" role="status">
            <WorkerAvatar name={worker.name} color={worker.avatarColor} />
            <span className="chat-dots" aria-hidden="true">
              <i />
              <i />
              <i />
            </span>
            <span>{tf('chat.working', { name: shortName(worker.name) })}</span>
          </div>
        ) : null}
      </div>
      {behind ? (
        <Button type="button" variant="outline" className="chat-jump" onClick={jump}>
          {t('chat.newMessages')}
        </Button>
      ) : null}
    </div>
  );
}

function DayGroup({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return (
    <>
      <span className="chat-day">{label}</span>
      {children}
    </>
  );
}

function Message({
  worker,
  message,
}: {
  readonly worker: RosterWorker;
  readonly message: ChatMessage;
}) {
  const time = <time dateTime={message.createdAt}>{vnTime(message.createdAt)}</time>;
  if (message.role === 'notice') {
    const Icon =
      message.noticeKind === 'stop'
        ? CircleStop
        : message.noticeKind === 'warn'
          ? TriangleAlert
          : Info;
    return (
      <div className="chat-notice" role="note" data-kind={message.noticeKind ?? 'neutral'}>
        <Icon aria-hidden="true" />
        <span>{message.content}</span>
      </div>
    );
  }
  if (message.role === 'approval') {
    return <ApprovalCard worker={worker} message={message} />;
  }
  if (message.role === 'worker') {
    return (
      <div className="chat-msg" data-role="worker">
        <WorkerAvatar name={worker.name} color={worker.avatarColor} />
        <div className="chat-bubble">
          <WorkerText text={message.content} />
        </div>
        <span className="meta">{time}</span>
      </div>
    );
  }
  if (message.schedule) {
    return (
      <div className="chat-scheduled" role="note">
        <span className="chat-scheduled-label">
          <CalendarClock aria-hidden="true" />
          {tf('chat.schedule.label', { label: message.schedule.label })}
        </span>
        <p>{message.content}</p>
        <span className="meta">{time}</span>
      </div>
    );
  }
  return (
    <div className="chat-msg" data-role="user">
      <div className="chat-bubble">{message.content}</div>
      <span className="meta">{time}</span>
    </div>
  );
}

function Pending({
  entry,
  onRetry,
}: {
  readonly entry: PendingMessage;
  readonly onRetry: (clientMessageId: string) => void;
}) {
  return (
    <div className="chat-msg" data-role="user" data-state={entry.state}>
      <div className="chat-bubble">{entry.text}</div>
      <span className="meta">
        {entry.state === 'failed' ? (
          <>
            <CircleAlert aria-hidden="true" className="size-3" />
            {t('chat.message.failed')}{' '}
            <button
              type="button"
              className="chat-retry"
              onClick={() => onRetry(entry.clientMessageId)}
            >
              {t('chat.message.retry')}
            </button>
          </>
        ) : entry.state === 'queued' ? (
          t('chat.message.queued')
        ) : (
          t('chat.message.sending')
        )}
      </span>
    </div>
  );
}

function dayText(label: string): string {
  if (label === 'today') return t('chat.day.today');
  if (label === 'yesterday') return t('chat.day.yesterday');
  return label;
}

/** "An · Chăm sóc đại lý" → "An" (how people call the worker). */
export function shortName(name: string): string {
  return name.split('·')[0]?.trim() || name;
}
