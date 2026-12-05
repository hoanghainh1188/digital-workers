import { ALERT_KIND_TEXTS, type AlertMetrics, actorMay, alertSentence } from '@dw/core';
import {
  type CompanyTx,
  memberNames,
  recordAudit,
  resolveWorkerAlert,
  type WorkerAlertRow,
  workerAlertById,
  workerAlertList,
} from '@dw/db';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  companyOutcome,
  denied,
  notFound,
  type Outcome,
  ok,
  rejected,
  sendFailure,
} from '../org/outcome.ts';
import type { ZodTypeProvider } from '../plugins/zod.ts';
import { companyContext } from '../tenancy/index.ts';
import { type FreshActor, workerActor } from '../workers/people.ts';
import { loadWorker } from '../workers/store.ts';
import type { OrgRouteDeps } from './departments.ts';

/**
 * Post-official alerts (change add-review-and-scanner D12, spec worker-monitoring). Seen by
 * whoever sees the worker; marked handled by Owner / Admin and the worker's own manager.
 * The view carries numbers only, never content.
 */

export const ALERT_NOTE_MAX = 500;

const idParams = z.object({ id: z.string() });
const listQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).max(100_000).default(0),
});
const resolveBody = z.object({ note: z.string().trim().max(ALERT_NOTE_MAX).optional() });

/** `names` maps member id → name, read in the caller's company (change add-review-ui D3). */
function alertView(row: WorkerAlertRow, names: Readonly<Record<string, string>>) {
  const metrics = row.metrics as AlertMetrics;
  return {
    id: row.id,
    workerId: row.workerId,
    kind: row.kind,
    title: ALERT_KIND_TEXTS[row.kind],
    sentence: alertSentence(row.kind, metrics),
    metrics,
    day: row.day,
    createdAt: row.createdAt.toISOString(),
    resolvedAt: row.resolvedAt?.toISOString() ?? null,
    resolvedByMemberId: row.resolvedByMemberId,
    resolvedBy: row.resolvedByMemberId
      ? { id: row.resolvedByMemberId, name: names[row.resolvedByMemberId] ?? null }
      : null,
    note: row.resolveNote,
  };
}

type AlertView = ReturnType<typeof alertView>;

async function resolveAlert(
  tx: CompanyTx,
  actor: FreshActor,
  id: string,
  note: string | null,
): Promise<Outcome<AlertView>> {
  const alert = await workerAlertById(tx, id, { lock: true });
  const worker = alert ? await loadWorker(tx, alert.workerId) : null;
  // Someone who cannot see the worker cannot know the alert exists.
  if (!alert || !worker || !actorMay(actor, 'worker.view', worker.departmentId)) return notFound;
  if (!actorMay(actor, 'alert.resolve', worker.departmentId)) return denied('FORBIDDEN');
  const resolved = await resolveWorkerAlert(tx, alert.id, actor.memberId, note);
  if (!resolved) return rejected(409, 'alert_resolved');
  await recordAudit(tx, {
    actorMemberId: actor.memberId,
    action: 'worker_alert.resolved',
    targetType: 'worker_alert',
    targetId: alert.id,
    fields: [`kind:${alert.kind}`, `worker:${alert.workerId}`],
  });
  return ok(alertView(resolved, await memberNames(tx, [actor.memberId])));
}

export function registerWorkerAlertRoutes(app: FastifyInstance, deps: OrgRouteDeps): void {
  const routes = app.withTypeProvider<ZodTypeProvider>();
  const { guards, database } = deps;

  async function run<T>(
    request: FastifyRequest,
    reply: FastifyReply,
    target: { type: 'worker' | 'worker_alert'; id: string },
    fn: (tx: CompanyTx, actor: FreshActor) => Promise<Outcome<T>>,
  ) {
    const { member } = companyContext(request);
    if (!z.uuid().safeParse(target.id).success) {
      return guards.notFound(request, reply, target.type, target.id);
    }
    const outcome = await companyOutcome(database, member.companyId, async (tx) => {
      const actor = await workerActor(tx, member);
      return actor ? fn(tx, actor) : denied('FORBIDDEN');
    });
    if (!outcome.ok) return sendFailure(request, reply, deps, outcome, target);
    return reply.status(200).send(outcome.value);
  }

  routes.get(
    '/api/workers/:id/alerts',
    { preHandler: guards.requireCompany, schema: { params: idParams, querystring: listQuery } },
    async (request, reply) =>
      run(request, reply, { type: 'worker', id: request.params.id }, async (tx, actor) => {
        const worker = await loadWorker(tx, request.params.id);
        if (!worker || !actorMay(actor, 'worker.view', worker.departmentId)) return notFound;
        const rows = await workerAlertList(tx, worker.id, request.query);
        const resolvers = rows.flatMap((row) =>
          row.resolvedByMemberId ? [row.resolvedByMemberId] : [],
        );
        const names = await memberNames(tx, [...new Set(resolvers)]);
        return ok({
          alerts: rows.map((row) => alertView(row, names)),
          limit: request.query.limit,
          offset: request.query.offset,
        });
      }),
  );

  routes.post(
    '/api/worker-alerts/:id/resolve',
    {
      preHandler: guards.requirePermission('alert.resolve'),
      schema: { params: idParams, body: resolveBody },
    },
    async (request, reply) =>
      run(request, reply, { type: 'worker_alert', id: request.params.id }, (tx, actor) =>
        resolveAlert(tx, actor, request.params.id, request.body?.note || null),
      ),
  );
}
