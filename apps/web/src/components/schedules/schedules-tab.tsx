import { useQuery } from '@tanstack/react-query';
import { CalendarDays, Plus, Send, UserRound } from 'lucide-react';
import { useState } from 'react';
import type { SignedInMe } from '@/components/app/app-shell';
import { StatusBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Callout } from '@/components/ui/callout';
import { t, tf } from '@/i18n/t';
import type { MessageKey } from '@/i18n/vi';
import { apiErrorMessage } from '@/lib/form-errors';
import {
  type RunView,
  runBadge,
  runWhen,
  type ScheduleView,
  scheduleRunsQuery,
  scheduleWhen,
  useScheduleMutation,
  workerSchedulesQuery,
} from '@/lib/schedules';
import type { WorkerDetail } from '@/lib/workers';
import { ScheduleDialog } from './schedule-dialog.tsx';

const panel =
  'rounded-[calc(var(--radius)+4px)] border bg-background p-5 shadow-[var(--shadow-sm)]';

type Open = { kind: 'add' } | { kind: 'edit'; schedule: ScheduleView } | null;

/** Tab "Lịch" of the worker profile (task 6.2, spec worker-schedules). */
export function SchedulesTab({ worker, me }: { worker: WorkerDetail; me: SignedInMe }) {
  const { data, error, isPending } = useQuery(workerSchedulesQuery(worker.id));
  const runs = useQuery(scheduleRunsQuery(worker.id));
  const toggle = useScheduleMutation(worker.id);
  const [open, setOpen] = useState<Open>(null);

  if (isPending) return <p className="text-sm text-muted-foreground">{t('app.loading')}</p>;
  if (error) {
    return (
      <Callout tone="danger" role="alert">
        {apiErrorMessage(error)}
      </Callout>
    );
  }

  const offboarded = worker.status === 'offboarded';
  const editable = data.canManage && !offboarded;
  const full = data.schedules.length >= data.limit;
  const manager = worker.manager
    ? tf('schedules.manager', { name: worker.manager.name })
    : t('schedules.how.fail.nobody');

  return (
    <div className="grid items-start gap-5 min-[1025px]:grid-cols-[minmax(0,1.6fr)_minmax(17rem,1fr)]">
      {data.schedules.length === 0 ? (
        <section aria-labelledby="schedules-empty" className={`${panel} py-12 text-center`}>
          <StateCallout worker={worker} />
          <h2 id="schedules-empty" className="font-semibold">
            {t('schedules.empty.title')}
          </h2>
          <p className="mx-auto mt-2 mb-5 max-w-lg text-sm text-muted-foreground">
            {tf('schedules.empty.body', { worker: worker.name })}
          </p>
          {editable ? (
            <Button type="button" onClick={() => setOpen({ kind: 'add' })}>
              <Plus aria-hidden="true" />
              {t('schedules.empty.add')}
            </Button>
          ) : data.canManage ? null : (
            <p className="text-xs text-muted-foreground">
              {tf('schedules.empty.member', { worker: worker.name })}
            </p>
          )}
        </section>
      ) : (
        <section aria-labelledby="schedules-title" className={panel}>
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <h2 id="schedules-title" className="font-semibold">
              {t('schedules.title')}
            </h2>
            {!data.canManage ? (
              <span className="text-xs text-muted-foreground">{t('schedules.readOnly')}</span>
            ) : editable && !full ? (
              <Button
                type="button"
                variant="outline"
                className="h-9"
                onClick={() => setOpen({ kind: 'add' })}
              >
                <Plus aria-hidden="true" />
                {t('schedules.add')}
              </Button>
            ) : null}
          </div>
          <StateCallout worker={worker} />
          {editable && full ? (
            <p className="mb-4 text-xs text-muted-foreground">
              {tf('schedules.limit', { limit: data.limit })}
            </p>
          ) : null}
          {toggle.error ? (
            <Callout tone="danger" role="alert" className="mb-4">
              {apiErrorMessage(toggle.error)}
            </Callout>
          ) : null}
          <ol className="sched-list" aria-label={t('schedules.title')}>
            {data.schedules.map((schedule) => (
              <ScheduleRow
                key={schedule.id}
                schedule={schedule}
                worker={worker}
                manager={manager}
                editable={editable}
                readOnly={!data.canManage}
                toggling={toggle.isPending}
                onToggle={(enabled, settled) =>
                  toggle.mutate(
                    { kind: 'toggle', scheduleId: schedule.id, enabled },
                    { onSettled: settled },
                  )
                }
                onEdit={() => setOpen({ kind: 'edit', schedule })}
              />
            ))}
          </ol>
          <p className="mt-3.5 text-xs text-muted-foreground">
            {tf('schedules.note', { worker: worker.name })}
          </p>
        </section>
      )}

      <aside className="grid gap-5">
        <RecentRuns worker={worker} runs={runs.data?.runs ?? null} error={runs.error} />
        <HowItRuns worker={worker} manager={manager} />
      </aside>

      {open ? (
        <ScheduleDialog
          open
          onOpenChange={(next) => (next ? null : setOpen(null))}
          worker={worker}
          me={me}
          destinations={data.destinations}
          schedule={open.kind === 'edit' ? open.schedule : null}
        />
      ) : null}
    </div>
  );
}

const STATE_CALLOUTS: Partial<
  Record<
    WorkerDetail['status'],
    { tone: 'info' | 'warning' | 'danger'; title: MessageKey; body: MessageKey }
  >
> = {
  draft: {
    tone: 'info',
    title: 'schedules.state.draft.title',
    body: 'schedules.state.draft.body',
  },
  probation: {
    tone: 'warning',
    title: 'schedules.state.probation.title',
    body: 'schedules.state.probation.body',
  },
  suspended: {
    tone: 'warning',
    title: 'schedules.state.suspended.title',
    body: 'schedules.state.suspended.body',
  },
  offboarded: {
    tone: 'danger',
    title: 'schedules.state.offboarded.title',
    body: 'schedules.state.offboarded.body',
  },
};

function StateCallout({ worker }: { worker: WorkerDetail }) {
  const callout = STATE_CALLOUTS[worker.status];
  if (!callout) return null;
  return (
    <Callout tone={callout.tone} className="mb-4 text-left">
      <b>{tf(callout.title, { worker: worker.name })}</b>{' '}
      {tf(callout.body, { worker: worker.name })}
    </Callout>
  );
}

function destinationText(schedule: ScheduleView): string {
  if (schedule.destination === 'group') {
    return tf('schedules.dest.group', { title: schedule.chatGroup?.title ?? '' });
  }
  return tf(`schedules.dest.${schedule.destination}`, { name: ownerName(schedule) });
}

/** The owner's name; empty when the member record is gone. */
function ownerName(schedule: ScheduleView): string {
  return schedule.owner.name || t('schedules.owner.unknown');
}

function reasonText(run: RunView): string | null {
  return run.reason ? t(`schedules.reason.${run.reason}`) : null;
}

function LastRun({ run }: { run: RunView }) {
  const when = runWhen(run.dueAt);
  const badge = runBadge(run.result);
  const reason = reasonText(run);
  const result = t(badge.label).toLocaleLowerCase('vi');
  return (
    <div className="sched-last">
      <StatusBadge tone={badge.tone} dot={badge.tone !== 'muted'}>
        {tf('schedules.last', {
          when: tf('schedules.when', {
            date: when.today ? t('schedules.today') : when.date,
            time: when.time,
          }),
          result: run.result === 'skipped' && reason ? `${result} – ${reason}` : result,
        })}
      </StatusBadge>
    </div>
  );
}

function ScheduleRow({
  schedule,
  worker,
  manager,
  editable,
  readOnly,
  toggling,
  onToggle,
  onEdit,
}: {
  schedule: ScheduleView;
  worker: WorkerDetail;
  manager: string;
  editable: boolean;
  readOnly: boolean;
  toggling: boolean;
  /** `settled` runs once the list shows the server's answer (or the error). */
  onToggle: (enabled: boolean, settled: () => void) => void;
  onEdit: () => void;
}) {
  // Bật / tắt shows at once; on an error the list keeps the old state and the alert says why.
  const [flipped, setFlipped] = useState<boolean | null>(null);
  const enabled = flipped ?? schedule.enabled;
  const when = scheduleWhen(schedule);
  const running = worker.status === 'probation' || worker.status === 'active';
  const last = schedule.lastRun;
  const failed = last && (last.result === 'failed' || last.result === 'stopped');
  const failReason = last ? reasonText(last) : null;

  return (
    <li className="sched" data-off={!enabled || worker.status === 'offboarded'}>
      <div className="sched-when">
        <b>{when.time}</b>
        <span>{when.repeat}</span>
      </div>
      <div className="sched-body min-w-0">
        <p className="sched-what">{schedule.instruction}</p>
        <div className="sched-meta">
          <span>
            <Send aria-hidden="true" />
            {destinationText(schedule)}
          </span>
          {running && enabled && schedule.enabled && schedule.nextRunText ? (
            <span>
              <CalendarDays aria-hidden="true" />
              {tf('schedules.next', { time: schedule.nextRunText })}
            </span>
          ) : null}
          <span>
            <UserRound aria-hidden="true" />
            {tf('schedules.owner', { name: ownerName(schedule) })}
          </span>
        </div>
        {last ? <LastRun run={last} /> : null}
        {failed && schedule.enabled ? (
          <p className="sched-err">
            {failReason
              ? tf('schedules.lastError.reason', { reason: failReason, manager })
              : tf('schedules.lastError', { manager })}
          </p>
        ) : null}
        {!schedule.enabled && schedule.disabledReason ? (
          <p className="sched-err">{t(`schedules.disabled.${schedule.disabledReason}`)}</p>
        ) : null}
      </div>
      <div className="sched-side">
        {editable ? (
          <>
            <input
              type="checkbox"
              role="switch"
              className="sched-switch"
              aria-label={tf('schedules.switch', { label: schedule.label })}
              checked={enabled}
              aria-checked={enabled}
              disabled={toggling}
              onChange={(event) => {
                setFlipped(event.target.checked);
                onToggle(event.target.checked, () => setFlipped(null));
              }}
            />
            <Button
              type="button"
              variant="ghost"
              aria-label={tf('schedules.edit.label', { sentence: schedule.sentence })}
              onClick={onEdit}
            >
              {t('schedules.edit')}
            </Button>
          </>
        ) : worker.status === 'offboarded' && !readOnly ? (
          <StatusBadge tone="muted" dot={false}>
            {t('schedules.stopped')}
          </StatusBadge>
        ) : (
          <StatusBadge tone={schedule.enabled ? 'success' : 'muted'} dot={false}>
            {t(schedule.enabled ? 'schedules.on' : 'schedules.off')}
          </StatusBadge>
        )}
      </div>
    </li>
  );
}

function RecentRuns({
  worker,
  runs,
  error,
}: {
  worker: WorkerDetail;
  runs: readonly RunView[] | null;
  error: Error | null;
}) {
  return (
    <section className={panel} aria-labelledby="schedules-runs">
      <h2 id="schedules-runs" className="mb-3 font-semibold">
        {t('schedules.runs.title')}
      </h2>
      {error ? (
        <Callout tone="danger" role="alert">
          {apiErrorMessage(error)}
        </Callout>
      ) : runs === null ? (
        <p className="text-sm text-muted-foreground">{t('app.loading')}</p>
      ) : runs.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          {worker.status === 'draft'
            ? tf('schedules.runs.draft', { worker: worker.name })
            : t('schedules.runs.empty')}
        </p>
      ) : (
        <ol className="sched-runs" aria-label={t('schedules.runs.title')}>
          {runs.map((run) => {
            const when = runWhen(run.dueAt);
            const badge = runBadge(run.result);
            const reason = run.result === 'skipped' ? reasonText(run) : null;
            return (
              <li key={run.id}>
                <time dateTime={run.dueAt}>
                  {when.today ? t('schedules.today') : when.date}
                  <br />
                  {when.time}
                </time>
                <span className="min-w-0">
                  {[run.label, run.scheduleDeleted ? t('schedules.runs.deleted') : null, reason]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
                <StatusBadge tone={badge.tone} dot={false}>
                  {t(badge.label)}
                </StatusBadge>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}

const HOW_STEPS: ReadonlyArray<readonly [MessageKey, MessageKey, boolean]> = [
  ['schedules.how.take', 'schedules.how.take.body', false],
  ['schedules.how.send', 'schedules.how.send.body', false],
  ['schedules.how.fail', 'schedules.how.fail.body', false],
  ['schedules.how.skip', 'schedules.how.skip.body', true],
];

function HowItRuns({ worker, manager }: { worker: WorkerDetail; manager: string }) {
  return (
    <section className={panel} aria-labelledby="schedules-how">
      <h2 id="schedules-how" className="mb-3 font-semibold">
        {t('schedules.how.title')}
      </h2>
      <ol className="sched-steps">
        {HOW_STEPS.map(([title, body, muted]) => (
          <li key={title} data-muted={muted}>
            <b className="block font-semibold">{tf(title, { worker: worker.name })}</b>
            <small className="text-xs text-muted-foreground">
              {tf(body, { worker: worker.name, manager })}
            </small>
          </li>
        ))}
      </ol>
    </section>
  );
}
