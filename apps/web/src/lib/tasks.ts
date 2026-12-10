import { stopReasonText } from '@dw/core/review';
import { infiniteQueryOptions } from '@tanstack/react-query';
import type { MessageKey } from '../i18n/vi.ts';
import { api } from './api.ts';
import { microVndToVnd } from './money.ts';
import { runStatusKey, type SkillRunStatus } from './review-scripts.ts';

/**
 * Tab "Việc đã làm" of the worker profile (change add-skill-scripts-ui D6, spec task-log).
 * Shapes mirror apps/api/src/routes/task-log.ts. No message content ever reaches the web.
 */

export type TaskSource = 'web' | 'telegram' | 'zalo' | 'schedule';
export type TaskStatus =
  | 'queued'
  | 'running'
  | 'waiting_approval'
  | 'succeeded'
  | 'failed'
  | 'stopped'
  | 'cancelled';

export interface TaskRunFile {
  readonly id: string;
  readonly direction: 'in' | 'out';
  readonly filename: string;
  readonly size: number;
  readonly purged: boolean;
}

export interface TaskScriptRun {
  readonly id: string;
  readonly script: string;
  readonly skillName: string;
  readonly status: SkillRunStatus;
  readonly errorCode: string | null;
  readonly durationMs: number | null;
  readonly chargeMicroVnd: string;
  readonly files: readonly TaskRunFile[];
}

export interface TaskLogItem {
  readonly id: string;
  readonly source: TaskSource;
  readonly status: TaskStatus;
  readonly stopReason: string | null;
  readonly createdAt: string;
  readonly startedAt: string | null;
  readonly finishedAt: string | null;
  readonly steps: number;
  readonly chargeVnd: number;
  readonly requestedBy: { readonly id: string; readonly name: string | null } | null;
  readonly skill: { readonly id: string; readonly name: string | null } | null;
  readonly scriptRuns: readonly TaskScriptRun[];
}

export interface TaskLogPage {
  readonly tasks: readonly TaskLogItem[];
  readonly nextCursor: string | null;
}

export function taskLogPath(workerId: string, cursor: string | null): string {
  const base = `/api/workers/${encodeURIComponent(workerId)}/tasks`;
  return cursor ? `${base}?cursor=${encodeURIComponent(cursor)}` : base;
}

/** Pages of 20, newest first; "Xem thêm" asks for the next one (no infinite scroll). */
export const taskLogQuery = (workerId: string) =>
  infiniteQueryOptions({
    queryKey: ['worker-tasks', workerId],
    queryFn: ({ pageParam }) => api<TaskLogPage>(taskLogPath(workerId, pageParam)),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });

/* ---------- labels ---------- */

export const SOURCE_KEYS: Readonly<Record<TaskSource, MessageKey>> = {
  web: 'tasks.source.web',
  telegram: 'tasks.source.telegram',
  zalo: 'tasks.source.zalo',
  schedule: 'tasks.source.schedule',
};

export const STATUS_KEYS: Readonly<Record<TaskStatus, MessageKey>> = {
  queued: 'tasks.status.queued',
  running: 'tasks.status.running',
  waiting_approval: 'tasks.status.waiting_approval',
  succeeded: 'tasks.status.succeeded',
  failed: 'tasks.status.failed',
  stopped: 'tasks.status.stopped',
  cancelled: 'tasks.status.cancelled',
};

/** Badge tone of a Task status (`StatusBadge`). */
export function statusTone(status: TaskStatus): 'success' | 'warning' | 'danger' | 'muted' {
  if (status === 'succeeded') return 'success';
  if (status === 'failed') return 'danger';
  if (status === 'stopped' || status === 'waiting_approval') return 'warning';
  return 'muted';
}

/** Stop / error reason, the same words as the alert card (0.2 #305). */
export function stopReasonOf(task: Pick<TaskLogItem, 'stopReason'>): string | null {
  return task.stopReason ? stopReasonText(task.stopReason) : null;
}

/** A run's status in the task log: the review screen's translator, without "(xem log)". */
export function runStatusOf(run: Pick<TaskScriptRun, 'status' | 'errorCode'>): MessageKey {
  return runStatusKey(run.status, run.errorCode, { hasLog: false });
}

export const runChargeVnd = (run: Pick<TaskScriptRun, 'chargeMicroVnd'>): number =>
  microVndToVnd(run.chargeMicroVnd);

/* ---------- time ---------- */

const ZONE = 'Asia/Ho_Chi_Minh';
const dayKey = new Intl.DateTimeFormat('en-CA', { timeZone: ZONE });
/** Day, month and year as numbers in Vietnam time ("vi-VN" alone writes "08-12"). */
const dateParts = new Intl.DateTimeFormat('en-GB', {
  timeZone: ZONE,
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
});
function partsOf(date: Date): { day: string; month: string; year: string } {
  const pick = (type: string) =>
    dateParts.formatToParts(date).find((part) => part.type === type)?.value ?? '';
  return { day: pick('day'), month: pick('month'), year: pick('year') };
}
const hourMinute = new Intl.DateTimeFormat('vi-VN', {
  timeZone: ZONE,
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});
const clock = new Intl.DateTimeFormat('vi-VN', {
  timeZone: ZONE,
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

/** The day of a Task in Vietnam time: today → null (the page says "Hôm nay"), "08/12", "01/09/2025". */
export function taskDay(iso: string, now: Date = new Date()): string | null {
  const date = new Date(iso);
  if (dayKey.format(date) === dayKey.format(now)) return null;
  const { day, month, year } = partsOf(date);
  return year === partsOf(now).year ? `${day}/${month}` : `${day}/${month}/${year}`;
}

export const taskTime = (iso: string): string => hourMinute.format(new Date(iso));
export const taskClock = (iso: string): string => clock.format(new Date(iso));

/** Running time from start to end, or null when the Task never ran / has not ended. */
export function taskDurationMs(task: Pick<TaskLogItem, 'startedAt' | 'finishedAt'>): number | null {
  if (!task.startedAt || !task.finishedAt) return null;
  return Math.max(0, Date.parse(task.finishedAt) - Date.parse(task.startedAt));
}

/** 34_000 → {s: 34}; 124_000 → {m: 2, s: 4}; 3_780_000 → {h: 1, m: 3}. */
export function durationParts(ms: number): { h: number; m: number; s: number } {
  const total = Math.floor(ms / 1000);
  return { h: Math.floor(total / 3600), m: Math.floor((total % 3600) / 60), s: total % 60 };
}
