import { describe, expect, it } from 'vitest';
import { t } from '../i18n/t.ts';
import { runStatusKey } from './review-scripts.ts';
import {
  durationParts,
  runChargeVnd,
  runStatusOf,
  stopReasonOf,
  taskDay,
  taskDurationMs,
  taskLogPath,
  taskTime,
} from './tasks.ts';

describe('run status: one translator with the review screen (D3)', () => {
  it('"Đã dừng" is the same sentence on both screens', () => {
    const run = { status: 'stopped', errorCode: null } as const;
    expect(t(runStatusOf(run))).toBe('Đã dừng');
    expect(t(runStatusOf(run))).toBe(t(runStatusKey('stopped', null)));
  });

  it('"Xong · script báo lỗi": the task log drops "(xem log)" since it shows no log', () => {
    const run = { status: 'succeeded', errorCode: 'tool_error' } as const;
    expect(t(runStatusOf(run))).toBe('Xong · script báo lỗi');
    expect(t(runStatusKey('succeeded', 'tool_error'))).toBe('Xong · script báo lỗi (xem log)');
  });

  it('timed out, interrupted and plain done match the review screen', () => {
    for (const [status, code] of [
      ['timed_out', null],
      ['failed', 'interrupted'],
      ['succeeded', null],
      ['output_too_large', null],
    ] as const) {
      expect(t(runStatusOf({ status, errorCode: code }))).toBe(t(runStatusKey(status, code)));
    }
  });
});

describe('task facts', () => {
  it('stop reason: the alert card words, first letter upper case (0.2 #305)', () => {
    expect(stopReasonOf({ stopReason: 'max_charge' })).toBe('Quá chi phí một việc');
    expect(stopReasonOf({ stopReason: 'script_timeout' })).toBe('Script chạy quá thời gian');
    expect(stopReasonOf({ stopReason: null })).toBeNull();
  });

  it('run charge in whole đồng, rounded down', () => {
    expect(runChargeVnd({ chargeMicroVnd: '1260999999' })).toBe(1260);
  });

  it('duration from start to end; none while not ended', () => {
    const startedAt = '2026-12-10T02:42:06.000Z';
    expect(taskDurationMs({ startedAt, finishedAt: '2026-12-10T02:42:40.000Z' })).toBe(34_000);
    expect(taskDurationMs({ startedAt, finishedAt: null })).toBeNull();
    expect(durationParts(124_000)).toEqual({ h: 0, m: 2, s: 4 });
    expect(durationParts(3_780_000)).toEqual({ h: 1, m: 3, s: 0 });
  });

  it('day in Vietnam time: today → null, this year → dd/MM, another year → dd/MM/yyyy', () => {
    const now = new Date('2026-12-10T03:00:00Z'); // 10:00 on 10/12 in Vietnam
    expect(taskDay('2026-12-09T18:30:00Z', now)).toBeNull(); // 01:30 on 10/12 in Vietnam
    expect(taskDay('2026-12-08T09:15:00Z', now)).toBe('08/12');
    expect(taskDay('2025-09-01T03:20:00Z', now)).toBe('01/09/2025');
    expect(taskTime('2026-12-10T02:42:05Z')).toBe('09:42');
  });

  it('page path encodes the cursor', () => {
    expect(taskLogPath('w1', null)).toBe('/api/workers/w1/tasks');
    expect(taskLogPath('w1', 'a+b/c')).toBe('/api/workers/w1/tasks?cursor=a%2Bb%2Fc');
  });
});
