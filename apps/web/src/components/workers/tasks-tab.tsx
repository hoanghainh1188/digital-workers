import { useInfiniteQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import {
  ChevronRight,
  Clock,
  FileCode,
  Globe,
  type LucideIcon,
  MessageSquare,
  Send,
} from 'lucide-react';
import { useState } from 'react';
import { StatusBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Callout } from '@/components/ui/callout';
import { t, tf } from '@/i18n/t';
import { apiErrorMessage } from '@/lib/form-errors';
import { formatVnd } from '@/lib/money';
import { formatSize, runTone } from '@/lib/review-scripts';
import {
  durationParts,
  runChargeVnd,
  runStatusOf,
  SOURCE_KEYS,
  STATUS_KEYS,
  statusTone,
  stopReasonOf,
  type TaskLogItem,
  type TaskRunFile,
  type TaskScriptRun,
  type TaskSource,
  taskClock,
  taskDay,
  taskDurationMs,
  taskLogQuery,
  taskTime,
} from '@/lib/tasks';

/**
 * Tab "Việc đã làm" (docs/design/screens/worker-profile.html, change add-skill-scripts-ui D6,
 * spec task-log). One disclosure row per Task; opening it shows times, steps, the stop reason
 * and the Task's script runs. Never any message content.
 */

const SOURCE_ICONS: Readonly<Record<TaskSource, LucideIcon>> = {
  web: Globe,
  telegram: Send,
  zalo: MessageSquare,
  schedule: Clock,
};

const panel =
  'rounded-[calc(var(--radius)+4px)] border bg-background p-5 shadow-[var(--shadow-sm)]';

const RUN_TONES = { ok: 'success', warn: 'warning', bad: 'danger', run: 'muted' } as const;

export function durationText(ms: number): string {
  const { h, m, s } = durationParts(ms);
  if (h > 0) return tf('tasks.duration.hm', { h, m });
  if (m > 0) return tf('tasks.duration.ms', { m, s });
  return tf('tasks.duration.s', { s });
}

export function TasksTab({ workerId, workerName }: { workerId: string; workerName: string }) {
  const query = useInfiniteQuery(taskLogQuery(workerId));

  if (query.isPending) return <p className="text-muted-foreground">{t('app.loading')}</p>;
  if (query.error) {
    return (
      <Callout tone="danger" role="alert">
        {apiErrorMessage(query.error)}
      </Callout>
    );
  }
  const tasks = query.data.pages.flatMap((page) => page.tasks);
  if (tasks.length === 0) {
    return (
      <section className={`${panel} py-12 text-center`} aria-labelledby="tasks-empty-title">
        <h2 id="tasks-empty-title" className="font-semibold">
          {t('tasks.empty.title')}
        </h2>
        <p className="mx-auto mt-2 max-w-lg text-sm text-muted-foreground">
          {tf('tasks.empty.body', { worker: workerName })}
        </p>
      </section>
    );
  }
  return (
    <section className={panel} aria-labelledby="tasks-title">
      <div className="tasks-head">
        <h2 id="tasks-title" className="font-semibold">
          {t('tasks.title')}
        </h2>
        <span className="text-sm text-muted-foreground">{t('tasks.hint')}</span>
      </div>
      <ul className="tasks">
        {tasks.map((task) => (
          <TaskRow key={task.id} task={task} />
        ))}
      </ul>
      {query.hasNextPage ? (
        <div className="tasks-more">
          <Button
            type="button"
            variant="outline"
            disabled={query.isFetchingNextPage}
            onClick={() => void query.fetchNextPage()}
          >
            {query.isFetchingNextPage ? t('tasks.loadingMore') : t('tasks.more')}
          </Button>
        </div>
      ) : null}
    </section>
  );
}

function requesterText(task: TaskLogItem): string {
  if (task.source === 'schedule') return t('tasks.bySchedule');
  const name = task.requestedBy?.name;
  return name ? tf('tasks.by', { name }) : t('tasks.byUnknown');
}

function TaskRow({ task }: { task: TaskLogItem }) {
  const [open, setOpen] = useState(false);
  const SourceIcon = SOURCE_ICONS[task.source];
  const day = taskDay(task.createdAt);
  const duration = taskDurationMs(task);
  const reason = stopReasonOf(task);
  const bodyId = `task-${task.id}`;
  return (
    <li className="task">
      <button
        type="button"
        className="task-row"
        aria-expanded={open}
        aria-controls={bodyId}
        onClick={() => setOpen((value) => !value)}
      >
        <ChevronRight className="chev" aria-hidden="true" />
        <span className="task-when">
          <b>{taskTime(task.createdAt)}</b>
          <span>{day ?? t('tasks.today')}</span>
        </span>
        <span className="task-what">
          <span className="task-who">
            <span className="src">
              <SourceIcon aria-hidden="true" />
              {t(SOURCE_KEYS[task.source])}
            </span>
            <span>{requesterText(task)}</span>
          </span>
          <span className="task-meta">
            {task.skill?.name ? <span>{tf('tasks.skill', { name: task.skill.name })}</span> : null}
            {task.skill?.name ? null : <span>{tf('tasks.steps', { n: task.steps })}</span>}
            {duration === null ? null : <span>{durationText(duration)}</span>}
            <span>{formatVnd(task.chargeVnd)}</span>
            {task.scriptRuns.length > 0 ? (
              <span className="script-n">
                <FileCode aria-hidden="true" />
                {tf('tasks.scriptRuns', { n: task.scriptRuns.length })}
              </span>
            ) : null}
          </span>
        </span>
        <span className="task-state">
          <StatusBadge tone={statusTone(task.status)} dot={false}>
            {t(STATUS_KEYS[task.status])}
          </StatusBadge>
          {reason ? <small>{reason}</small> : null}
        </span>
      </button>
      <div className="task-body" id={bodyId} hidden={!open}>
        <p className="task-facts">
          <span>
            {t('tasks.fact.created')} <b>{taskClock(task.createdAt)}</b>
          </span>
          {task.startedAt ? (
            <span>
              {t('tasks.fact.started')} <b>{taskClock(task.startedAt)}</b>
            </span>
          ) : null}
          {task.finishedAt ? (
            <span>
              {t('tasks.fact.finished')} <b>{taskClock(task.finishedAt)}</b>
            </span>
          ) : null}
          <span>{tf('tasks.steps', { n: task.steps })}</span>
          {reason ? (
            <span>
              {t('tasks.fact.reason')} <b>{reason}</b>
            </span>
          ) : null}
        </p>
        {task.scriptRuns.length > 0 ? (
          <ol className="sruns" aria-label={t('tasks.runs.label')}>
            {task.scriptRuns.map((run) => (
              <RunItem key={run.id} run={run} />
            ))}
          </ol>
        ) : null}
      </div>
    </li>
  );
}

function RunItem({ run }: { run: TaskScriptRun }) {
  const inputs = run.files.filter((file) => file.direction === 'in');
  const outputs = run.files.filter((file) => file.direction === 'out');
  const facts = [
    run.skillName,
    run.durationMs === null ? null : durationText(run.durationMs),
    formatVnd(runChargeVnd(run)),
  ].filter(Boolean);
  return (
    <li className="srun">
      <div className="srun-head">
        <code>{run.script}</code>
        <span className="skill">{facts.join(' · ')}</span>
        <StatusBadge tone={RUN_TONES[runTone(run.status, run.errorCode)]} dot={false}>
          {t(runStatusOf(run))}
        </StatusBadge>
      </div>
      <ul className="srun-files">
        {inputs.map((file) => (
          <FileLine key={file.id} runId={run.id} file={file} />
        ))}
        {outputs.map((file) => (
          <FileLine key={file.id} runId={run.id} file={file} />
        ))}
        {outputs.length === 0 ? (
          <li>
            <span className="dir">{t('tasks.file.out')}</span>
            <span className="text-muted-foreground">{t('tasks.file.noOutput')}</span>
            <span />
          </li>
        ) : null}
      </ul>
    </li>
  );
}

/** Input files have no link (spec, 0.2 #305); a kept output file links to /files/<run>/<file>. */
function FileLine({ runId, file }: { runId: string; file: TaskRunFile }) {
  const linked = file.direction === 'out' && !file.purged;
  return (
    <li>
      <span className="dir">{t(file.direction === 'in' ? 'tasks.file.in' : 'tasks.file.out')}</span>
      {linked ? (
        <Link
          to="/files/$runId/$fileId"
          params={{ runId, fileId: file.id }}
          aria-label={tf('tasks.file.download', { name: file.filename })}
        >
          {file.filename}
        </Link>
      ) : (
        <span className="name">
          {file.filename}
          {file.purged ? <small> · {t('tasks.file.purged')}</small> : null}
        </span>
      )}
      <span className="size">{formatSize(file.size)}</span>
    </li>
  );
}
