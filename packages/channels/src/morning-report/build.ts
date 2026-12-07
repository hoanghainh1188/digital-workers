import { creditState, vnMonthRange } from '@dw/billing';
import { isEligible } from '@dw/core';
import {
  type ApprovalRow,
  approvalActor,
  type CompanyTx,
  companies,
  creditAccounts,
  departments,
  type PayrollScope,
  payroll,
  pendingApprovals,
  type ReportMember,
  type ReportPeriod,
  reportScope,
  requirementApprover,
  requirementsOf,
  workerAlerts,
  workerApprovalFacts,
  workers,
} from '@dw/db';
import { and, eq, gte, isNull, lt, sql } from '@dw/db/drizzle';

/**
 * The data of one morning report (change add-payroll-and-morning-report D6, D10). Every query
 * runs in the recipient's company and scope: a Manager's report is filtered in SQL to their
 * department, has no "Chi phí chung" and no credit line. Nothing here calls a model.
 */

/** At most this many worker rows and pending approvals (spec "Nội dung báo cáo sáng"). */
export const REPORT_MAX_WORKERS = 10;
export const REPORT_MAX_APPROVALS = 5;

export interface ReportApproval {
  readonly id: string;
  readonly code: string;
  readonly workerName: string;
  readonly actionLabel: string;
  readonly summary: string;
  readonly expiresAt: Date;
}

export interface MorningReport {
  readonly memberName: string;
  readonly period: ReportPeriod;
  readonly companyName: string;
  /** Null for a company-wide report. */
  readonly departmentName: string | null;
  readonly test: boolean;
  readonly totals: {
    readonly succeeded: number;
    readonly chargeVnd: number;
    readonly chargeMicroVnd: string;
    readonly estimatedMinutes: number;
  };
  /** "Chi phí chung" of the period: company reports only. */
  readonly overheadVnd: number | null;
  readonly workers: ReadonlyArray<{
    readonly name: string;
    readonly succeeded: number;
    readonly chargeVnd: number;
  }>;
  readonly moreWorkers: number;
  /** `MM` of the current month, for the budget lines. */
  readonly budgetMonth: string;
  readonly budget: ReadonlyArray<{
    readonly name: string;
    readonly level: 'warning' | 'exhausted';
    readonly percent: number;
    readonly spendVnd: number;
    readonly budgetVnd: number;
  }>;
  readonly alerts: ReadonlyArray<{
    readonly name: string;
    readonly kind: string;
    readonly count: number;
  }>;
  readonly credit: { readonly state: 'low' | 'exhausted'; readonly balanceVnd: number } | null;
  readonly approvals: readonly ReportApproval[];
  readonly moreApprovals: number;
}

/** The action's label and its short summary (apps pass the connectors' catalog). */
export type DescribeApproval = (approval: ApprovalRow) => {
  readonly actionLabel: string;
  readonly summary: string;
};

/** Nothing done, nothing spent, nothing to warn about or decide: not sent (spec). */
export function isEmptyReport(report: MorningReport): boolean {
  return (
    report.totals.succeeded === 0 &&
    report.totals.chargeMicroVnd === '0' &&
    report.budget.length === 0 &&
    report.alerts.length === 0 &&
    report.credit === null &&
    report.approvals.length === 0
  );
}

const inScope = (scope: PayrollScope) =>
  scope.kind === 'department' ? eq(workers.departmentId, scope.departmentId) : undefined;

async function placeOf(tx: CompanyTx, scope: PayrollScope) {
  const [company] = await tx.select({ name: companies.name }).from(companies);
  if (scope.kind === 'company') return { companyName: company?.name ?? '', departmentName: null };
  const [department] = await tx
    .select({ name: departments.name })
    .from(departments)
    .where(eq(departments.id, scope.departmentId));
  return { companyName: company?.name ?? '', departmentName: department?.name ?? '' };
}

/** Unresolved follow-up alerts created in the period, by worker and kind (spec "Cảnh báo"). */
async function openAlerts(tx: CompanyTx, scope: PayrollScope, period: ReportPeriod) {
  return tx
    .select({
      name: workers.name,
      kind: workerAlerts.kind,
      count: sql<number>`count(*)::int`,
    })
    .from(workerAlerts)
    .innerJoin(
      workers,
      and(eq(workers.companyId, workerAlerts.companyId), eq(workers.id, workerAlerts.workerId)),
    )
    .where(
      and(
        isNull(workerAlerts.resolvedAt),
        gte(workerAlerts.createdAt, period.start),
        lt(workerAlerts.createdAt, period.end),
        inScope(scope),
      ),
    )
    .groupBy(workers.name, workerAlerts.kind)
    .orderBy(workers.name, workerAlerts.kind);
}

async function creditLine(tx: CompanyTx) {
  const [account] = await tx
    .select({ balance: creditAccounts.balanceVnd, last: creditAccounts.lastCreditVnd })
    .from(creditAccounts);
  if (!account) return null;
  const state = creditState(account.balance, account.last);
  return state === 'normal' ? null : { state, balanceVnd: Math.max(account.balance, 0) };
}

/**
 * Pending approvals the member may decide now (same rule as the inbox "Chờ tôi duyệt") whose
 * worker is in the report's scope — a Manager's report never shows another department's work,
 * even work a rule lets them decide (D10). Nearest deadline first.
 */
async function approvalsToDecide(
  tx: CompanyTx,
  memberId: string,
  scope: PayrollScope,
): Promise<ApprovalRow[]> {
  const actor = await approvalActor(tx, memberId);
  if (actor?.status !== 'active') return [];
  const pending = await pendingApprovals(tx);
  if (pending.length === 0) return [];
  const allowed =
    scope.kind === 'department'
      ? new Set(
          (await tx.select({ id: workers.id }).from(workers).where(inScope(scope))).map(
            (row) => row.id,
          ),
        )
      : null;
  const requirements = await requirementsOf(
    tx,
    pending.map((row) => row.id),
  );
  const facts = new Map<string, Awaited<ReturnType<typeof workerApprovalFacts>>>();
  const mine: ApprovalRow[] = [];
  for (const row of pending) {
    if (allowed && !allowed.has(row.workerId)) continue;
    if (!facts.has(row.workerId))
      facts.set(row.workerId, await workerApprovalFacts(tx, row.workerId));
    const workerFacts = facts.get(row.workerId);
    if (!workerFacts) continue;
    const may = requirements.some(
      (requirement) =>
        requirement.approvalId === row.id &&
        requirement.decision === null &&
        isEligible(actor, requirementApprover(requirement), workerFacts),
    );
    if (may) mine.push(row);
  }
  return mine;
}

/** `MM` of `at` in Vietnam time: the month the budget lines are about. */
const monthOf = (at: Date) => new Date(at.getTime() + 7 * 3600_000).toISOString().slice(5, 7);

/**
 * Builds the report of `member` for `period` in the transaction's company. `now` fixes the
 * current month of the budget lines. Null when the member is no longer a recipient.
 */
export async function buildMorningReport(
  tx: CompanyTx,
  input: {
    readonly member: ReportMember;
    readonly period: ReportPeriod;
    readonly now: Date;
    readonly describe: DescribeApproval;
    readonly test?: boolean;
  },
): Promise<MorningReport | null> {
  const { member, period } = input;
  const scope = reportScope(member);
  if (!scope) return null;
  const companyWide = scope.kind === 'company';
  const place = await placeOf(tx, scope);
  const work = await payroll(tx, { start: period.start, end: period.end }, scope);
  const active = work.workers
    .filter((row) => row.succeeded > 0 || BigInt(row.chargeMicroVnd) > 0n)
    .sort(
      (a, b) =>
        Number(BigInt(b.chargeMicroVnd) - BigInt(a.chargeMicroVnd)) ||
        b.succeeded - a.succeeded ||
        a.name.localeCompare(b.name, 'vi'),
    );
  const month = await payroll(tx, vnMonthRange(input.now), scope);
  const budget = month.workers
    .filter((row) => row.monthlyBudgetVnd > 0 && row.budgetLevel !== 'normal')
    .map((row) => ({
      name: row.name,
      level: row.budgetLevel as 'warning' | 'exhausted',
      percent: row.budgetPercent ?? 100,
      spendVnd: row.chargeVnd,
      budgetVnd: row.monthlyBudgetVnd,
    }))
    .sort((a, b) =>
      a.level === b.level ? b.percent - a.percent : a.level === 'exhausted' ? -1 : 1,
    );
  const pending = await approvalsToDecide(tx, member.id, scope);
  const names = new Map<string, string>();
  for (const row of pending.slice(0, REPORT_MAX_APPROVALS)) {
    if (!names.has(row.workerId)) {
      names.set(row.workerId, (await workerApprovalFacts(tx, row.workerId))?.workerName ?? '');
    }
  }
  return {
    memberName: member.name,
    period,
    ...place,
    test: input.test ?? false,
    totals: {
      succeeded: work.totals.succeeded,
      chargeVnd: work.totals.chargeVnd,
      chargeMicroVnd: work.totals.chargeMicroVnd,
      estimatedMinutes: work.totals.estimatedMinutes,
    },
    overheadVnd:
      companyWide && work.overhead && work.overhead.chargeVnd > 0 ? work.overhead.chargeVnd : null,
    workers: active.slice(0, REPORT_MAX_WORKERS).map((row) => ({
      name: row.name,
      succeeded: row.succeeded,
      chargeVnd: row.chargeVnd,
    })),
    moreWorkers: Math.max(active.length - REPORT_MAX_WORKERS, 0),
    budgetMonth: monthOf(input.now),
    budget,
    alerts: await openAlerts(tx, scope, period),
    credit: companyWide ? await creditLine(tx) : null,
    approvals: pending.slice(0, REPORT_MAX_APPROVALS).map((row) => ({
      id: row.id,
      code: row.code,
      workerName: names.get(row.workerId) ?? '',
      ...input.describe(row),
      expiresAt: row.expiresAt,
    })),
    moreApprovals: Math.max(pending.length - REPORT_MAX_APPROVALS, 0),
  };
}
