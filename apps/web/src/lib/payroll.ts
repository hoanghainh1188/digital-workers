import type { WorkerStatus } from '@dw/core/workers';
import { queryOptions } from '@tanstack/react-query';
import { api } from './api.ts';
import { recentMonths } from './credit.ts';

/**
 * Data and pure helpers of the Bảng lương page (change add-payroll-ui D1 – D4). Shapes follow
 * apps/api/src/routes/payroll.ts; money is whole đồng, micro amounts are strings.
 */

/** Months back from the current one the payroll may show (as the API, 0.2 #262). */
export const PAYROLL_MONTHS = 12;
export const MIN_ESTIMATE_MINUTES = 1;
export const MAX_ESTIMATE_MINUTES = 480;

export type BudgetLevel = 'normal' | 'warning' | 'exhausted';
export type BudgetFilter = 'all' | 'warning' | 'exhausted';
export type PayrollView = 'workers' | 'departments';
export type PayrollTab = 'payroll' | 'report';

export interface WorkCounts {
  readonly succeeded: number;
  readonly failedOrStopped: number;
  readonly succeededWithApproval: number;
  readonly estimatedMinutes: number;
}

export interface PayrollWorkerRow extends WorkCounts {
  readonly workerId: string;
  readonly name: string;
  readonly status: WorkerStatus;
  readonly avatarColor: number;
  readonly departmentId: string;
  readonly departmentName: string;
  readonly chargeMicroVnd: string;
  readonly chargeVnd: number;
  readonly monthlyBudgetVnd: number;
  readonly budgetPercent: number | null;
  readonly budgetLevel: BudgetLevel;
  readonly hasEstimate: boolean;
}

export interface PayrollTotals extends WorkCounts {
  readonly chargeMicroVnd: string;
  readonly chargeVnd: number;
  readonly monthlyBudgetVnd: number;
  readonly warningWorkers: number;
  readonly exhaustedWorkers: number;
}

export interface Overhead {
  readonly chargeMicroVnd: string;
  readonly chargeVnd: number;
}

export type PayrollScope =
  | { readonly kind: 'company' }
  | { readonly kind: 'department'; readonly departmentId: string };

export interface Payroll {
  readonly month: string;
  readonly scope: PayrollScope;
  readonly workers: readonly PayrollWorkerRow[];
  readonly overhead: Overhead | null;
  readonly totals: PayrollTotals;
  readonly multipliersPermille: readonly number[];
}

export interface PayrollDepartmentRow extends WorkCounts {
  readonly departmentId: string;
  readonly departmentName: string;
  readonly head: { readonly id: string; readonly name: string } | null;
  readonly workerCount: number;
  readonly chargeMicroVnd: string;
  readonly chargeVnd: number;
  readonly sharePermille: number | null;
  readonly monthlyBudgetVnd: number;
  readonly warningWorkers: number;
  readonly exhaustedWorkers: number;
}

export interface PayrollByDepartment {
  readonly month: string;
  readonly departments: readonly PayrollDepartmentRow[];
  readonly overhead: Overhead;
  readonly totals: PayrollTotals;
  readonly multipliersPermille: readonly number[];
}

export interface SkillEstimate {
  readonly skillId: string;
  readonly name: string;
  readonly title: string;
  readonly minutes: number | null;
  /** Tasks of this skill done in the month. */
  readonly tasks: number;
}

export interface WorkerEstimateEntry {
  readonly workerId: string;
  readonly name: string;
  readonly departmentId: string;
  readonly canEdit: boolean;
  readonly defaultMinutes: number | null;
  readonly otherTasks: number;
  readonly skills: readonly SkillEstimate[];
  readonly keptSkills: readonly SkillEstimate[];
}

export interface TimeEstimates {
  readonly month: string;
  readonly workers: readonly WorkerEstimateEntry[];
}

export interface EstimatesInput {
  readonly defaultMinutes: number | null;
  readonly skills: ReadonlyArray<{ readonly skillId: string; readonly minutes: number | null }>;
}

/** Every query of the page starts with this key: one invalidation refreshes them all. */
export const PAYROLL_KEY = ['payroll'] as const;

export const payrollQuery = (month: string, departmentId?: string) =>
  queryOptions({
    queryKey: [...PAYROLL_KEY, 'workers', month, departmentId ?? 'all'],
    queryFn: () =>
      api<Payroll>(
        `/api/payroll?month=${encodeURIComponent(month)}${
          departmentId ? `&departmentId=${encodeURIComponent(departmentId)}` : ''
        }`,
      ),
  });

export const payrollDepartmentsQuery = (month: string) =>
  queryOptions({
    queryKey: [...PAYROLL_KEY, 'departments', month],
    queryFn: () =>
      api<PayrollByDepartment>(`/api/payroll/departments?month=${encodeURIComponent(month)}`),
  });

export const timeEstimatesQuery = (month: string) =>
  queryOptions({
    queryKey: [...PAYROLL_KEY, 'time-estimates', month],
    queryFn: () =>
      api<TimeEstimates>(`/api/payroll/time-estimates?month=${encodeURIComponent(month)}`),
  });

export function saveWorkerEstimates(workerId: string, input: EstimatesInput): Promise<unknown> {
  return api(`/api/workers/${encodeURIComponent(workerId)}/time-estimates`, {
    method: 'PUT',
    body: input,
  });
}

/** The current Vietnam month and the 11 before it, newest first (0.2 #262). */
export function payrollMonths(now: Date = new Date()): string[] {
  return recentMonths(now, PAYROLL_MONTHS);
}

/** The month on the URL when it is in range, else the current one (D1). */
export function pickMonth(month: string | undefined, months: readonly string[]): string {
  return month && months.includes(month) ? month : (months[0] ?? '');
}

/** The month before `month` when it can still be shown (D2), else null. */
export function previousMonth(month: string, months: readonly string[]): string | null {
  const index = months.indexOf(month);
  return index >= 0 ? (months[index + 1] ?? null) : null;
}

/** Whole percent change from `before` to `now`; null when there is nothing to compare (#274). */
export function monthChange(now: number, before: number | null | undefined): number | null {
  if (before === null || before === undefined || before <= 0) return null;
  return Math.round(((now - before) * 100) / before);
}

/** Share of Tasks that needed an approval, rounded down; null when nothing was done (D3). */
export function approvalRate(
  counts: Pick<WorkCounts, 'succeeded' | 'succeededWithApproval'>,
): number | null {
  if (counts.succeeded <= 0) return null;
  return Math.floor((counts.succeededWithApproval * 100) / counts.succeeded);
}

/** Average đồng per succeeded Task, rounded down; null when nothing was done. */
export function costPerTask(chargeVnd: number, succeeded: number): number | null {
  return succeeded > 0 ? Math.floor(chargeVnd / succeeded) : null;
}

const ONE_DECIMAL = new Intl.NumberFormat('vi-VN', {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});

/** Estimated hours and work days (hours / 8), one decimal each, Vietnamese commas (D3). */
export function hoursSaved(minutes: number): { hours: string; days: string } {
  const hours = Math.round(minutes / 6) / 10;
  return { hours: ONE_DECIMAL.format(hours), days: ONE_DECIMAL.format(hours / 8) };
}

/** Nothing done, nothing failed and no cost at all in the scope: the empty state (D2). */
export function isEmptyMonth(payroll: Pick<Payroll, 'totals'>): boolean {
  const { totals } = payroll;
  return totals.succeeded + totals.failedOrStopped === 0 && BigInt(totals.chargeMicroVnd) === 0n;
}

export type BudgetTone = 'unset' | 'normal' | 'warning' | 'exhausted';

/** The bar's colour from the API's level; a 0đ budget is "not set", never "exhausted". */
export function budgetBarTone(
  row: Pick<PayrollWorkerRow, 'monthlyBudgetVnd' | 'budgetLevel'>,
): BudgetTone {
  return row.monthlyBudgetVnd <= 0 ? 'unset' : row.budgetLevel;
}

/** Rows the budget filter keeps; "≥ 80%" includes the exhausted ones (spec). */
export function filterByBudget(
  rows: readonly PayrollWorkerRow[],
  filter: BudgetFilter,
): PayrollWorkerRow[] {
  return rows.filter((row) => {
    const tone = budgetBarTone(row);
    if (filter === 'exhausted') return tone === 'exhausted';
    if (filter === 'warning') return tone === 'warning' || tone === 'exhausted';
    return true;
  });
}

export type EstimateLabel =
  | { readonly kind: 'none' }
  | { readonly kind: 'default'; readonly minutes: number }
  | { readonly kind: 'skill'; readonly minutes: number; readonly title: string }
  | { readonly kind: 'skills'; readonly count: number };

/**
 * The estimate a worker row uses (D2). The payroll's `hasEstimate` wins when the two queries
 * disagree; without the estimates yet there is no label at all.
 */
export function estimateLabel(
  hasEstimate: boolean,
  entry: WorkerEstimateEntry | undefined,
): EstimateLabel | null {
  if (!hasEstimate) return { kind: 'none' };
  if (!entry) return null;
  const skills = entry.skills.filter((skill) => skill.minutes !== null);
  const first = skills[0];
  if (skills.length === 0 && entry.defaultMinutes !== null) {
    return { kind: 'default', minutes: entry.defaultMinutes };
  }
  if (skills.length === 1 && entry.defaultMinutes === null && first?.minutes) {
    return { kind: 'skill', minutes: first.minutes, title: first.title };
  }
  if (skills.length > 0) return { kind: 'skills', count: skills.length };
  return null;
}

export type ParsedMinutes = { ok: true; value: number | null } | { ok: false };

/** An estimate box: empty → null, a whole number 1–480 → it, anything else → invalid (D4). */
export function parseEstimateMinutes(text: string): ParsedMinutes {
  const value = text.trim();
  if (value === '') return { ok: true, value: null };
  if (!/^\d{1,4}$/.test(value)) return { ok: false };
  const minutes = Number(value);
  return minutes >= MIN_ESTIMATE_MINUTES && minutes <= MAX_ESTIMATE_MINUTES
    ? { ok: true, value: minutes }
    : { ok: false };
}

/** "2026-11" → 11 (for "T11", "tháng 11"). */
export function monthNumber(month: string): number {
  return Number(month.slice(5, 7));
}

/** 1300 → "1,3×"; 1125 → "1,125×" (the footnote's price multipliers). */
export function multiplierLabel(permille: number): string {
  const whole = Math.floor(permille / 1000);
  const fraction = String(permille % 1000)
    .padStart(3, '0')
    .replace(/0+$/, '');
  return `${whole}${fraction ? `,${fraction}` : ''}×`;
}
