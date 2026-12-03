import type { ScheduleRule } from './rule.ts';

/** Vietnam is UTC+7 all year, no daylight saving (design D1). */
const VN_OFFSET_MS = 7 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
/** Every rule matches at least once in 62 days (a month with day 1–28 or the last day). */
const SEARCH_DAYS = 62;

/** Monday = 0 … Sunday = 6 for a UTC-midnight date that stands for a Vietnam calendar day. */
function weekdayIndex(day: Date): number {
  return (day.getUTCDay() + 6) % 7;
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
}

function dayMatches(rule: ScheduleRule, day: Date): boolean {
  switch (rule.repeat) {
    case 'daily':
      return true;
    case 'weekly':
      return ((rule.weekdays ?? 0) & (1 << weekdayIndex(day))) !== 0;
    case 'monthly': {
      const date = day.getUTCDate();
      if (rule.monthDay === 0) {
        return date === daysInMonth(day.getUTCFullYear(), day.getUTCMonth());
      }
      return date === rule.monthDay;
    }
  }
}

/**
 * The first due time of `rule` strictly after `after`, as an instant (UTC).
 * Pure: does not read the process time zone.
 */
export function nextRunAt(rule: ScheduleRule, after: Date): Date {
  const local = new Date(after.getTime() + VN_OFFSET_MS);
  const startDay = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate());
  for (let i = 0; i <= SEARCH_DAYS; i++) {
    const day = new Date(startDay + i * DAY_MS);
    if (!dayMatches(rule, day)) continue;
    const due = new Date(day.getTime() + rule.minuteOfDay * 60_000 - VN_OFFSET_MS);
    if (due.getTime() > after.getTime()) return due;
  }
  throw new Error('schedule rule never matches');
}

/** The next due time after `due` that is not in the past (no catch-up runs, 0.2 #199). */
export function nextRunNotBefore(rule: ScheduleRule, due: Date, now: Date): Date {
  const next = nextRunAt(rule, due);
  return next.getTime() > now.getTime() ? next : nextRunAt(rule, now);
}

/** Vietnam wall-clock parts of an instant, for display. */
export function vnParts(at: Date): {
  year: number;
  month: number;
  day: number;
  weekday: number;
  minuteOfDay: number;
} {
  const local = new Date(at.getTime() + VN_OFFSET_MS);
  return {
    year: local.getUTCFullYear(),
    month: local.getUTCMonth() + 1,
    day: local.getUTCDate(),
    weekday: weekdayIndex(local),
    minuteOfDay: local.getUTCHours() * 60 + local.getUTCMinutes(),
  };
}

/** Start of the Vietnam calendar day holding `at`, as an ISO date (YYYY-MM-DD). */
export function vnDate(at: Date): string {
  const { year, month, day } = vnParts(at);
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}
