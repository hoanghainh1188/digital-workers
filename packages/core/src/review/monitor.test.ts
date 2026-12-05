import { describe, expect, it } from 'vitest';
import { evaluateAlerts, WORKER_ALERT_KINDS, type WorkerMetrics } from './monitor.ts';
import { ALERT_KIND_TEXTS, alertSentence } from './texts.vi.ts';

/** A quiet official worker with a full week of history. */
const quiet: WorkerMetrics = {
  costTodayVnd: 0,
  costPreviousVnd: 0,
  officialPreviousDays: 7,
  monthlyBudgetVnd: 800_000,
  failures: 0,
  failureReasons: [],
  denialsToday: 0,
  connectorCallsToday: 0,
  connectorCallsPrevious: 0,
  strangerMessagesToday: 0,
};
const kinds = (m: Partial<WorkerMetrics>) => evaluateAlerts({ ...quiet, ...m }).map((a) => a.kind);

describe('evaluateAlerts (spec worker-monitoring, D12)', () => {
  it('a quiet worker makes no alert', () => {
    expect(evaluateAlerts(quiet)).toEqual([]);
  });

  it('chi phí gấp 4 lần: 20.000đ / ngày, hôm nay 80.000đ → cảnh báo với hai con số', () => {
    expect(evaluateAlerts({ ...quiet, costTodayVnd: 80_000, costPreviousVnd: 140_000 })).toEqual([
      {
        kind: 'cost_spike',
        metrics: { basis: 'average', todayVnd: 80_000, averageVnd: 20_000 },
      },
    ]);
  });

  it('gấp nhiều lần nhưng nhỏ: 5.000đ / ngày, hôm nay 30.000đ → không', () => {
    expect(kinds({ costTodayVnd: 30_000, costPreviousVnd: 35_000 })).toEqual([]);
  });

  it('just under 3× the average → no; at 3× → yes', () => {
    expect(kinds({ costTodayVnd: 59_999, costPreviousVnd: 140_000 })).toEqual([]);
    expect(kinds({ costTodayVnd: 60_000, costPreviousVnd: 140_000 })).toEqual(['cost_spike']);
  });

  it('mới chính thức 1 ngày, ngân sách 800.000đ, hôm nay 250.000đ → theo ngưỡng ngân sách', () => {
    expect(evaluateAlerts({ ...quiet, officialPreviousDays: 1, costTodayVnd: 250_000 })).toEqual([
      {
        kind: 'cost_spike',
        metrics: { basis: 'budget', todayVnd: 250_000, budgetVnd: 800_000 },
      },
    ]);
    // Under 30% of the budget → no, even with no history to compare with.
    expect(kinds({ officialPreviousDays: 1, costTodayVnd: 200_000 })).toEqual([]);
    // The 50.000đ floor holds for a small budget too.
    expect(
      kinds({ officialPreviousDays: 0, monthlyBudgetVnd: 100_000, costTodayVnd: 40_000 }),
    ).toEqual([]);
  });

  it('chính thức 3 ngày × 30.000đ: trung bình 30.000đ, không chia cho 7 (review #87)', () => {
    // 50.000đ today is under 3 × 30.000đ: no alert (÷ 7 would make 12.857đ and alert).
    expect(
      kinds({ officialPreviousDays: 3, costPreviousVnd: 90_000, costTodayVnd: 50_000 }),
    ).toEqual([]);
    expect(
      evaluateAlerts({
        ...quiet,
        officialPreviousDays: 3,
        costPreviousVnd: 90_000,
        costTodayVnd: 90_000,
      }),
    ).toEqual([
      { kind: 'cost_spike', metrics: { basis: 'average', todayVnd: 90_000, averageVnd: 30_000 } },
    ]);
  });

  it('5 lỗi trong 60 phút → cảnh báo với số việc và mã lý do; 4 → không', () => {
    expect(
      evaluateAlerts({ ...quiet, failures: 5, failureReasons: ['max_steps', 'error'] }),
    ).toEqual([
      { kind: 'repeated_failures', metrics: { tasks: 5, reasons: ['error', 'max_steps'] } },
    ]);
    expect(kinds({ failures: 4 })).toEqual([]);
  });

  it('3 lần vượt quyền trong ngày → connector_denials; 2 → không', () => {
    expect(evaluateAlerts({ ...quiet, denialsToday: 3 })).toEqual([
      { kind: 'connector_denials', metrics: { denials: 3 } },
    ]);
    expect(kinds({ denialsToday: 2 })).toEqual([]);
  });

  it('15 lần / ngày, hôm nay 60 → connector_volume; 49 lần gấp nhiều → không', () => {
    expect(
      evaluateAlerts({ ...quiet, connectorCallsToday: 60, connectorCallsPrevious: 105 }),
    ).toEqual([{ kind: 'connector_volume', metrics: { calls: 60, averageCalls: 15 } }]);
    expect(kinds({ connectorCallsToday: 49, connectorCallsPrevious: 0 })).toEqual([]);
    // 50 calls but a busy week (20 / day) → not 3×.
    expect(kinds({ connectorCallsToday: 50, connectorCallsPrevious: 140 })).toEqual([]);
  });

  it('25 tin người lạ → stranger_messages với số tin; 19 → không', () => {
    expect(evaluateAlerts({ ...quiet, strangerMessagesToday: 25 })).toEqual([
      { kind: 'stranger_messages', metrics: { messages: 25 } },
    ]);
    expect(kinds({ strangerMessagesToday: 19 })).toEqual([]);
  });

  it('several at once come in kind order', () => {
    expect(
      kinds({
        strangerMessagesToday: 30,
        failures: 6,
        costTodayVnd: 300_000,
        costPreviousVnd: 70_000,
      }),
    ).toEqual(['cost_spike', 'repeated_failures', 'stranger_messages']);
  });
});

describe('alert texts', () => {
  it('every kind has a name and a sentence of numbers only', () => {
    for (const kind of WORKER_ALERT_KINDS) expect(ALERT_KIND_TEXTS[kind]).toBeTruthy();
    expect(
      alertSentence('cost_spike', { basis: 'average', todayVnd: 80_000, averageVnd: 20_000 }),
    ).toBe('Hôm nay đã tiêu 80.000đ, trung bình 7 ngày trước 20.000đ mỗi ngày.');
    expect(
      alertSentence('cost_spike', { basis: 'budget', todayVnd: 250_000, budgetVnd: 800_000 }),
    ).toBe('Hôm nay đã tiêu 250.000đ, từ 30% ngân sách tháng 800.000đ trở lên.');
    expect(alertSentence('repeated_failures', { tasks: 5, reasons: ['error', 'xyz'] })).toBe(
      '5 việc kết thúc Lỗi hoặc Dừng trong 60 phút (lỗi, xyz).',
    );
    expect(alertSentence('stranger_messages', { messages: 25 })).toBe(
      '25 tin từ tài khoản chưa ghép hôm nay.',
    );
  });
});
