import type { AlertMetrics, WorkerAlertKind, WorkerMetrics } from '@dw/core/review';
import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import type { Database } from './client.ts';
import { workerActivityDaily, workerAlerts } from './schema/reviews.ts';
import type { CompanyTx } from './tenancy.ts';

/**
 * Activity counters and the company list of the monitor job (change add-review-and-scanner
 * D12). Days are Vietnam days, computed by PostgreSQL.
 */

export const VN_TODAY = sql`(now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date`;

export type ActivityCounter = 'connectorCalls' | 'strangerMessages';

/** `+1` on today's counter of a worker, in the caller's transaction. */
export async function bumpActivity(
  tx: CompanyTx,
  workerId: string,
  counter: ActivityCounter,
): Promise<void> {
  const column =
    counter === 'connectorCalls'
      ? workerActivityDaily.connectorCalls
      : workerActivityDaily.strangerMessages;
  await tx
    .insert(workerActivityDaily)
    .values({
      companyId: sql`app.current_company_id()`,
      workerId,
      day: sql`${VN_TODAY}`,
      [counter]: 1,
    })
    .onConflictDoUpdate({
      target: [
        workerActivityDaily.companyId,
        workerActivityDaily.workerId,
        workerActivityDaily.day,
      ],
      set: { [counter]: sql`${column} + 1` },
    });
}

/** Companies with at least one official worker, ids only (SECURITY DEFINER, D12). */
export async function monitorCompanies(app: Pick<Database, 'pool'>): Promise<string[]> {
  const { rows } = await app.pool.query<{ company_id: string }>(
    'select company_id from app.monitor_companies()',
  );
  return rows.map((row) => row.company_id);
}

/** An official worker of the company and its numbers at `now` (D12). */
export interface MonitoredWorker {
  readonly id: string;
  readonly name: string;
  readonly managerMemberId: string | null;
  /** The Vietnam day of `now`, `YYYY-MM-DD`: the alert's day. */
  readonly day: string;
  readonly metrics: WorkerMetrics;
}

interface MetricsRow extends Record<string, unknown> {
  id: string;
  name: string;
  manager_member_id: string | null;
  day: string;
  monthly_budget_vnd: string;
  cost_today_vnd: string;
  cost_previous_vnd: string;
  official_previous_days: number;
  failures: number;
  failure_reasons: string[] | null;
  denials_today: number;
  calls_today: number;
  calls_previous: number;
  strangers_today: number;
}

/**
 * The numbers of every official worker at `now`, read under RLS in one query. Days are
 * Vietnam days; "the 7 days before" are today − 7 … today − 1. An official day is one the
 * worker was `active` at some moment (from `worker_status_events`, so a suspension in the
 * week does not count); the cost of the days before is summed over those days only. Money is
 * summed in micro-đồng, then floored to đồng.
 */
export async function monitorMetrics(
  tx: CompanyTx,
  now: Date,
  failureWindowMinutes: number,
): Promise<MonitoredWorker[]> {
  const at = now.toISOString();
  const result = await tx.execute<MetricsRow>(sql`
    with clock as (
      select ${at}::timestamptz as now,
             (${at}::timestamptz at time zone 'Asia/Ho_Chi_Minh')::date as today
    ),
    w as (
      select id, name, manager_member_id, monthly_budget_vnd from workers where status = 'active'
    ),
    spans as (
      -- Each status a worker had, from its event to the next one (or now).
      select e.worker_id, e.to_status, e.created_at as since,
             coalesce(lead(e.created_at) over (
               partition by e.worker_id order by e.created_at, e.id), k.now) as until
        from worker_status_events e, clock k
       where e.worker_id in (select id from w) and e.created_at <= k.now
    ),
    official_days as (
      -- The days of the 7 before today the worker was active at some moment.
      select s.worker_id, d.day
        from spans s, clock k,
             lateral (select generate_series(k.today - 7, k.today - 1, interval '1 day')::date as day) d
       where s.to_status = 'active'
         and s.since < ((d.day + 1)::timestamp at time zone 'Asia/Ho_Chi_Minh')
         and s.until > (d.day::timestamp at time zone 'Asia/Ho_Chi_Minh')
       group by s.worker_id, d.day
    ),
    history as (
      -- No event at all (rows from before change 2): the whole week counts as official.
      select w.id as worker_id,
             not exists (select 1 from spans s where s.worker_id = w.id) as all_week
        from w
    ),
    cost_days as (
      select c.worker_id, (c.created_at at time zone 'Asia/Ho_Chi_Minh')::date as day,
             sum(c.charge_microvnd) as micro
        from cost_entries c, clock k
       where c.worker_id in (select id from w)
         and c.created_at >= ((k.today - 7)::timestamp at time zone 'Asia/Ho_Chi_Minh')
         and c.created_at <= k.now
       group by 1, 2
    ),
    cost as (
      select cd.worker_id,
             coalesce(sum(cd.micro) filter (where cd.day = k.today), 0) as today_micro,
             coalesce(sum(cd.micro) filter (
               where cd.day < k.today
                 and (h.all_week or exists (
                   select 1 from official_days o where o.worker_id = cd.worker_id and o.day = cd.day))
             ), 0) as previous_micro
        from cost_days cd
        join history h on h.worker_id = cd.worker_id
       cross join clock k
       group by cd.worker_id
    ),
    failed as (
      select t.worker_id, count(*)::int as n,
             array_agg(distinct t.stop_reason) filter (where t.stop_reason is not null) as reasons
        from tasks t, clock k
       where t.status in ('failed', 'stopped')
         and t.finished_at > k.now - make_interval(mins => ${failureWindowMinutes})
         and t.finished_at <= k.now
         and t.worker_id in (select id from w)
       group by t.worker_id
    ),
    denied as (
      select t.worker_id, count(*)::int as n
        from grant_denials d
        join tasks t on t.company_id = d.company_id and t.id = d.task_id,
             clock k
       where (d.created_at at time zone 'Asia/Ho_Chi_Minh')::date = k.today
         and d.created_at <= k.now
       group by t.worker_id
    ),
    activity as (
      select a.worker_id,
             coalesce(sum(a.connector_calls) filter (where a.day = k.today), 0)::int as calls_today,
             coalesce(sum(a.connector_calls) filter (where a.day < k.today), 0)::int as calls_previous,
             coalesce(sum(a.stranger_messages) filter (where a.day = k.today), 0)::int as strangers_today
        from worker_activity_daily a, clock k
       where a.day between k.today - 7 and k.today
       group by a.worker_id
    )
    select w.id, w.name, w.manager_member_id, k.today::text as day,
           w.monthly_budget_vnd::text as monthly_budget_vnd,
           floor(coalesce(cost.today_micro, 0) / 1000000)::text as cost_today_vnd,
           floor(coalesce(cost.previous_micro, 0) / 1000000)::text as cost_previous_vnd,
           case when history.all_week then 7
                else (select count(*) from official_days o where o.worker_id = w.id)
           end::int as official_previous_days,
           coalesce(failed.n, 0) as failures,
           failed.reasons as failure_reasons,
           coalesce(denied.n, 0) as denials_today,
           coalesce(activity.calls_today, 0) as calls_today,
           coalesce(activity.calls_previous, 0) as calls_previous,
           coalesce(activity.strangers_today, 0) as strangers_today
      from w
      cross join clock k
      left join cost on cost.worker_id = w.id
      join history on history.worker_id = w.id
      left join failed on failed.worker_id = w.id
      left join denied on denied.worker_id = w.id
      left join activity on activity.worker_id = w.id
     order by w.id`);
  return result.rows.map((row) => ({
    id: row.id,
    name: row.name,
    managerMemberId: row.manager_member_id,
    day: row.day,
    metrics: {
      costTodayVnd: Number(row.cost_today_vnd),
      costPreviousVnd: Number(row.cost_previous_vnd),
      officialPreviousDays: row.official_previous_days,
      monthlyBudgetVnd: Number(row.monthly_budget_vnd),
      failures: row.failures,
      failureReasons: row.failure_reasons ?? [],
      denialsToday: row.denials_today,
      connectorCallsToday: row.calls_today,
      connectorCallsPrevious: row.calls_previous,
      strangerMessagesToday: row.strangers_today,
    },
  }));
}

export type WorkerAlertRow = typeof workerAlerts.$inferSelect;

/**
 * One alert per worker, kind and day: a second insert is a no-op and returns null, so only
 * a new row sends email (D12).
 */
export async function recordWorkerAlert(
  tx: CompanyTx,
  input: {
    readonly workerId: string;
    readonly kind: WorkerAlertKind;
    readonly day: string;
    readonly metrics: AlertMetrics;
  },
): Promise<WorkerAlertRow | null> {
  const [row] = await tx
    .insert(workerAlerts)
    .values({
      companyId: sql`app.current_company_id()`,
      workerId: input.workerId,
      kind: input.kind,
      day: input.day,
      metrics: input.metrics,
    })
    .onConflictDoNothing({
      target: [workerAlerts.companyId, workerAlerts.workerId, workerAlerts.kind, workerAlerts.day],
    })
    .returning();
  return row ?? null;
}

/** A worker's alerts, newest first. */
export async function workerAlertList(
  tx: CompanyTx,
  workerId: string,
  page: { readonly limit: number; readonly offset: number },
): Promise<WorkerAlertRow[]> {
  return tx
    .select()
    .from(workerAlerts)
    .where(eq(workerAlerts.workerId, workerId))
    .orderBy(desc(workerAlerts.createdAt), desc(workerAlerts.id))
    .limit(page.limit)
    .offset(page.offset);
}

export async function workerAlertById(
  tx: CompanyTx,
  id: string,
  options: { readonly lock?: boolean } = {},
): Promise<WorkerAlertRow | null> {
  const query = tx.select().from(workerAlerts).where(eq(workerAlerts.id, id));
  const [row] = options.lock ? await query.for('update') : await query;
  return row ?? null;
}

/** Marks an open alert handled; null when it already was. */
export async function resolveWorkerAlert(
  tx: CompanyTx,
  id: string,
  memberId: string,
  note: string | null,
): Promise<WorkerAlertRow | null> {
  const [row] = await tx
    .update(workerAlerts)
    .set({ resolvedByMemberId: memberId, resolvedAt: sql`now()`, resolveNote: note })
    .where(and(eq(workerAlerts.id, id), isNull(workerAlerts.resolvedAt)))
    .returning();
  return row ?? null;
}
