import type { MorningReportDays } from './schema/payroll.ts';

/**
 * When a morning report is due and which days it covers (change add-payroll-and-morning-report
 * D5, 0.2 #269). Pure: (now in UTC, the recipient's schedule) → the report or null.
 *
 * The report of day D covers the days from the previous scheduled send day P through D − 1,
 * Vietnam time: P's own report stopped at P − 1. So with Mon – Fri the Monday report covers
 * Fri, Sat and Sun; with Mon – Sat it covers Sat and Sun; daily it covers yesterday. It is
 * computed from the schedule, not from past sends: a day the runner missed is lost (#199).
 */

const VN_OFFSET_MS = 7 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** The Vietnam calendar day of an instant, `YYYY-MM-DD`. */
export function vietnamDay(at: Date): string {
  return new Date(at.getTime() + VN_OFFSET_MS).toISOString().slice(0, 10);
}

/** A tick more than this late after the send time sends nothing that day (spec "Gửi đúng một lần"). */
export const REPORT_LATE_MINUTES = 60;

export interface ReportPeriod {
  /** The Vietnam day the report is for, `YYYY-MM-DD`. */
  readonly reportDate: string;
  /** First and last Vietnam days covered, `YYYY-MM-DD`. */
  readonly firstDay: string;
  readonly lastDay: string;
  /** The covered range as instants: [start, end). */
  readonly start: Date;
  readonly end: Date;
}

/** 0 = Sunday … 6 = Saturday. */
const sends = (days: MorningReportDays, weekday: number): boolean =>
  days === 'daily' || (weekday >= 1 && weekday <= (days === 'mon_sat' ? 6 : 5));

/** Vietnam midnight of the day `dayIndex` (days since 1970-01-01 in Vietnam time). */
const midnight = (dayIndex: number) => new Date(dayIndex * DAY_MS - VN_OFFSET_MS);
const dayKey = (dayIndex: number) => new Date(dayIndex * DAY_MS).toISOString().slice(0, 10);
const weekdayOf = (dayIndex: number) => new Date(dayIndex * DAY_MS).getUTCDay();

/** The period of the report sent on Vietnam day `dayIndex` (assumed a send day). */
function periodOf(days: MorningReportDays, dayIndex: number): ReportPeriod {
  let previous = dayIndex - 1;
  while (!sends(days, weekdayOf(previous))) previous -= 1;
  return {
    reportDate: dayKey(dayIndex),
    firstDay: dayKey(previous),
    lastDay: dayKey(dayIndex - 1),
    start: midnight(previous),
    end: midnight(dayIndex),
  };
}

/**
 * The report due at `now` for this schedule: today is a send day and the send time is in
 * (now − 60 min, now]. Null otherwise (not a send day, too early, or more than 60 min late).
 */
export function dueReport(
  now: Date,
  schedule: { readonly sendMinute: number; readonly days: MorningReportDays },
): ReportPeriod | null {
  const local = now.getTime() + VN_OFFSET_MS;
  const dayIndex = Math.floor(local / DAY_MS);
  const minute = Math.floor((local - dayIndex * DAY_MS) / 60_000);
  if (!sends(schedule.days, weekdayOf(dayIndex))) return null;
  const late = minute - schedule.sendMinute;
  if (late < 0 || late >= REPORT_LATE_MINUTES) return null;
  return periodOf(schedule.days, dayIndex);
}

/**
 * The period a test send shows (D9): the report of today if today is a send day, else of
 * the next send day — the days the next real report would cover so far.
 */
export function currentPeriod(now: Date, days: MorningReportDays): ReportPeriod {
  let dayIndex = Math.floor((now.getTime() + VN_OFFSET_MS) / DAY_MS);
  while (!sends(days, weekdayOf(dayIndex))) dayIndex += 1;
  return periodOf(days, dayIndex);
}
