import { describe, expect, it } from 'vitest';
import {
  buildSchedule,
  type DestinationOption,
  destinationKey,
  draftFrom,
  draftRule,
  firstRunText,
  hasWeekday,
  MON_FRI,
  MONTH_DAYS,
  RECENT_RUNS,
  runBadge,
  runWhen,
  type ScheduleDraft,
  type ScheduleView,
  scheduleRunsQuery,
  scheduleWhen,
  TIME_OPTIONS,
  toggleWeekday,
  workerSchedulesQuery,
} from './schedules.ts';

const GROUP = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
const GROUP_OPTION: DestinationOption = {
  kind: 'group',
  groupId: GROUP,
  title: 'Kinh doanh – Đại lý',
};
const DESTINATIONS: DestinationOption[] = [
  { kind: 'web', groupId: null, title: null },
  { kind: 'telegram_dm', groupId: null, title: null },
  GROUP_OPTION,
];
const draft = (patch: Partial<ScheduleDraft> = {}): ScheduleDraft => ({
  ...draftFrom(null),
  instruction: 'Nhắc đại lý chưa đặt hàng',
  ...patch,
});

describe('schedule queries', () => {
  it('keys by worker and asks for the newest runs', () => {
    expect(workerSchedulesQuery('w1').queryKey).toEqual(['schedules', 'w1']);
    expect(scheduleRunsQuery('w1').queryKey).toEqual(['schedule-runs', 'w1']);
    expect(RECENT_RUNS).toBe(10);
  });
});

describe('weekday bits', () => {
  it('Thứ 2 – Thứ 6 is bits 0–4', () => {
    expect([0, 1, 2, 3, 4].every((i) => hasWeekday(MON_FRI, i))).toBe(true);
    expect(hasWeekday(MON_FRI, 5)).toBe(false);
    expect(hasWeekday(MON_FRI, 6)).toBe(false);
  });

  it('toggles one day without touching the others', () => {
    expect(toggleWeekday(MON_FRI, 6)).toBe(0b1011111);
    expect(toggleWeekday(MON_FRI, 0)).toBe(0b0011110);
  });
});

describe('choices', () => {
  it('offers every 15 minutes of the day', () => {
    expect(TIME_OPTIONS).toHaveLength(96);
    expect(TIME_OPTIONS[0]).toEqual({ value: 0, label: '00:00' });
    expect(TIME_OPTIONS[33]).toEqual({ value: 495, label: '08:15' });
    expect(TIME_OPTIONS.at(-1)).toEqual({ value: 1425, label: '23:45' });
  });

  it('offers day 1–28 and the last day of the month', () => {
    expect(MONTH_DAYS).toHaveLength(29);
    expect(MONTH_DAYS.includes(29)).toBe(false);
    expect(MONTH_DAYS.at(-1)).toBe(0);
  });
});

describe('draftFrom', () => {
  it('starts a new schedule at 08:00, Thứ 2 – Thứ 6, into web chat', () => {
    expect(draftFrom(null)).toEqual({
      repeat: 'weekly',
      weekdays: MON_FRI,
      monthDay: 1,
      minuteOfDay: 480,
      instruction: '',
      destination: 'web',
    });
  });

  it('reads an existing group schedule', () => {
    const schedule = {
      repeat: 'monthly',
      weekdays: null,
      monthDay: 0,
      minuteOfDay: 540,
      instruction: 'Gửi bảng giá',
      destination: 'group',
      chatGroup: { id: GROUP, title: 'Kinh doanh' },
    } as unknown as ScheduleView;
    expect(draftFrom(schedule)).toMatchObject({
      repeat: 'monthly',
      weekdays: MON_FRI,
      monthDay: 0,
      minuteOfDay: 540,
      destination: `group:${GROUP}`,
    });
  });
});

describe('buildSchedule', () => {
  it('sends only the field of the chosen repeat', () => {
    const built = buildSchedule(draft({ repeat: 'daily' }), DESTINATIONS);
    expect(built).toMatchObject({
      ok: true,
      body: {
        repeat: 'daily',
        weekdays: null,
        monthDay: null,
        minuteOfDay: 480,
        destination: 'web',
        chatGroupId: null,
      },
    });
  });

  it('sends the group id for a group destination', () => {
    const built = buildSchedule(draft({ destination: destinationKey(GROUP_OPTION) }), DESTINATIONS);
    expect(built).toMatchObject({ ok: true, body: { destination: 'group', chatGroupId: GROUP } });
  });

  it('trims the instruction', () => {
    const built = buildSchedule(draft({ instruction: '  Tổng hợp tồn kho \n' }), DESTINATIONS);
    expect(built).toMatchObject({ ok: true, body: { instruction: 'Tổng hợp tồn kho' } });
  });

  it('needs at least one weekday', () => {
    expect(buildSchedule(draft({ weekdays: 0 }), DESTINATIONS)).toEqual({
      ok: false,
      field: 'weekdays',
      message: 'schedules.dialog.weekdaysRequired',
    });
  });

  it('needs an instruction of at most 2000 characters', () => {
    expect(buildSchedule(draft({ instruction: '   ' }), DESTINATIONS)).toMatchObject({
      ok: false,
      field: 'instruction',
      message: 'schedules.dialog.instructionRequired',
    });
    expect(buildSchedule(draft({ instruction: 'a'.repeat(2001) }), DESTINATIONS)).toMatchObject({
      ok: false,
      message: 'schedules.dialog.instructionTooLong',
    });
  });

  it('refuses a destination that is not offered (a probation worker has web only)', () => {
    const webOnly = DESTINATIONS.slice(0, 1);
    expect(buildSchedule(draft({ destination: 'telegram_dm' }), webOnly)).toMatchObject({
      ok: false,
      field: 'destination',
    });
  });
});

describe('sentences', () => {
  it('previews the first run in Vietnam time', () => {
    const rule = draftRule(draft());
    if (!rule) throw new Error('expected a valid rule');
    // Thursday 03/12/2026 10:00 in Vietnam: the next weekday 08:00 is Friday.
    expect(firstRunText(rule, new Date('2026-12-03T03:00:00Z'))).toBe('Thứ 6, 04/12 lúc 08:00');
  });

  it('splits a rule into the time and the repeat line', () => {
    expect(
      scheduleWhen({ repeat: 'weekly', weekdays: MON_FRI, monthDay: null, minuteOfDay: 480 }),
    ).toEqual({ time: '08:00', repeat: 'Thứ 2 – Thứ 6' });
    expect(
      scheduleWhen({ repeat: 'monthly', weekdays: null, monthDay: 0, minuteOfDay: 1020 }),
    ).toEqual({ time: '17:00', repeat: 'Ngày cuối tháng' });
  });

  it('says "Hôm nay" for a run of today, the date otherwise', () => {
    const now = new Date('2026-12-03T05:00:00Z');
    expect(runWhen('2026-12-03T01:00:00Z', now)).toEqual({
      today: true,
      date: '03/12',
      time: '08:00',
    });
    // 23:30 Vietnam time on 02/12 is 16:30 UTC.
    expect(runWhen('2026-12-02T16:30:00Z', now)).toEqual({
      today: false,
      date: '02/12',
      time: '23:30',
    });
  });
});

describe('runBadge', () => {
  it('maps results to Xong / Chờ duyệt / Lỗi / Bỏ qua', () => {
    expect(runBadge('succeeded')).toEqual({ tone: 'success', label: 'schedules.run.succeeded' });
    expect(runBadge('waiting_approval').tone).toBe('warning');
    expect(runBadge('failed').tone).toBe('danger');
    expect(runBadge('stopped').label).toBe('schedules.run.failed');
    expect(runBadge('skipped')).toEqual({ tone: 'muted', label: 'schedules.run.skipped' });
    expect(runBadge('queued').label).toBe('schedules.run.running');
  });
});
