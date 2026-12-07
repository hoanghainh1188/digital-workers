import { describe, expect, it } from 'vitest';
import { currentPeriod, dueReport } from './report-period.ts';

/** Task 4.2: report periods and who is due (change add-payroll-and-morning-report D5). */

const weekdays = { sendMinute: 480, days: 'weekdays' } as const;
/** `YYYY-MM-DD HH:MM` Vietnam time as an instant. */
const vn = (at: string) => new Date(`${at.replace(' ', 'T')}:00+07:00`);

describe('dueReport', () => {
  it('Wednesday on Mon – Fri → Tuesday', () => {
    // 2026-12-09 is a Wednesday.
    expect(dueReport(vn('2026-12-09 08:00'), weekdays)).toMatchObject({
      reportDate: '2026-12-09',
      firstDay: '2026-12-08',
      lastDay: '2026-12-08',
    });
  });

  it('Monday on Mon – Fri → Friday to Sunday', () => {
    const due = dueReport(vn('2026-12-07 08:00'), weekdays);
    expect(due).toMatchObject({ firstDay: '2026-12-04', lastDay: '2026-12-06' });
    expect(due?.start.toISOString()).toBe('2026-12-03T17:00:00.000Z');
    expect(due?.end.toISOString()).toBe('2026-12-06T17:00:00.000Z');
  });

  it('Monday on Mon – Sat → Saturday and Sunday (Saturday was in no report yet, #269)', () => {
    expect(dueReport(vn('2026-12-07 08:00'), { sendMinute: 480, days: 'mon_sat' })).toMatchObject({
      firstDay: '2026-12-05',
      lastDay: '2026-12-06',
    });
  });

  it('daily → yesterday, also on Sunday', () => {
    expect(dueReport(vn('2026-12-06 07:00'), { sendMinute: 420, days: 'daily' })).toMatchObject({
      firstDay: '2026-12-05',
      lastDay: '2026-12-05',
    });
  });

  it('08:00 Vietnam time is 01:00 UTC', () => {
    expect(dueReport(new Date('2026-12-09T01:00:00Z'), weekdays)?.reportDate).toBe('2026-12-09');
    expect(dueReport(new Date('2026-12-09T00:59:00Z'), weekdays)).toBeNull();
  });

  it('up to 59 minutes late still sends; 60 or 61 minutes late does not', () => {
    expect(dueReport(vn('2026-12-09 08:30'), weekdays)).not.toBeNull();
    expect(dueReport(vn('2026-12-09 08:59'), weekdays)).not.toBeNull();
    expect(dueReport(vn('2026-12-09 09:00'), weekdays)).toBeNull();
    expect(dueReport(vn('2026-12-09 09:01'), weekdays)).toBeNull();
  });

  it('Saturday or Sunday on Mon – Fri → nothing', () => {
    expect(dueReport(vn('2026-12-05 08:00'), weekdays)).toBeNull();
    expect(dueReport(vn('2026-12-06 08:00'), weekdays)).toBeNull();
  });

  it('a Vietnam day that is still yesterday in UTC', () => {
    // 06:00 on Wednesday in Vietnam is 23:00 UTC on Tuesday.
    expect(dueReport(vn('2026-12-09 06:00'), { sendMinute: 360, days: 'weekdays' })).toMatchObject({
      reportDate: '2026-12-09',
      lastDay: '2026-12-08',
    });
  });
});

describe('currentPeriod (test send)', () => {
  it('on a send day: the report of today', () => {
    expect(currentPeriod(vn('2026-12-09 15:00'), 'weekdays')).toMatchObject({
      reportDate: '2026-12-09',
      firstDay: '2026-12-08',
    });
  });

  it('on Saturday with Mon – Fri: the coming Monday report, from Friday', () => {
    expect(currentPeriod(vn('2026-12-05 15:00'), 'weekdays')).toMatchObject({
      reportDate: '2026-12-07',
      firstDay: '2026-12-04',
      lastDay: '2026-12-06',
    });
  });
});
