import type { CompanyTx } from '@dw/db';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { companyOutcome, type Outcome, sendFailure } from '../org/outcome.ts';
import type { ZodTypeProvider } from '../plugins/zod.ts';
import {
  addSchedule,
  listWorkerRuns,
  listWorkerSchedules,
  patchSchedule,
  removeSchedule,
  scheduleContentSchema,
  schedulePatchSchema,
} from '../schedules/service.ts';
import { companyContext } from '../tenancy/index.ts';
import type { OrgRouteDeps } from './departments.ts';

const workerParams = z.object({ id: z.string() });
const scheduleParams = z.object({ id: z.string(), scheduleId: z.string().max(80) });
const runsQuery = z.object({ limit: z.coerce.number().int().min(1).max(50).default(10) });

/**
 * Worker schedules (change add-schedules D10). Everything goes through withCompany: another
 * company's worker or schedule is 404; a missing permission is 403 + AuditEvent.
 */
export function registerScheduleRoutes(app: FastifyInstance, deps: OrgRouteDeps): void {
  const routes = app.withTypeProvider<ZodTypeProvider>();
  const { guards, database } = deps;
  const isUuid = (id: string) => z.uuid().safeParse(id).success;

  async function run<T>(
    request: FastifyRequest,
    reply: FastifyReply,
    workerId: string,
    fn: (tx: CompanyTx, member: { memberId: string; companyId: string }) => Promise<Outcome<T>>,
    status = 200,
  ) {
    const { member } = companyContext(request);
    if (!isUuid(workerId)) return guards.notFound(request, reply, 'worker', workerId);
    const outcome = await companyOutcome(database, member.companyId, (tx) => fn(tx, member));
    if (!outcome.ok)
      return sendFailure(request, reply, deps, outcome, { type: 'worker', id: workerId });
    return reply.status(status).send(outcome.value);
  }

  routes.get(
    '/api/workers/:id/schedules',
    { preHandler: guards.requireCompany, schema: { params: workerParams } },
    (request, reply) =>
      run(request, reply, request.params.id, (tx, member) =>
        listWorkerSchedules(tx, member, request.params.id),
      ),
  );

  routes.post(
    '/api/workers/:id/schedules',
    {
      preHandler: guards.requireCompany,
      schema: { params: workerParams, body: scheduleContentSchema },
    },
    (request, reply) =>
      run(
        request,
        reply,
        request.params.id,
        (tx, member) => addSchedule(tx, member, request.params.id, request.body),
        201,
      ),
  );

  routes.patch(
    '/api/workers/:id/schedules/:scheduleId',
    {
      preHandler: guards.requireCompany,
      schema: { params: scheduleParams, body: schedulePatchSchema },
    },
    (request, reply) =>
      run(request, reply, request.params.id, (tx, member) =>
        patchSchedule(tx, member, request.params.id, request.params.scheduleId, request.body),
      ),
  );

  routes.delete(
    '/api/workers/:id/schedules/:scheduleId',
    { preHandler: guards.requireCompany, schema: { params: scheduleParams } },
    (request, reply) =>
      run(request, reply, request.params.id, (tx, member) =>
        removeSchedule(tx, member, request.params.id, request.params.scheduleId),
      ),
  );

  routes.get(
    '/api/workers/:id/schedule-runs',
    { preHandler: guards.requireCompany, schema: { params: workerParams, querystring: runsQuery } },
    (request, reply) =>
      run(request, reply, request.params.id, (tx, member) =>
        listWorkerRuns(tx, member, request.params.id, request.query.limit),
      ),
  );
}
