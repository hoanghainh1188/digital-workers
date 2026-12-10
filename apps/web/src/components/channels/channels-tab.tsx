import type { Role } from '@dw/core/permissions';
import { can } from '@dw/core/permissions';
import type { WorkerStatus } from '@dw/core/workers';
import { useQuery } from '@tanstack/react-query';
import { StatusBadge } from '@/components/ui/badge';
import { Callout } from '@/components/ui/callout';
import { t, tf } from '@/i18n/t';
import { ApiError } from '@/lib/api';
import {
  botQuery,
  botState,
  briefsQuery,
  type ChannelBrief,
  type ChannelKind,
  channelErrorKey,
} from '@/lib/channels';
import {
  BotCard,
  botHandle,
  type CardWorker,
  ChannelMark,
  cardClass,
  EmptyCard,
} from './bot-card.tsx';
import { GroupsList } from './groups-list.tsx';

/**
 * Tab "Kênh chat" of the worker profile (docs/design/screens/channel-connect.html, change
 * add-channel-telegram-ui). Owner / Admin get the full cards (D2); everyone else who may see
 * the worker gets the read-only view from GET /api/workers/:id/channels (D1, 0.2 #324).
 */

export interface TabWorker {
  readonly id: string;
  readonly name: string;
  readonly status: WorkerStatus;
}

const KINDS: readonly ChannelKind[] = ['telegram', 'zalo'];

/**
 * The page "Tài khoản chat" comes in half 2 (task 4.1); until then the sentence names it
 * without a link that would lead nowhere (review of PR #131).
 */
const CHAT_ACCOUNTS_ROUTE: string | null = null;

/** Owner / Admin connect bots; `channel.connect` is the code name of 0.2 #147. */
export function managesChannels(role: Role): boolean {
  return can(role, 'channel.connect') !== false;
}

export function ChannelsTab({ worker, role }: { worker: TabWorker; role: Role }) {
  const offboarded = worker.status === 'offboarded';
  const manages = managesChannels(role);
  return (
    <div className="grid gap-5">
      <LifecycleNote worker={worker} manages={manages} />
      {manages ? (
        <FullView worker={{ id: worker.id, name: worker.name, offboarded }} />
      ) : (
        <ReadOnlyView worker={worker} />
      )}
    </div>
  );
}

/** Lifecycle sentences (spec "Kênh chat theo vòng đời worker"). Pure for tests. */
export function LifecycleNote({ worker, manages }: { worker: TabWorker; manages: boolean }) {
  if (worker.status === 'draft' || worker.status === 'probation') {
    return (
      <Callout tone="info">
        <b className="block">
          {tf('channels.note.trial.title', {
            worker: worker.name,
            status: t(`worker.status.${worker.status}`).toLowerCase(),
          })}
        </b>
        {manages ? tf('channels.note.trial', { worker: worker.name }) : null}
      </Callout>
    );
  }
  if (worker.status === 'offboarded') {
    return (
      <Callout tone="warning">
        <b className="block">{tf('channels.note.off.title', { worker: worker.name })}</b>
        {t('channels.note.off.body')}
        {manages ? ` ${t('channels.note.off.remove')}` : null}
      </Callout>
    );
  }
  return null;
}

function FullView({ worker }: { worker: CardWorker }) {
  const telegram = useQuery(botQuery(worker.id, 'telegram'));
  return (
    <>
      <div className="grid items-start gap-5 lg:grid-cols-2">
        {KINDS.map((kind) => (
          <BotCard key={kind} kind={kind} worker={worker} />
        ))}
      </div>
      {telegram.data && telegram.data.status !== 'error' && !worker.offboarded ? (
        <GroupsList workerId={worker.id} botUsername={telegram.data.botUsername} />
      ) : null}
    </>
  );
}

function ReadOnlyView({ worker }: { worker: TabWorker }) {
  const briefs = useQuery(briefsQuery(worker.id));
  const offboarded = worker.status === 'offboarded';
  if (briefs.isPending) return <p className="text-muted-foreground">{t('channels.loading')}</p>;
  if (briefs.error) {
    return (
      <Callout tone="danger" role="alert">
        {t(
          briefs.error instanceof ApiError && briefs.error.status !== 404
            ? channelErrorKey(briefs.error.code)
            : 'app.error.generic',
        )}
      </Callout>
    );
  }
  return (
    <>
      {offboarded ? null : (
        <Callout tone="info">
          {tf('channels.note.viewer', { worker: worker.name })}{' '}
          {CHAT_ACCOUNTS_ROUTE ? (
            <a href={CHAT_ACCOUNTS_ROUTE} className="font-medium underline">
              {t('channels.note.viewer.link')}
            </a>
          ) : (
            t('channels.note.viewer.link')
          )}{' '}
          {t('channels.note.viewer.end')}
        </Callout>
      )}
      <div className="grid items-start gap-5 lg:grid-cols-2">
        {KINDS.map((kind) => (
          <BriefCard
            key={kind}
            kind={kind}
            brief={briefs.data[kind]}
            workerName={worker.name}
            offboarded={offboarded}
          />
        ))}
      </div>
    </>
  );
}

/** Name, username and status only: no buttons, groups, connected time or token line. */
export function BriefCard({
  kind,
  brief,
  workerName,
  offboarded,
}: {
  kind: ChannelKind;
  brief: ChannelBrief | null;
  workerName: string;
  offboarded: boolean;
}) {
  const state = brief ? botState({ ...brief, privacyWarning: false }) : null;
  return (
    <section className={cardClass} aria-labelledby={`${kind}-title`}>
      <div className="flex items-center gap-3">
        <ChannelMark kind={kind} />
        <h2 id={`${kind}-title`} className="mr-auto font-semibold">
          {t(`channels.${kind}`)}
        </h2>
        {state && !offboarded ? (
          <StatusBadge tone={state.tone}>{t(state.label)}</StatusBadge>
        ) : (
          <StatusBadge tone="muted" dot={false}>
            {t(brief && offboarded ? 'channels.state.offOnly' : 'channels.state.none')}
          </StatusBadge>
        )}
      </div>
      {brief ? (
        <div className="rounded-lg bg-canvas px-4 py-3.5 shadow-[inset_0_0_0_1px_var(--border)]">
          <b className="font-semibold">{brief.botName}</b>
          <div className="truncate text-sm text-primary-ink">
            {botHandle(kind, brief.botUsername)}
          </div>
        </div>
      ) : (
        <EmptyCard kind={kind} variant={offboarded ? 'off' : 'viewer'} workerName={workerName} />
      )}
    </section>
  );
}
