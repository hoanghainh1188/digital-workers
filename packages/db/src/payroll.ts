import { sql } from 'drizzle-orm';
import type { CompanyTx } from './tenancy.ts';
import type { WorkerStatusValue } from './workers.ts';

/**
 * Payroll read model (change add-payroll-and-morning-report D1 – D3, D10). Three direct
 * queries over `cost_entries`, `tasks` (+ `approvals`, `work_time_estimates`) and `workers`
 * in one [start, end) range, inside the transaction's company (RLS). A department scope is
 * an SQL condition on the worker's current department, never a filter after the fact.
 *
 * Money: each worker row is floor(Σ micro / 1e6); the scope total is floor(Σ micro of the
 * whole scope / 1e6), not the sum of rounded rows. Micro amounts are returned as strings
 * (bigint does not survive JSON).
 */

export type PayrollScope =
  | { readonly kind: 'company' }
  | { readonly kind: 'department'; readonly departmentId: string };

export interface PayrollRange {
  readonly start: Date;
  readonly end: Date;
}

export type BudgetLevel = 'normal' | 'warning' | 'exhausted';

export interface WorkCounts {
  readonly succeeded: number;
  readonly failedOrStopped: number;
  readonly succeededWithApproval: number;
  /** Σ time estimate of the succeeded Tasks (D3), an estimate. */
  readonly estimatedMinutes: number;
}

export interface PayrollWorkerRow extends WorkCounts {
  readonly workerId: string;
  readonly name: string;
  readonly status: WorkerStatusValue;
  /** Avatar palette index, as on the worker profile (change add-payroll-ui D7). */
  readonly avatarColor: number;
  readonly departmentId: string;
  readonly departmentName: string;
  readonly chargeMicroVnd: string;
  readonly chargeVnd: number;
  readonly monthlyBudgetVnd: number;
  /** Whole percent used, rounded down; null when the budget is 0. */
  readonly budgetPercent: number | null;
  readonly budgetLevel: BudgetLevel;
  /** False when the worker has no time estimate at all ("chưa nhập định mức"). */
  readonly hasEstimate: boolean;
}

export interface PayrollTotals extends WorkCounts {
  readonly chargeMicroVnd: string;
  readonly chargeVnd: number;
  readonly monthlyBudgetVnd: number;
  readonly warningWorkers: number;
  readonly exhaustedWorkers: number;
}

export interface Payroll {
  readonly workers: readonly PayrollWorkerRow[];
  /** CostEntries without a worker ("Chi phí chung"): company scope only (spec payroll). */
  readonly overhead: { readonly chargeMicroVnd: string; readonly chargeVnd: number } | null;
  readonly totals: PayrollTotals;
  /** Price multipliers (‰) applied in the range, ascending (#025). */
  readonly multipliersPermille: readonly number[];
}

export interface PayrollDepartmentRow extends WorkCounts {
  readonly departmentId: string;
  readonly departmentName: string;
  /** The department's Manager now, as GET /api/departments shows it (add-payroll-ui D7). */
  readonly head: { readonly id: string; readonly name: string } | null;
  /** Workers of the department with a payroll row this month. */
  readonly workerCount: number;
  readonly chargeMicroVnd: string;
  readonly chargeVnd: number;
  /** Share of the company total in ‰ (rounded down); null when the total is 0. */
  readonly sharePermille: number | null;
  readonly monthlyBudgetVnd: number;
  readonly warningWorkers: number;
  readonly exhaustedWorkers: number;
}

export interface PayrollByDepartment {
  readonly departments: readonly PayrollDepartmentRow[];
  readonly overhead: { readonly chargeMicroVnd: string; readonly chargeVnd: number };
  readonly totals: PayrollTotals;
  readonly multipliersPermille: readonly number[];
}

const MICRO = 1_000_000n;
const LIVE_STATUSES: readonly WorkerStatusValue[] = ['probation', 'active', 'suspended'];

export function floorMicroVnd(micro: bigint): number {
  return Number(micro / MICRO);
}

export function budgetLevel(spendVnd: number, budgetVnd: number): BudgetLevel {
  if (spendVnd >= budgetVnd) return 'exhausted';
  return spendVnd * 100 >= budgetVnd * 80 ? 'warning' : 'normal';
}

function budgetPercent(spendVnd: number, budgetVnd: number): number | null {
  return budgetVnd > 0 ? Math.floor((spendVnd * 100) / budgetVnd) : null;
}

async function rowsOf<T>(tx: CompanyTx, query: ReturnType<typeof sql>): Promise<T[]> {
  const result = await tx.execute(query);
  return result.rows as T[];
}

function scopeCondition(scope: PayrollScope) {
  return scope.kind === 'department' ? sql`and w.department_id = ${scope.departmentId}` : sql``;
}

interface CostRow {
  readonly worker_id: string | null;
  readonly micro: string;
  readonly multipliers: number[];
}

/** Σ charge per worker (NULL = no worker) and the multipliers seen (D1 query 1). */
export async function costByWorker(
  tx: CompanyTx,
  range: PayrollRange,
  scope: PayrollScope,
): Promise<CostRow[]> {
  // A department scope joins the worker, so CostEntries without one drop out.
  const join =
    scope.kind === 'department'
      ? sql`join workers w on w.company_id = e.company_id and w.id = e.worker_id`
      : sql``;
  return rowsOf<CostRow>(
    tx,
    sql`select e.worker_id, sum(e.charge_microvnd)::text as micro,
               array_agg(distinct e.multiplier_permille) as multipliers
          from cost_entries e ${join}
         where e.company_id = app.current_company_id()
           and e.created_at >= ${range.start.toISOString()}
           and e.created_at < ${range.end.toISOString()}
           ${scopeCondition(scope)}
         group by e.worker_id`,
  );
}

interface TaskRow {
  readonly worker_id: string;
  readonly succeeded: string;
  readonly failed: string;
  readonly with_approval: string;
  readonly minutes: string;
}

/** Tasks that ended in the range, per worker (D1 query 2, D2, D3). Cancelled ones never count. */
export async function workByWorker(
  tx: CompanyTx,
  range: PayrollRange,
  scope: PayrollScope,
): Promise<TaskRow[]> {
  return rowsOf<TaskRow>(
    tx,
    sql`select t.worker_id,
               count(*) filter (where t.status = 'succeeded') as succeeded,
               count(*) filter (where t.status in ('failed', 'stopped')) as failed,
               count(*) filter (
                 where t.status = 'succeeded' and exists (
                   select 1 from approvals a where a.company_id = t.company_id and a.task_id = t.id))
                 as with_approval,
               coalesce(sum(coalesce(es.minutes, ed.minutes, 0))
                 filter (where t.status = 'succeeded'), 0) as minutes
          from tasks t
          join workers w on w.company_id = t.company_id and w.id = t.worker_id
          left join work_time_estimates es
            on es.company_id = t.company_id and es.worker_id = t.worker_id and es.skill_id = t.skill_id
          left join work_time_estimates ed
            on ed.company_id = t.company_id and ed.worker_id = t.worker_id and ed.skill_id is null
         where t.company_id = app.current_company_id()
           and t.finished_at >= ${range.start.toISOString()}
           and t.finished_at < ${range.end.toISOString()}
           and t.status in ('succeeded', 'failed', 'stopped')
           ${scopeCondition(scope)}
         group by t.worker_id`,
  );
}

interface WorkerInfo {
  readonly id: string;
  readonly name: string;
  readonly status: WorkerStatusValue;
  readonly avatar_color: number;
  readonly department_id: string;
  readonly department_name: string;
  readonly monthly_budget_vnd: string;
  readonly has_estimate: boolean;
}

/** Workers of the scope: the live ones plus any with activity in the range (D1 query 3). */
async function workersOf(
  tx: CompanyTx,
  scope: PayrollScope,
  withActivity: readonly string[],
): Promise<WorkerInfo[]> {
  const ids = withActivity.length > 0 ? withActivity : ['00000000-0000-0000-0000-000000000000'];
  return rowsOf<WorkerInfo>(
    tx,
    sql`select w.id, w.name, w.status, w.avatar_color, w.department_id, d.name as department_name,
               w.monthly_budget_vnd,
               exists (select 1 from work_time_estimates e
                        where e.company_id = w.company_id and e.worker_id = w.id) as has_estimate
          from workers w
          join departments d on d.company_id = w.company_id and d.id = w.department_id
         where w.company_id = app.current_company_id()
           and (w.status in (${sql.join(
             LIVE_STATUSES.map((status) => sql`${status}`),
             sql`, `,
           )}) or w.id in (${sql.join(
             ids.map((id) => sql`${id}::uuid`),
             sql`, `,
           )}))
           ${scopeCondition(scope)}
         order by w.name, w.id`,
  );
}

const ZERO_WORK: WorkCounts = {
  succeeded: 0,
  failedOrStopped: 0,
  succeededWithApproval: 0,
  estimatedMinutes: 0,
};

function addWork(total: WorkCounts, row: WorkCounts): WorkCounts {
  return {
    succeeded: total.succeeded + row.succeeded,
    failedOrStopped: total.failedOrStopped + row.failedOrStopped,
    succeededWithApproval: total.succeededWithApproval + row.succeededWithApproval,
    estimatedMinutes: total.estimatedMinutes + row.estimatedMinutes,
  };
}

/** The payroll of `scope` over `range` (a Vietnam month for the payroll, a period for the report). */
export async function payroll(
  tx: CompanyTx,
  range: PayrollRange,
  scope: PayrollScope,
): Promise<Payroll> {
  const costs = await costByWorker(tx, range, scope);
  const work = await workByWorker(tx, range, scope);
  const costOf = new Map(costs.map((row) => [row.worker_id, BigInt(row.micro)]));
  const workOf = new Map<string, WorkCounts>(
    work.map((row) => [
      row.worker_id,
      {
        succeeded: Number(row.succeeded),
        failedOrStopped: Number(row.failed),
        succeededWithApproval: Number(row.with_approval),
        estimatedMinutes: Number(row.minutes),
      },
    ]),
  );
  const active = [
    ...costs.flatMap((row) => (row.worker_id ? [row.worker_id] : [])),
    ...work.map((row) => row.worker_id),
  ];
  const infos = await workersOf(tx, scope, [...new Set(active)]);

  const workers = infos.map((info): PayrollWorkerRow => {
    const micro = costOf.get(info.id) ?? 0n;
    const chargeVnd = floorMicroVnd(micro);
    const budget = Number(info.monthly_budget_vnd);
    return {
      workerId: info.id,
      name: info.name,
      status: info.status,
      avatarColor: Number(info.avatar_color),
      departmentId: info.department_id,
      departmentName: info.department_name,
      chargeMicroVnd: micro.toString(),
      chargeVnd,
      monthlyBudgetVnd: budget,
      budgetPercent: budgetPercent(chargeVnd, budget),
      budgetLevel: budgetLevel(chargeVnd, budget),
      hasEstimate: info.has_estimate,
      ...(workOf.get(info.id) ?? ZERO_WORK),
    };
  });

  const overheadMicro = scope.kind === 'company' ? (costOf.get(null) ?? 0n) : null;
  const totalMicro =
    workers.reduce((sum, row) => sum + BigInt(row.chargeMicroVnd), 0n) + (overheadMicro ?? 0n);
  const multipliers = [...new Set(costs.flatMap((row) => row.multipliers.map(Number)))].sort(
    (x, y) => x - y,
  );
  return {
    workers,
    overhead:
      overheadMicro === null
        ? null
        : { chargeMicroVnd: overheadMicro.toString(), chargeVnd: floorMicroVnd(overheadMicro) },
    totals: {
      ...workers.reduce<WorkCounts>(addWork, ZERO_WORK),
      chargeMicroVnd: totalMicro.toString(),
      chargeVnd: floorMicroVnd(totalMicro),
      monthlyBudgetVnd: workers.reduce((sum, row) => sum + row.monthlyBudgetVnd, 0),
      warningWorkers: workers.filter((row) => row.budgetLevel === 'warning').length,
      exhaustedWorkers: workers.filter((row) => row.budgetLevel === 'exhausted').length,
    },
    multipliersPermille: multipliers,
  };
}

interface HeadRow {
  readonly id: string;
  readonly name: string;
  readonly department_id: string;
}

/** The Manager of each department (one per department, members_department_manager_uq). */
async function departmentHeads(
  tx: CompanyTx,
  departmentIds: readonly string[],
): Promise<Map<string, { id: string; name: string }>> {
  if (departmentIds.length === 0) return new Map();
  const rows = await rowsOf<HeadRow>(
    tx,
    sql`select p.id, p.name, p.department_id
          from member_profiles p
         where p.company_id = app.current_company_id()
           and p.role = 'manager'
           and p.department_id in (${sql.join(
             departmentIds.map((id) => sql`${id}::uuid`),
             sql`, `,
           )})`,
  );
  return new Map(rows.map((row) => [row.department_id, { id: row.id, name: row.name }]));
}

/** The company payroll grouped by the workers' current department (Owner / Admin only). */
export async function payrollByDepartment(
  tx: CompanyTx,
  range: PayrollRange,
): Promise<PayrollByDepartment> {
  const whole = await payroll(tx, range, { kind: 'company' });
  const groups = new Map<string, PayrollWorkerRow[]>();
  for (const row of whole.workers) {
    groups.set(row.departmentId, [...(groups.get(row.departmentId) ?? []), row]);
  }
  const total = BigInt(whole.totals.chargeMicroVnd);
  const heads = await departmentHeads(tx, [...groups.keys()]);
  const departments = [...groups.values()].map((rows): PayrollDepartmentRow => {
    const micro = rows.reduce((sum, row) => sum + BigInt(row.chargeMicroVnd), 0n);
    const first = rows[0] as PayrollWorkerRow;
    return {
      departmentId: first.departmentId,
      departmentName: first.departmentName,
      head: heads.get(first.departmentId) ?? null,
      workerCount: rows.length,
      ...rows.reduce<WorkCounts>(addWork, ZERO_WORK),
      chargeMicroVnd: micro.toString(),
      chargeVnd: floorMicroVnd(micro),
      sharePermille: total > 0n ? Number((micro * 1000n) / total) : null,
      monthlyBudgetVnd: rows.reduce((sum, row) => sum + row.monthlyBudgetVnd, 0),
      warningWorkers: rows.filter((row) => row.budgetLevel === 'warning').length,
      exhaustedWorkers: rows.filter((row) => row.budgetLevel === 'exhausted').length,
    };
  });
  return {
    departments: departments.sort((x, y) => x.departmentName.localeCompare(y.departmentName, 'vi')),
    overhead: whole.overhead ?? { chargeMicroVnd: '0', chargeVnd: 0 },
    totals: whole.totals,
    multipliersPermille: whole.multipliersPermille,
  };
}
