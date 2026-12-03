import { vnParts } from './next-run.ts';
import { SCHEDULE_TEXT } from './notices.vi.ts';
import type { ScheduleRule } from './rule.ts';

export function formatMinuteOfDay(minuteOfDay: number): string {
  const h = Math.floor(minuteOfDay / 60);
  const m = minuteOfDay % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/** Runs of consecutive set bits, as [from, to] weekday indexes. */
function weekdayRuns(mask: number): Array<readonly [number, number]> {
  const runs: Array<readonly [number, number]> = [];
  let start = -1;
  for (let i = 0; i <= 7; i++) {
    const on = i < 7 && (mask & (1 << i)) !== 0;
    if (on && start < 0) start = i;
    if (!on && start >= 0) {
      runs.push([start, i - 1]);
      start = -1;
    }
  }
  return runs;
}

function weekdaysText(mask: number): string {
  const names: readonly string[] = SCHEDULE_TEXT.weekday;
  const days = names.filter((_, i) => (mask & (1 << i)) !== 0);
  const runs = weekdayRuns(mask);
  const only = runs.length === 1 ? runs[0] : undefined;
  if (only && only[1] - only[0] >= 2) {
    return SCHEDULE_TEXT.range(days[0] ?? '', days[days.length - 1] ?? '');
  }
  return SCHEDULE_TEXT.list(days);
}

/** "Hằng ngày", "Thứ 2 – Thứ 6", "Ngày 1 hằng tháng", "Ngày cuối tháng". */
export function repeatText(rule: ScheduleRule): string {
  switch (rule.repeat) {
    case 'daily':
      return SCHEDULE_TEXT.daily;
    case 'weekly':
      return weekdaysText(rule.weekdays ?? 0);
    case 'monthly':
      return rule.monthDay === 0
        ? SCHEDULE_TEXT.monthLast
        : SCHEDULE_TEXT.monthDay(rule.monthDay ?? 1);
  }
}

/** "Thứ 2 – Thứ 6 lúc 08:00". */
export function scheduleSentence(rule: ScheduleRule): string {
  return SCHEDULE_TEXT.at(repeatText(rule), formatMinuteOfDay(rule.minuteOfDay));
}

/** "08:00, Thứ 2 – Thứ 6" — the label of a scheduled task in chat. */
export function scheduleLabel(rule: ScheduleRule): string {
  return SCHEDULE_TEXT.label(formatMinuteOfDay(rule.minuteOfDay), repeatText(rule));
}

/** "Thứ 6, 04/12 lúc 08:00" — a due time in Vietnam time. */
export function dueText(at: Date): string {
  const p = vnParts(at);
  const date = `${String(p.day).padStart(2, '0')}/${String(p.month).padStart(2, '0')}`;
  return SCHEDULE_TEXT.at(
    `${SCHEDULE_TEXT.weekday[p.weekday]}, ${date}`,
    formatMinuteOfDay(p.minuteOfDay),
  );
}
