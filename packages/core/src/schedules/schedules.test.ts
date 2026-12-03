import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { nextRunAt, nextRunNotBefore, vnDate } from './next-run.ts';
import { type ScheduleRule, scheduleRuleSchema } from './rule.ts';
import { dueText, repeatText, scheduleLabel, scheduleSentence } from './sentence.ts';

const MON_FRI = 0b0011111;
const weekdays8: ScheduleRule = {
  repeat: 'weekly',
  weekdays: MON_FRI,
  monthDay: null,
  minuteOfDay: 8 * 60,
};
const lastDay17: ScheduleRule = {
  repeat: 'monthly',
  weekdays: null,
  monthDay: 0,
  minuteOfDay: 17 * 60,
};

describe('nextRunAt', () => {
  it('Thursday afternoon → 08:00 Friday Vietnam time (01:00 UTC)', () => {
    // 2026-12-03 is a Thursday; 15:00 in Vietnam = 08:00 UTC.
    const next = nextRunAt(weekdays8, new Date('2026-12-03T08:00:00Z'));
    expect(next.toISOString()).toBe('2026-12-04T01:00:00.000Z');
  });

  it('Friday after the run → Monday', () => {
    const next = nextRunAt(weekdays8, new Date('2026-12-04T01:00:00Z'));
    expect(next.toISOString()).toBe('2026-12-07T01:00:00.000Z');
  });

  it('is strictly after the given time', () => {
    const daily: ScheduleRule = { repeat: 'daily', weekdays: null, monthDay: null, minuteOfDay: 0 };
    // 00:00 Vietnam on 2026-12-04 = 17:00 UTC on 2026-12-03.
    expect(nextRunAt(daily, new Date('2026-12-03T16:59:00Z')).toISOString()).toBe(
      '2026-12-03T17:00:00.000Z',
    );
    expect(nextRunAt(daily, new Date('2026-12-03T17:00:00Z')).toISOString()).toBe(
      '2026-12-04T17:00:00.000Z',
    );
  });

  it('last day of month: 31/01 → 28/02, and 29/02 in a leap year', () => {
    expect(nextRunAt(lastDay17, new Date('2027-01-31T10:00:00Z')).toISOString()).toBe(
      '2027-02-28T10:00:00.000Z',
    );
    expect(nextRunAt(lastDay17, new Date('2028-01-31T10:00:00Z')).toISOString()).toBe(
      '2028-02-29T10:00:00.000Z',
    );
  });

  it('day 1 of the month at 09:00', () => {
    const day1: ScheduleRule = {
      repeat: 'monthly',
      weekdays: null,
      monthDay: 1,
      minuteOfDay: 9 * 60,
    };
    expect(nextRunAt(day1, new Date('2026-12-03T00:00:00Z')).toISOString()).toBe(
      '2027-01-01T02:00:00.000Z',
    );
  });

  it('skips missed runs: never returns a time in the past', () => {
    const daily8: ScheduleRule = {
      repeat: 'daily',
      weekdays: null,
      monthDay: null,
      minuteOfDay: 480,
    };
    const due = new Date('2026-12-01T01:00:00Z');
    const now = new Date('2026-12-03T05:00:00Z');
    expect(nextRunNotBefore(daily8, due, now).toISOString()).toBe('2026-12-04T01:00:00.000Z');
    expect(nextRunNotBefore(daily8, due, new Date('2026-12-01T01:01:00Z')).toISOString()).toBe(
      '2026-12-02T01:00:00.000Z',
    );
  });

  it('gives the same result whatever the process TZ is', () => {
    const script = `
      import { nextRunAt } from './next-run.ts';
      const r = nextRunAt({ repeat: 'weekly', weekdays: 31, monthDay: null, minuteOfDay: 480 }, new Date('2026-12-03T08:00:00Z'));
      process.stdout.write(r.toISOString());`;
    for (const tz of ['UTC', 'America/Los_Angeles', 'Asia/Ho_Chi_Minh', 'Pacific/Kiritimati']) {
      const out = execFileSync(process.execPath, ['--input-type=module', '-e', script], {
        cwd: import.meta.dirname,
        env: { ...process.env, TZ: tz },
      }).toString();
      expect(out, tz).toBe('2026-12-04T01:00:00.000Z');
    }
  });

  it('vnDate uses the Vietnam calendar day', () => {
    expect(vnDate(new Date('2026-12-03T17:30:00Z'))).toBe('2026-12-04');
  });
});

describe('scheduleRuleSchema', () => {
  it('accepts a 15-minute step', () => {
    expect(scheduleRuleSchema.safeParse(weekdays8).success).toBe(true);
  });

  it('rejects odd minutes, day 30, empty weekdays and mismatched fields', () => {
    const bad: unknown[] = [
      { ...weekdays8, minuteOfDay: 8 * 60 + 10 },
      { ...weekdays8, minuteOfDay: 1440 },
      { repeat: 'monthly', weekdays: null, monthDay: 30, minuteOfDay: 0 },
      { ...weekdays8, weekdays: 0 },
      { ...weekdays8, weekdays: null },
      { repeat: 'daily', weekdays: MON_FRI, monthDay: null, minuteOfDay: 0 },
      { repeat: 'daily', weekdays: null, monthDay: 3, minuteOfDay: 0 },
      { repeat: 'hourly', weekdays: null, monthDay: null, minuteOfDay: 0 },
    ];
    for (const rule of bad)
      expect(scheduleRuleSchema.safeParse(rule).success, JSON.stringify(rule)).toBe(false);
  });
});

describe('schedule sentences', () => {
  it('reads like the design', () => {
    expect(scheduleSentence(weekdays8)).toBe('Thứ 2 – Thứ 6 lúc 08:00');
    expect(scheduleLabel(weekdays8)).toBe('08:00, Thứ 2 – Thứ 6');
    expect(scheduleSentence(lastDay17)).toBe('Ngày cuối tháng lúc 17:00');
    expect(repeatText({ repeat: 'monthly', weekdays: null, monthDay: 1, minuteOfDay: 0 })).toBe(
      'Ngày 1 hằng tháng',
    );
    expect(repeatText({ repeat: 'daily', weekdays: null, monthDay: null, minuteOfDay: 0 })).toBe(
      'Hằng ngày',
    );
    expect(repeatText({ ...weekdays8, weekdays: 0b0010000 })).toBe('Thứ 6');
    expect(repeatText({ ...weekdays8, weekdays: 0b0010101 })).toBe('Thứ 2, Thứ 4, Thứ 6');
    expect(repeatText({ ...weekdays8, weekdays: 0b1100000 })).toBe('Thứ 7, Chủ nhật');
  });

  it('formats a due time in Vietnam time', () => {
    expect(dueText(new Date('2026-12-04T01:00:00Z'))).toBe('Thứ 6, 04/12 lúc 08:00');
  });
});
