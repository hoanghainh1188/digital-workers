import { ruleInputSchema } from '@dw/core';
import { type CompanyTx, withCompany } from '@dw/db';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  approvalDetail,
  approveBody,
  countWaiting,
  decide,
  decideFailure,
  decodeCursor,
  INBOX_BOXES,
  listInbox,
  rejectBody,
} from '../approvals/inbox.ts';
import {
  createRule,
  listActions,
  listRules,
  patchRule,
  removeRule,
  rulePatchSchema,
} from '../approvals/rules.ts';
import { companyOutcome, type Outcome, sendFailure } from '../org/outcome.ts';
import { perKeyLimit } from '../plugins/request-guards.ts';
import type { ZodTypeProvider } from '../plugins/zod.ts';
import { companyContext, sendError } from '../tenancy/index.ts';
import type { OrgRouteDeps } from './departments.ts';

const workerParams = z.object({ id: z.string() });
const ruleParams = z.object({ id: z.string(), ruleId: z.string().max(80) });
const approvalParams = z.object({ id: z.string() });
const inboxQuery = z.object({
  box: z.enum(INBOX_BOXES).default('to_me'),
  cursor: z.string().max(200).optional(),
});
const actionsQuery = z.object({ workerId: z.string() });

/** 30 decisions per minute per member (design D12), with the helper web chat already uses. */
export const DECIDE_LIMIT = { max: 30, windowMs: 60_000 } as const;

/**
 * Approval rules and the approval inbox (change add-approval-inbox D12). Everything goes
 * through withCompany: another company's worker or Approval is 404.
 */
export function registerApprovalRoutes(app: FastifyInstance, deps: OrgRouteDeps): void {
  const routes = app.withTypeProvider<ZodTypeProvider>();
  const { guards, database } = deps;
  const demo = deps.approvalsConfig?.demoActions ?? false;
  const isUuid = (id: string) => z.uuid().safeParse(id).success;
  const decideLimit = perKeyLimit(
    DECIDE_LIMIT,
    (request) => request.ctx?.member?.memberId ?? request.ip,
  );

  async function ruleWrite<T>(
    request: FastifyRequest,
    reply: FastifyReply,
    workerId: string,
    fn: (tx: CompanyTx, member: { memberId: string }) => Promise<Outcome<T>>,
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
    '/api/workers/:id/approval-rules',
    { preHandler: guards.requireCompany, schema: { params: workerParams } },
    (request, reply) =>
      ruleWrite(request, reply, request.params.id, (tx, member) =>
        listRules(tx, member, request.params.id, demo),
      ),
  );

  routes.post(
    '/api/workers/:id/approval-rules',
    { preHandler: guards.requireCompany, schema: { params: workerParams, body: ruleInputSchema } },
    (request, reply) =>
      ruleWrite(
        request,
        reply,
        request.params.id,
        (tx, member) => createRule(tx, member, request.params.id, request.body, demo),
        201,
      ),
  );

  routes.patch(
    '/api/workers/:id/approval-rules/:ruleId',
    { preHandler: guards.requireCompany, schema: { params: ruleParams, body: rulePatchSchema } },
    (request, reply) =>
      ruleWrite(request, reply, request.params.id, (tx, member) =>
        patchRule(tx, member, request.params.id, request.params.ruleId, request.body, demo),
      ),
  );

  routes.delete(
    '/api/workers/:id/approval-rules/:ruleId',
    { preHandler: guards.requireCompany, schema: { params: ruleParams } },
    (request, reply) =>
      ruleWrite(request, reply, request.params.id, (tx, member) =>
        removeRule(tx, member, request.params.id, request.params.ruleId),
      ),
  );

  routes.get(
    '/api/approval-actions',
    { preHandler: guards.requireCompany, schema: { querystring: actionsQuery } },
    (request, reply) =>
      ruleWrite(request, reply, request.query.workerId, (tx, member) =>
        listActions(tx, member, request.query.workerId, demo),
      ),
  );

  routes.get(
    '/api/approvals',
    { preHandler: guards.requireCompany, schema: { querystring: inboxQuery } },
    async (request) => {
      const { member } = companyContext(request);
      return withCompany(database, member.companyId, (tx) =>
        listInbox(tx, member.memberId, request.query.box, decodeCursor(request.query.cursor)),
      );
    },
  );

  routes.get('/api/approvals/count', { preHandler: guards.requireCompany }, async (request) => {
    const { member } = companyContext(request);
    const count = await withCompany(database, member.companyId, (tx) =>
      countWaiting(tx, member.memberId),
    );
    return { count };
  });

  routes.get(
    '/api/approvals/:id',
    { preHandler: guards.requireCompany, schema: { params: approvalParams } },
    async (request, reply) => {
      const { member } = companyContext(request);
      const id = request.params.id;
      const detail = isUuid(id)
        ? await withCompany(database, member.companyId, (tx) =>
            approvalDetail(tx, member.memberId, id),
          )
        : null;
      // Unrelated, another company's, or no such id: the same 404 (0.2 #190).
      if (!detail) return guards.notFound(request, reply, 'approval', id);
      return detail;
    },
  );

  async function decided(
    request: FastifyRequest,
    reply: FastifyReply,
    id: string,
    input: {
      decision: 'approve' | 'reject';
      edited?: Record<string, unknown>;
      reason?: string;
    },
  ) {
    const { member } = companyContext(request);
    const queue = deps.approvalsConfig?.queue;
    if (!queue)
      return sendError(reply, 503, 'APPROVALS_UNAVAILABLE', 'Approvals are not configured');
    if (!isUuid(id)) return guards.notFound(request, reply, 'approval', id);
    // Not companyOutcome: a refused click must keep its AuditEvent (written by decide).
    const outcome = await withCompany(database, member.companyId, (tx) =>
      decide(
        tx,
        {
          approvalId: id,
          memberId: member.memberId,
          decision: input.decision,
          via: 'web',
          edited: input.edited ?? null,
          reason: input.reason ?? null,
        },
        queue,
      ),
    );
    if (outcome.kind === 'recorded') return { id, status: outcome.status };
    if (outcome.kind === 'not_found') return guards.notFound(request, reply, 'approval', id);
    const failure = decideFailure(outcome);
    return reply.status(failure.status).send({
      error: {
        code: failure.code,
        message: failure.code,
        ...(failure.details ? { details: failure.details } : {}),
      },
    });
  }

  routes.post(
    '/api/approvals/:id/approve',
    {
      preHandler: [guards.requireCompany, decideLimit],
      schema: { params: approvalParams, body: approveBody },
    },
    (request, reply) =>
      decided(request, reply, request.params.id, {
        decision: 'approve',
        ...(request.body.edited ? { edited: request.body.edited } : {}),
      }),
  );

  routes.post(
    '/api/approvals/:id/reject',
    {
      preHandler: [guards.requireCompany, decideLimit],
      schema: { params: approvalParams, body: rejectBody },
    },
    (request, reply) =>
      decided(request, reply, request.params.id, {
        decision: 'reject',
        ...(request.body.reason ? { reason: request.body.reason } : {}),
      }),
  );
}
