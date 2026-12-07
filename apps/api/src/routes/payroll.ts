import { vnMonthOf } from '@dw/billing';
import { actorMay, can } from '@dw/core';
import {
  type CompanyTx,
  departments,
  estimatesOfWorkers,
  MAX_ESTIMATE_MINUTES,
  MIN_ESTIMATE_MINUTES,
  type PayrollScope,
  payroll,
  payrollByDepartment,
  replaceWorkerEstimates,
  skillTaskCounts,
} from '@dw/db';
import { eq } from '@dw/db/drizzle';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  companyOutcome,
  denied,
  fieldError,
  notFound,
  type Outcome,
  ok,
  sendFailure,
} from '../org/outcome.ts';
import type { ZodTypeProvider } from '../plugins/zod.ts';
import { companyContext } from '../tenancy/index.ts';
import { type FreshActor, workerActor } from '../workers/people.ts';
import { loadWorker } from '../workers/store.ts';
import type { OrgRouteDeps } from './departments.ts';

/**
 * Payroll and time estimates (change add-payroll-and-morning-report D1 – D3, D10; specs
 * payroll, work-time-estimates). Owner / Admin see the company; a Manager only their own
 * department, whatever filter they send. The scope is an SQL condition in @dw/db.
 */

export type PayrollRouteDeps = OrgRouteDeps & { readonly now?: () => Date };

/** Months back from the current one the payroll may show (Task log kept 1 year, #019). */
export const PAYROLL_MONTHS_BACK = 11;

const monthPattern = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
const payrollQuery = z.object({ month: monthPattern, departmentId: z.string().optional() });
const monthQuery = z.object({ month: monthPattern });
const idParams = z.object({ id: z.string() });
const minutes = z.number().int().min(MIN_ESTIMATE_MINUTES).max(MAX_ESTIMATE_MINUTES).nullable();
const estimatesBody = z.strictObject({
  defaultMinutes: minutes,
  skills: z.array(z.strictObject({ skillId: z.uuid(), minutes })).max(200),
});

const monthIndex = (month: string) => {
  const [year = 0, index = 1] = month.split('-').map(Number);
  return year * 12 + (index - 1);
};

/** Vietnam-time "YYYY-MM" of `at`. */
export function vnMonthKeyOf(at: Date): string {
  return new Date(at.getTime() + 7 * 60 * 60 * 1000).toISOString().slice(0, 7);
}

/** The month's range, or null when it is in the future or more than 11 months back. */
export function payrollMonthRange(month: string, now: Date): { start: Date; end: Date } | null {
  const back = monthIndex(vnMonthKeyOf(now)) - monthIndex(month);
  return back < 0 || back > PAYROLL_MONTHS_BACK ? null : vnMonthOf(month);
}

const isUuid = (id: string) => z.uuid().safeParse(id).success;

/**
 * The scope the actor may see: the company (Owner / Admin, optionally one department) or
 * the Manager's own department — a filter for another department is ignored, not obeyed.
 */
async function scopeFor(
  tx: CompanyTx,
  actor: FreshActor,
  departmentId: string | undefined,
): Promise<Outcome<PayrollScope>> {
  // The role first, before any lookup: no 404 / 403 difference for a role that may not see.
  const reach = can(actor.role, 'payroll.view');
  const own = reach === 'own-department' ? actor.departmentId : null;
  if (reach !== 'all' && !own) return denied('FORBIDDEN');
  if (departmentId !== undefined) {
    if (!isUuid(departmentId)) return notFound;
    const [found] = await tx
      .select({ id: departments.id })
      .from(departments)
      .where(eq(departments.id, departmentId));
    if (!found) return notFound;
  }
  if (own) return ok({ kind: 'department', departmentId: own });
  return ok(departmentId ? { kind: 'department', departmentId } : { kind: 'company' });
}

const badMonth = fieldError('month', 'month_out_of_range');

export function registerPayrollRoutes(app: FastifyInstance, deps: PayrollRouteDeps): void {
  const routes = app.withTypeProvider<ZodTypeProvider>();
  const { guards, database } = deps;
  const now = deps.now ?? (() => new Date());

  async function run<T>(
    request: FastifyRequest,
    reply: FastifyReply,
    target: { type: string; id: string },
    fn: (tx: CompanyTx, actor: FreshActor) => Promise<Outcome<T>>,
  ) {
    const { member } = companyContext(request);
    const outcome = await companyOutcome(database, member.companyId, async (tx) => {
      const actor = await workerActor(tx, member);
      return actor ? fn(tx, actor) : denied('FORBIDDEN');
    });
    if (!outcome.ok) return sendFailure(request, reply, deps, outcome, target);
    return reply.status(200).send(outcome.value);
  }

  routes.get(
    '/api/payroll',
    { preHandler: guards.requirePermission('payroll.view'), schema: { querystring: payrollQuery } },
    async (request, reply) =>
      run(
        request,
        reply,
        { type: 'department', id: request.query.departmentId ?? 'payroll' },
        async (tx, actor) => {
          const range = payrollMonthRange(request.query.month, now());
          if (!range) return badMonth;
          const scope = await scopeFor(tx, actor, request.query.departmentId);
          if (!scope.ok) return scope;
          const result = await payroll(tx, range, scope.value);
          return ok({ month: request.query.month, scope: scope.value, ...result });
        },
      ),
  );

  routes.get(
    '/api/payroll/departments',
    { preHandler: guards.requirePermission('payroll.view'), schema: { querystring: monthQuery } },
    async (request, reply) =>
      run(request, reply, { type: 'action', id: 'payroll.departments' }, async (tx, actor) => {
        // Grouping by department shows every department: Owner / Admin only (spec payroll).
        if (can(actor.role, 'payroll.view') !== 'all') return denied('FORBIDDEN');
        const range = payrollMonthRange(request.query.month, now());
        if (!range) return badMonth;
        return ok({ month: request.query.month, ...(await payrollByDepartment(tx, range)) });
      }),
  );

  routes.get(
    '/api/payroll/time-estimates',
    { preHandler: guards.requirePermission('payroll.view'), schema: { querystring: monthQuery } },
    async (request, reply) =>
      run(request, reply, { type: 'action', id: 'payroll.time-estimates' }, async (tx, actor) => {
        const range = payrollMonthRange(request.query.month, now());
        if (!range) return badMonth;
        const scope = await scopeFor(tx, actor, undefined);
        if (!scope.ok) return scope;
        const { workers } = await payroll(tx, range, scope.value);
        const counts = await skillTaskCounts(
          tx,
          range,
          workers.map((row) => row.workerId),
        );
        const estimates = await estimatesOfWorkers(
          tx,
          workers.map((row) => row.workerId),
        );
        const list = workers.map((row) => {
          const mine = counts.filter((count) => count.workerId === row.workerId);
          const own = estimates.get(row.workerId);
          const tasksOf = (skillId: string) =>
            mine.find((count) => count.skillId === skillId)?.succeeded ?? 0;
          const listed = new Set([
            ...(own?.skills ?? []).map((skill) => skill.skillId),
            ...(own?.kept ?? []).map((skill) => skill.skillId),
          ]);
          return {
            workerId: row.workerId,
            name: row.name,
            departmentId: row.departmentId,
            canEdit: actorMay(actor, 'payroll.estimates.edit', row.departmentId),
            defaultMinutes: own?.defaultMinutes ?? null,
            // As the payroll sums them (D3): Tasks without a skill, or of a skill taken off the
            // worker with no estimate kept, use the default.
            otherTasks: mine
              .filter((count) => count.skillId === null || !listed.has(count.skillId))
              .reduce((sum, count) => sum + count.succeeded, 0),
            skills: (own?.skills ?? []).map((skill) => ({
              ...skill,
              tasks: tasksOf(skill.skillId),
            })),
            // Skills taken off the worker whose kept estimate still counts this month's Tasks.
            keptSkills: (own?.kept ?? [])
              .map((skill) => ({ ...skill, tasks: tasksOf(skill.skillId) }))
              .filter((skill) => skill.tasks > 0),
          };
        });
        return ok({ month: request.query.month, workers: list });
      }),
  );

  routes.put(
    '/api/workers/:id/time-estimates',
    {
      preHandler: guards.requirePermission('payroll.estimates.edit'),
      schema: { params: idParams, body: estimatesBody },
    },
    async (request, reply) =>
      run(request, reply, { type: 'worker', id: request.params.id }, async (tx, actor) => {
        if (!isUuid(request.params.id)) return notFound;
        const worker = await loadWorker(tx, request.params.id, 'update');
        if (!worker) return notFound;
        if (!actorMay(actor, 'payroll.estimates.edit', worker.departmentId)) {
          return denied('FORBIDDEN');
        }
        const ids = request.body.skills.map((skill) => skill.skillId);
        if (new Set(ids).size !== ids.length) return fieldError('skills', 'duplicate_skill');
        const result = await replaceWorkerEstimates(tx, worker.id, request.body, actor.memberId);
        if (result.kind === 'skill_not_assigned') return fieldError('skills', 'skill_not_assigned');
        return ok({ workerId: worker.id, ...result.estimates });
      }),
  );
}
