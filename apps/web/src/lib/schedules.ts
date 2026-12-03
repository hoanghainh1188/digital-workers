import {
  dueText,
  formatMinuteOfDay,
  nextRunAt,
  repeatText,
  SCHEDULE_LIMITS,
  type ScheduleDestination,
  type ScheduleRepeat,
  type ScheduleRule,
  scheduleInstructionSchema,
  scheduleRuleSchema,
  scheduleSentence,
  vnDate,
  vnParts,
} from '@dw/core/schedules';
import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query';
import type { MessageKey } from '@/i18n/vi';
import { api } from './api.ts';

/**
 * Worker schedules data layer (change add-schedules, task 6.1). Shapes mirror
 * apps/api/src/schedules/service.ts; sentences come from @dw/core so web, email and
 * Telegram say the same thing.
 */

export { SCHEDULE_LIMITS, scheduleSentence };

export type RunResult =
  | 'queued'
  | 'running'
  | 'succeeded'
  | 'waiting_approval'
  | 'failed'
  | 'stopped'
  | 'cancelled'
  | 'skipped';

export type RunReason =
  | 'late'
  | 'worker_paused'
  | 'previous_running'
  | 'credit_exhausted'
  | 'budget_exhausted'
  | 'owner_no_access'
  | 'destination_unavailable';

export interface RunView {
  readonly id: string;
  readonly scheduleId: string;
  readonly dueAt: string;
  readonly label: string;
  readonly scheduleDeleted: boolean;
  readonly result: RunResult;
  readonly reason: RunReason | null;
  readonly taskId: string | null;
}

export interface ScheduleView {
  readonly id: string;
  readonly repeat: ScheduleRepeat;
  readonly weekdays: number | null;
  readonly monthDay: number | null;
  readonly minuteOfDay: number;
  readonly sentence: string;
  readonly label: string;
  readonly instruction: string;
  readonly destination: ScheduleDestination;
  readonly chatGroup: { readonly id: string; readonly title: string } | null;
  readonly owner: { readonly id: string; readonly name: string };
  readonly enabled: boolean;
  readonly disabledReason: 'failures' | 'owner_no_access' | null;
  readonly nextRunAt: string | null;
  readonly nextRunText: string | null;
  readonly lastRun: RunView | null;
}

export interface DestinationOption {
  readonly kind: ScheduleDestination;
  readonly groupId: string | null;
  readonly title: string | null;
}

export interface WorkerSchedules {
  readonly schedules: readonly ScheduleView[];
  readonly destinations: readonly DestinationOption[];
  readonly canManage: boolean;
  readonly limit: number;
  readonly workerStatus: string;
}

/** What POST / PATCH take as the content of a schedule. */
export interface ScheduleBody {
  readonly repeat: ScheduleRepeat;
  readonly weekdays: number | null;
  readonly monthDay: number | null;
  readonly minuteOfDay: number;
  readonly instruction: string;
  readonly destination: ScheduleDestination;
  readonly chatGroupId: string | null;
}

/** "Lần chạy gần đây" shows the newest 10 (spec "Bật, tắt và lần chạy gần đây"). */
export const RECENT_RUNS = 10;

const workerPath = (workerId: string) => `/api/workers/${encodeURIComponent(workerId)}`;

export const workerSchedulesQuery = (workerId: string) =>
  queryOptions({
    queryKey: ['schedules', workerId],
    queryFn: () => api<WorkerSchedules>(`${workerPath(workerId)}/schedules`),
  });

export const scheduleRunsQuery = (workerId: string) =>
  queryOptions({
    queryKey: ['schedule-runs', workerId],
    queryFn: () =>
      api<{ runs: RunView[] }>(`${workerPath(workerId)}/schedule-runs?limit=${RECENT_RUNS}`),
  });

export type ScheduleMutation =
  | { readonly kind: 'create'; readonly body: ScheduleBody }
  | { readonly kind: 'update'; readonly scheduleId: string; readonly body: ScheduleBody }
  | { readonly kind: 'toggle'; readonly scheduleId: string; readonly enabled: boolean }
  | { readonly kind: 'remove'; readonly scheduleId: string };

/** Thêm, Sửa, bật / tắt và Xoá lịch; refreshes the list and the recent runs. */
export function useScheduleMutation(workerId: string) {
  const queryClient = useQueryClient();
  const base = `${workerPath(workerId)}/schedules`;
  return useMutation({
    mutationFn: (input: ScheduleMutation) => {
      if (input.kind === 'create') return api(base, { method: 'POST', body: input.body });
      const path = `${base}/${encodeURIComponent(input.scheduleId)}`;
      if (input.kind === 'remove') return api(path, { method: 'DELETE' });
      return api(path, {
        method: 'PATCH',
        body: input.kind === 'toggle' ? { enabled: input.enabled } : input.body,
      });
    },
    onSettled: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: ['schedules', workerId] }),
        queryClient.invalidateQueries({ queryKey: ['schedule-runs', workerId] }),
      ]),
  });
}

/* ---------- pure helpers (unit-tested) ---------- */

/** Monday-first bits, as the API stores them (bit 0 = Thứ 2 … bit 6 = Chủ nhật). */
export const WEEKDAY_COUNT = 7;
export const MON_FRI = 0b0011111;

export function hasWeekday(mask: number, index: number): boolean {
  return (mask & (1 << index)) !== 0;
}

export function toggleWeekday(mask: number, index: number): number {
  return mask ^ (1 << index);
}

/** Every 15 minutes of a day: 00:00 … 23:45 (0.2 #195). */
export const TIME_OPTIONS: readonly { readonly value: number; readonly label: string }[] =
  Array.from({ length: (24 * 60) / SCHEDULE_LIMITS.stepMinutes }, (_, i) => {
    const value = i * SCHEDULE_LIMITS.stepMinutes;
    return { value, label: formatMinuteOfDay(value) };
  });

/** Day of month choices: 1–28 and 0 = "Ngày cuối tháng". */
export const MONTH_DAYS: readonly number[] = [...Array.from({ length: 28 }, (_, i) => i + 1), 0];

/** One select value per destination: `web`, `telegram_dm` or `group:<id>`. */
export function destinationKey(option: {
  readonly kind: ScheduleDestination;
  readonly groupId: string | null;
}): string {
  return option.kind === 'group' ? `group:${option.groupId ?? ''}` : option.kind;
}

export interface ScheduleDraft {
  readonly repeat: ScheduleRepeat;
  readonly weekdays: number;
  readonly monthDay: number;
  readonly minuteOfDay: number;
  readonly instruction: string;
  readonly destination: string;
}

export const DEFAULT_MINUTE = 8 * 60;

export function draftFrom(schedule: ScheduleView | null): ScheduleDraft {
  return {
    repeat: schedule?.repeat ?? 'weekly',
    weekdays: schedule?.weekdays ?? MON_FRI,
    monthDay: schedule?.monthDay ?? 1,
    minuteOfDay: schedule?.minuteOfDay ?? DEFAULT_MINUTE,
    instruction: schedule?.instruction ?? '',
    destination: schedule
      ? destinationKey({ kind: schedule.destination, groupId: schedule.chatGroup?.id ?? null })
      : 'web',
  };
}

/** The rule a draft describes, or null when it is not a valid rule yet. */
export function draftRule(draft: ScheduleDraft): ScheduleRule | null {
  const parsed = scheduleRuleSchema.safeParse({
    repeat: draft.repeat,
    weekdays: draft.repeat === 'weekly' ? draft.weekdays : null,
    monthDay: draft.repeat === 'monthly' ? draft.monthDay : null,
    minuteOfDay: draft.minuteOfDay,
  });
  return parsed.success ? parsed.data : null;
}

export type BuiltSchedule =
  | { readonly ok: true; readonly body: ScheduleBody; readonly rule: ScheduleRule }
  | {
      readonly ok: false;
      readonly field: 'weekdays' | 'instruction' | 'destination';
      readonly message: MessageKey;
    };

export function buildSchedule(
  draft: ScheduleDraft,
  destinations: readonly DestinationOption[],
): BuiltSchedule {
  const rule = draftRule(draft);
  if (!rule) return { ok: false, field: 'weekdays', message: 'schedules.dialog.weekdaysRequired' };
  const instruction = scheduleInstructionSchema.safeParse(draft.instruction);
  if (!instruction.success) {
    return {
      ok: false,
      field: 'instruction',
      message: draft.instruction.trim()
        ? 'schedules.dialog.instructionTooLong'
        : 'schedules.dialog.instructionRequired',
    };
  }
  const option = destinations.find((candidate) => destinationKey(candidate) === draft.destination);
  if (!option) {
    return { ok: false, field: 'destination', message: 'schedules.dialog.destinationRequired' };
  }
  return {
    ok: true,
    rule,
    body: {
      ...rule,
      instruction: instruction.data,
      destination: option.kind,
      chatGroupId: option.kind === 'group' ? option.groupId : null,
    },
  };
}

/** "Thứ 6, 04/12 lúc 08:00": the first run if the schedule were saved at `now`. */
export function firstRunText(rule: ScheduleRule, now: Date = new Date()): string {
  return dueText(nextRunAt(rule, now));
}

export type BadgeTone = 'success' | 'warning' | 'muted' | 'danger';

/** Badge of a run in "Lần chạy gần đây": Xong / Chờ duyệt / Lỗi / Bỏ qua … */
export function runBadge(result: RunResult): {
  readonly tone: BadgeTone;
  readonly label: MessageKey;
} {
  switch (result) {
    case 'succeeded':
      return { tone: 'success', label: 'schedules.run.succeeded' };
    case 'waiting_approval':
      return { tone: 'warning', label: 'schedules.run.waiting_approval' };
    case 'failed':
    case 'stopped':
      return { tone: 'danger', label: 'schedules.run.failed' };
    case 'skipped':
      return { tone: 'muted', label: 'schedules.run.skipped' };
    case 'cancelled':
      return { tone: 'muted', label: 'schedules.run.cancelled' };
    case 'queued':
    case 'running':
      return { tone: 'muted', label: 'schedules.run.running' };
  }
}

/** "Hôm nay" or "02/12" plus "08:00" for a due time, in Vietnam time. */
export function runWhen(
  dueAt: string,
  now: Date = new Date(),
): { readonly today: boolean; readonly date: string; readonly time: string } {
  const at = new Date(dueAt);
  const parts = vnParts(at);
  return {
    today: vnDate(at) === vnDate(now),
    date: `${String(parts.day).padStart(2, '0')}/${String(parts.month).padStart(2, '0')}`,
    time: formatMinuteOfDay(parts.minuteOfDay),
  };
}

/** The time column of a schedule row ("08:00") and its repeat line ("Thứ 2 – Thứ 6"). */
export function scheduleWhen(schedule: ScheduleRule): {
  readonly time: string;
  readonly repeat: string;
} {
  return { time: formatMinuteOfDay(schedule.minuteOfDay), repeat: repeatText(schedule) };
}
