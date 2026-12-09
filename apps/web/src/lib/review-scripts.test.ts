import { describe, expect, it } from 'vitest';
import { t } from '../i18n/t.ts';
import { ApiError } from './api.ts';
import { formatVnd, microVndToVnd } from './money.ts';
import {
  changedOnly,
  fakeFileProblem,
  formatClock,
  reloadsDetail,
  runStatusKey,
  type ScriptSection,
  scriptConditions,
  scriptFilePath,
  scriptFileQuery,
  TRIAL_ERROR_KEYS,
  type TrialRun,
  trialBlock,
  trialErrorKey,
  trialPollInterval,
} from './review-scripts.ts';
import { fullApprovalReady } from './reviews.ts';

const MB = 1024 * 1024;

function run(overrides: Partial<TrialRun> = {}): TrialRun {
  return {
    id: 'r1',
    script: 'scripts/a.py',
    status: 'succeeded',
    errorCode: null,
    startedBy: { id: 'm1', name: 'Đức' },
    startedAt: '2026-12-09T10:00:00.000Z',
    endedAt: '2026-12-09T10:00:18.000Z',
    durationMs: 18_000,
    chargeMicroVnd: '1260000000',
    logTail: null,
    countsNow: true,
    outputs: [],
    ...overrides,
  };
}

function section(overrides: Partial<ScriptSection> = {}): ScriptSection {
  return {
    required: true,
    files: [
      { path: 'scripts/a.py', lines: 2, size: 20, viewedByMe: true },
      { path: 'scripts/b.py', lines: 3, size: 30, viewedByMe: false },
    ],
    trialRuns: [],
    trialFiles: [],
    trialsLeft: 10,
    trialAvailable: true,
    ...overrides,
  };
}

describe('polling (D1)', () => {
  it('polls every 2 s only while a trial runs', () => {
    expect(trialPollInterval(section({ trialRuns: [run({ status: 'running' })] }))).toBe(2_000);
    expect(trialPollInterval(section({ trialRuns: [run()] }))).toBe(false);
    expect(trialPollInterval(section())).toBe(false);
    expect(trialPollInterval(null)).toBe(false);
    expect(trialPollInterval(undefined)).toBe(false);
  });
});

describe('errors (D3)', () => {
  it('every code of D3 has its own sentence', () => {
    for (const [code, key] of Object.entries(TRIAL_ERROR_KEYS)) {
      expect(trialErrorKey(new ApiError(409, code))).toBe(key);
      expect(t(key)).not.toMatch(/[a-z]+_[a-z]+/);
    }
  });

  it('an unknown code or a network error gets the generic sentence', () => {
    expect(trialErrorKey(new ApiError(500, 'SOMETHING_ELSE'))).toBe('reviews.trial.error.generic');
    expect(trialErrorKey(new TypeError('fetch failed'))).toBe('reviews.trial.error.generic');
    expect(trialErrorKey(new ApiError(409, 'toString'))).toBe('reviews.trial.error.generic');
  });

  it('reloads after codes that mean the review changed', () => {
    expect(reloadsDetail(new ApiError(409, 'review_changed'))).toBe(true);
    expect(reloadsDetail(new ApiError(409, 'not_running'))).toBe(true);
    expect(reloadsDetail(new ApiError(402, 'insufficient_credit'))).toBe(false);
  });
});

describe('run status (D3)', () => {
  it('translates status + errorCode', () => {
    expect(t(runStatusKey('succeeded', null))).toBe('Xong');
    expect(t(runStatusKey('succeeded', 'tool_error'))).toContain('Xong · script báo lỗi');
    expect(t(runStatusKey('succeeded', 'execution_time_exceeded'))).toContain('Xong ·');
    expect(t(runStatusKey('failed', 'interrupted'))).toContain('Bị gián đoạn');
    expect(t(runStatusKey('failed', 'provider_error'))).toBe('Lỗi khi chạy');
    expect(t(runStatusKey('timed_out', 'script_timeout'))).toBe('Quá thời gian (120 giây)');
    expect(t(runStatusKey('stopped', 'stopped'))).toBe('Đã dừng');
    expect(t(runStatusKey('output_too_large', null))).toContain('20 MB');
    expect(t(runStatusKey('running', null))).toBe('Đang chạy');
  });
});

describe('money', () => {
  it('micro-đồng → đồng, rounded down like floorVnd', () => {
    expect(formatVnd(microVndToVnd('1260999999'))).toBe('1.260đ');
    expect(microVndToVnd('999999')).toBe(0);
    expect(microVndToVnd('0')).toBe(0);
    expect(microVndToVnd('123456789012345678')).toBe(123_456_789_012);
  });
});

describe('script conditions', () => {
  it('reads only viewedByMe and countsNow', () => {
    const stale = run({ countsNow: false });
    expect(scriptConditions(section({ trialRuns: [stale] }))).toEqual({
      unviewed: ['scripts/b.py'],
      trialDone: false,
      missing: ['scripts_viewed', 'trial_run'],
    });
    const done = section({
      files: [{ path: 'scripts/a.py', lines: 1, size: 1, viewedByMe: true }],
      trialRuns: [stale, run({ id: 'r2', status: 'succeeded', errorCode: 'tool_error' })],
    });
    expect(scriptConditions(done).missing).toEqual([]);
  });

  it('no conditions when the version was already script-reviewed', () => {
    expect(scriptConditions(section({ required: false })).missing).toEqual([]);
    expect(scriptConditions(null).missing).toEqual([]);
  });

  it('full approval adds the two script conditions', () => {
    const state = fullApprovalReady({
      viewedByMe: true,
      findings: [],
      acknowledged: new Set(),
      note: 'Đã đọc kỹ từng script.',
      script: section(),
    });
    expect(state).toMatchObject({
      ready: false,
      missing: ['scripts_viewed', 'trial_run'],
      unviewedScripts: ['scripts/b.py'],
    });
  });
});

describe('trial form', () => {
  it('explains why Chạy thử is off', () => {
    expect(trialBlock(section({ trialAvailable: false }), '')).toBe('unavailable');
    expect(trialBlock(section({ trialRuns: [run({ status: 'running' })] }), '')).toBe('running');
    expect(trialBlock(section({ trialsLeft: 0 }), '')).toBe('limit');
    expect(trialBlock(section(), 'a'.repeat(2_001))).toBe('tooLong');
    expect(trialBlock(section(), 'a'.repeat(2_000))).toBeNull();
  });

  it('checks .py, the 6th file and the 10 MB total before uploading', () => {
    expect(fakeFileProblem([], { name: 'them.py', size: 10 })).toBe('python');
    expect(fakeFileProblem([], { name: 'THEM.PY', size: 10 })).toBe('python');
    const five = ['a', 'b', 'c', 'd', 'e'].map((name) => ({ filename: `${name}.csv`, size: 1 }));
    expect(fakeFileProblem(five, { name: 'f.csv', size: 1 })).toBe('tooMany');
    expect(fakeFileProblem(five, { name: 'a.csv', size: 2 })).toBeNull();
    expect(
      fakeFileProblem([{ filename: 'a.xlsx', size: 9 * MB }], { name: 'b.csv', size: 2 * MB }),
    ).toBe('tooLarge');
    expect(fakeFileProblem([], { name: 'don-hang-gia.xlsx', size: 12 * 1024 })).toBeNull();
  });
});

describe('helpers', () => {
  it('formatClock counts m:ss up to 2:00', () => {
    expect(formatClock(0)).toBe('0:00');
    expect(formatClock(42_500)).toBe('0:42');
    expect(formatClock(119_999)).toBe('1:59');
    expect(formatClock(500_000)).toBe('2:00');
    expect(formatClock(-5)).toBe('0:00');
  });

  it('changedOnly folds unchanged runs', () => {
    const rows = changedOnly([
      { op: 'same', text: 'a', line: 1 },
      { op: 'same', text: 'b', line: 2 },
      { op: 'del', text: 'c', line: null },
      { op: 'add', text: 'C', line: 3 },
      { op: 'same', text: 'd', line: 4 },
    ]);
    expect(rows.map((row) => (row.kind === 'gap' ? row.count : row.line.op))).toEqual([
      2,
      'del',
      'add',
      1,
    ]);
  });

  it('encodes each path segment of a script', () => {
    expect(scriptFilePath('r 1', 'scripts/a b.py')).toBe(
      '/api/reviews/r%201/scripts/scripts/a%20b.py',
    );
  });

  it('keeps the script file query out of the broad ["reviews"] refetch (a GET marks viewed)', () => {
    expect(scriptFileQuery('r1', 2, 'scripts/a.py').queryKey[0]).not.toBe('reviews');
  });
});
