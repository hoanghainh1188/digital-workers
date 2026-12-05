/**
 * Thresholds of the post-official monitor (change add-review-and-scanner D12, 0.2 #236,
 * #237). Pure: the job reads the numbers, this decides which alerts they make. Change a
 * number here together with a new 0.2 decision.
 */

export const WORKER_ALERT_KINDS = [
  'cost_spike',
  'repeated_failures',
  'connector_denials',
  'connector_volume',
  'stranger_messages',
] as const;
export type WorkerAlertKind = (typeof WORKER_ALERT_KINDS)[number];

export const MONITOR_THRESHOLDS = {
  /** Cost today must reach this, whatever the ratio (đồng). */
  costFloorVnd: 50_000,
  /** … and this many times the average day of the 7 days before. */
  costFactor: 3,
  /** Fewer official days than this in those 7 days → compare with the budget instead. */
  costHistoryDays: 3,
  /** … at least this share of the monthly budget (percent). */
  costBudgetPercent: 30,
  /** Tasks ended `failed` / `stopped` within `failureWindowMinutes`. */
  failures: 5,
  failureWindowMinutes: 60,
  /** Connector calls stopped for lack of a grant, today. */
  denials: 3,
  /** Connector tool calls today, and the factor over the 7-day average. */
  callsFloor: 50,
  callsFactor: 3,
  /** Messages from chat accounts not linked to anyone, today. */
  strangerMessages: 20,
} as const;

/** The days compared with today: the 7 Vietnam days before it. */
export const MONITOR_HISTORY_DAYS = 7;

/** What the job reads for one official worker at one moment. Money in whole đồng. */
export interface WorkerMetrics {
  readonly costTodayVnd: number;
  /** Total of the official days among the 7 days before today. */
  readonly costPreviousVnd: number;
  /** Days of those 7 the worker was official (`active` at some moment of the day). */
  readonly officialPreviousDays: number;
  readonly monthlyBudgetVnd: number;
  readonly failures: number;
  /** Stop reason codes of those Tasks, distinct; never conversation text. */
  readonly failureReasons: readonly string[];
  readonly denialsToday: number;
  readonly connectorCallsToday: number;
  readonly connectorCallsPrevious: number;
  readonly strangerMessagesToday: number;
}

/** Numbers only (spec worker-monitoring): no content, no chat account id. */
export type AlertMetrics = Readonly<Record<string, number | string | readonly string[]>>;

export interface AlertCandidate {
  readonly kind: WorkerAlertKind;
  readonly metrics: AlertMetrics;
}

/** Average of `days` days, rounded to whole units. */
const averageOf = (total: number, days = MONITOR_HISTORY_DAYS) => Math.round(total / days);

/** `today ≥ factor × (total / days)` without fractions. */
const timesAverage = (today: number, total: number, factor: number, days = MONITOR_HISTORY_DAYS) =>
  today * days >= factor * total;

function costSpike(m: WorkerMetrics): AlertCandidate | null {
  const t = MONITOR_THRESHOLDS;
  if (m.costTodayVnd < t.costFloorVnd) return null;
  if (m.officialPreviousDays < t.costHistoryDays) {
    if (m.costTodayVnd * 100 < t.costBudgetPercent * m.monthlyBudgetVnd) return null;
    return {
      kind: 'cost_spike',
      metrics: { basis: 'budget', todayVnd: m.costTodayVnd, budgetVnd: m.monthlyBudgetVnd },
    };
  }
  // The average of the days it was official: a worker official 3 days is not diluted over 7
  // (review #87).
  const days = Math.min(m.officialPreviousDays, MONITOR_HISTORY_DAYS);
  if (!timesAverage(m.costTodayVnd, m.costPreviousVnd, t.costFactor, days)) return null;
  return {
    kind: 'cost_spike',
    metrics: {
      basis: 'average',
      todayVnd: m.costTodayVnd,
      averageVnd: averageOf(m.costPreviousVnd, days),
    },
  };
}

/** The alerts one worker's numbers make, in `WORKER_ALERT_KINDS` order. */
export function evaluateAlerts(m: WorkerMetrics): AlertCandidate[] {
  const t = MONITOR_THRESHOLDS;
  const alerts: AlertCandidate[] = [];
  const cost = costSpike(m);
  if (cost) alerts.push(cost);
  if (m.failures >= t.failures) {
    alerts.push({
      kind: 'repeated_failures',
      metrics: { tasks: m.failures, reasons: [...m.failureReasons].sort() },
    });
  }
  if (m.denialsToday >= t.denials) {
    alerts.push({ kind: 'connector_denials', metrics: { denials: m.denialsToday } });
  }
  if (
    m.connectorCallsToday >= t.callsFloor &&
    timesAverage(m.connectorCallsToday, m.connectorCallsPrevious, t.callsFactor)
  ) {
    alerts.push({
      kind: 'connector_volume',
      metrics: {
        calls: m.connectorCallsToday,
        averageCalls: averageOf(m.connectorCallsPrevious),
      },
    });
  }
  if (m.strangerMessagesToday >= t.strangerMessages) {
    alerts.push({ kind: 'stranger_messages', metrics: { messages: m.strangerMessagesToday } });
  }
  return alerts;
}
