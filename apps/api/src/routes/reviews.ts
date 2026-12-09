import {
  actorMay,
  countBySeverity,
  quickApprove,
  REVIEW_KINDS,
  REVIEW_NOTE_MAX,
  REVIEW_REJECT_REASON_MAX,
  REVIEW_STATUSES,
  RISK_LEVELS,
  SCRIPT_INPUT_MAX_BYTES,
  SCRIPT_INPUT_MAX_FILES,
  SCRIPT_REQUEST_MAX_CHARS,
} from '@dw/core';
import { type CompanyTx, listReviews, type ReviewListItem } from '@dw/db';
import type { FastifyError, FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { companyOutcome, denied, notFound, type Outcome, ok, sendFailure } from '../org/outcome.ts';
import type { ZodTypeProvider } from '../plugins/zod.ts';
import { sendOutcomeValue } from '../reviews/http.ts';
import { approveReview, rejectReview, rescan, reviewDetail } from '../reviews/service.ts';
import {
  listScripts,
  readScript,
  removeTrialFile,
  saveTrialFile,
  startTrial,
  stopTrial,
  type TrialDeps,
  trialAvailable,
} from '../reviews/trials.ts';
import { companyContext } from '../tenancy/index.ts';
import { type FreshActor, workerActor } from '../workers/people.ts';
import { loadWorker } from '../workers/store.ts';
import type { OrgRouteDeps } from './departments.ts';

/** Reviews (change add-review-and-scanner D6, D7, D10). API only; the screen is change 11b. */

const idParams = z.object({ id: z.string() });

const listQuery = z.object({
  status: z.enum([...REVIEW_STATUSES, 'decided']).optional(),
  kind: z.enum(REVIEW_KINDS).optional(),
  workerId: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).max(100_000).default(0),
});

const workerReviewsQuery = listQuery.omit({ workerId: true });

const approveBody = z.object({
  scanRevision: z.number().int().min(0),
  risk: z.enum(RISK_LEVELS).optional(),
  note: z.string().max(REVIEW_NOTE_MAX).optional(),
  acknowledged: z.array(z.string().max(64)).max(500).optional(),
});

const scriptParams = z.object({ id: z.string(), '*': z.string().min(1).max(200) });
const trialFileParams = z.object({ id: z.string(), filename: z.string().min(1).max(100) });
const runParams = z.object({ id: z.string(), runId: z.string() });
const trialBody = z.strictObject({
  script: z.string().min(1).max(200),
  request: z.string().max(SCRIPT_REQUEST_MAX_CHARS).optional(),
  inputs: z.array(z.string().min(1).max(100)).max(SCRIPT_INPUT_MAX_FILES).default([]),
  scanRevision: z.number().int().min(0),
});
const RAW_TYPES = ['application/octet-stream'];

/** Trial runs of skill scripts (change add-skill-scripts D8). */
export type ReviewRouteDeps = OrgRouteDeps & { readonly reviewScripts: TrialDeps };

const rejectBody = z.object({
  reason: z.string().trim().min(1).max(REVIEW_REJECT_REASON_MAX),
});

/** A list row: kind, subject, levels, counts per severity, requester (spec "Ai xem Review"). */
function listView(item: ReviewListItem) {
  const { review } = item;
  return {
    id: review.id,
    kind: review.kind,
    status: review.status,
    risk: review.risk,
    finalRisk: review.finalRisk,
    decisionMode: review.decisionMode,
    rejectReason: review.rejectReason,
    quickApprove: quickApprove(review.risk),
    counts: review.findings ? countBySeverity(review.findings) : null,
    worker: review.workerId ? { id: review.workerId, name: item.workerName } : null,
    skill: review.skillId ? { id: review.skillId, title: item.skillTitle } : null,
    skillVersionId: review.skillVersionId,
    resourceId: review.resourceId,
    resource: review.resourceId
      ? {
          id: review.resourceId,
          title: item.resourceTitle,
          connector: review.subject.connector ?? null,
        }
      : null,
    subject: review.subject,
    hasScripts: item.hasScripts,
    requestedBy: { id: review.requestedByMemberId, name: item.requestedByName },
    decidedBy: review.decidedByMemberId
      ? { id: review.decidedByMemberId, name: item.decidedByName }
      : null,
    createdAt: review.createdAt.toISOString(),
    decidedAt: review.decidedAt?.toISOString() ?? null,
  };
}

type ListQuery = z.infer<typeof listQuery>;

async function reviewList(tx: CompanyTx, actor: FreshActor, query: ListQuery) {
  const { items, total } = await listReviews(tx, actor, {
    limit: query.limit,
    offset: query.offset,
    ...(query.status ? { status: query.status } : {}),
    ...(query.kind ? { kind: query.kind } : {}),
    ...(query.workerId ? { workerId: query.workerId } : {}),
  });
  return { reviews: items.map(listView), total, limit: query.limit, offset: query.offset };
}

export function registerReviewRoutes(app: FastifyInstance, deps: ReviewRouteDeps): void {
  const routes = app.withTypeProvider<ZodTypeProvider>();
  const { guards, database } = deps;
  const isUuid = (id: string) => z.uuid().safeParse(id).success;
  const detailOptions = { trialAvailable: trialAvailable(deps.reviewScripts) };

  async function run<T>(
    request: FastifyRequest,
    reply: FastifyReply,
    target: { type: 'review' | 'worker'; id: string },
    fn: (tx: CompanyTx, actor: FreshActor) => Promise<Outcome<T>>,
    status = 200,
  ) {
    const { member } = companyContext(request);
    if (target.id !== 'list' && !isUuid(target.id)) {
      return guards.notFound(request, reply, target.type, target.id);
    }
    const outcome = await companyOutcome(database, member.companyId, async (tx) => {
      const actor = await workerActor(tx, member);
      return actor ? fn(tx, actor) : denied('FORBIDDEN');
    });
    if (!outcome.ok) return sendFailure(request, reply, deps, outcome, target);
    return sendOutcomeValue(reply, outcome.value, status);
  }

  routes.get(
    '/api/reviews',
    { preHandler: guards.requireCompany, schema: { querystring: listQuery } },
    async (request, reply) =>
      run(request, reply, { type: 'review', id: 'list' }, async (tx, actor) =>
        ok(await reviewList(tx, actor, request.query)),
      ),
  );

  routes.get(
    '/api/reviews/:id',
    { preHandler: guards.requireCompany, schema: { params: idParams } },
    async (request, reply) =>
      run(request, reply, { type: 'review', id: request.params.id }, (tx, actor) =>
        reviewDetail(tx, actor, request.params.id, detailOptions),
      ),
  );

  routes.post(
    '/api/reviews/:id/approve',
    {
      preHandler: guards.requirePermission('review.decide'),
      schema: { params: idParams, body: approveBody },
    },
    async (request, reply) =>
      run(request, reply, { type: 'review', id: request.params.id }, (tx, actor) =>
        approveReview(tx, actor, request.params.id, request.body, detailOptions),
      ),
  );

  routes.post(
    '/api/reviews/:id/reject',
    {
      preHandler: guards.requirePermission('review.decide'),
      schema: { params: idParams, body: rejectBody },
    },
    async (request, reply) =>
      run(request, reply, { type: 'review', id: request.params.id }, (tx, actor) =>
        rejectReview(tx, actor, request.params.id, request.body.reason, detailOptions),
      ),
  );

  routes.post(
    '/api/reviews/:id/rescan',
    { preHandler: guards.requirePermission('review.decide'), schema: { params: idParams } },
    async (request, reply) =>
      run(request, reply, { type: 'review', id: request.params.id }, (tx, actor) =>
        rescan(tx, actor, request.params.id, detailOptions),
      ),
  );

  // ── Scripts and trial runs (change add-skill-scripts D8) ───────────────────
  routes.get(
    '/api/reviews/:id/scripts',
    { preHandler: guards.requireCompany, schema: { params: idParams } },
    async (request, reply) =>
      run(request, reply, { type: 'review', id: request.params.id }, (tx, actor) =>
        listScripts(tx, actor, request.params.id),
      ),
  );

  routes.get(
    '/api/reviews/:id/scripts/*',
    { preHandler: guards.requireCompany, schema: { params: scriptParams } },
    async (request, reply) =>
      run(request, reply, { type: 'review', id: request.params.id }, (tx, actor) =>
        readScript(tx, actor, request.params.id, request.params['*']),
      ),
  );

  routes.delete(
    '/api/reviews/:id/trial-files/:filename',
    {
      preHandler: guards.requirePermission('review.decide'),
      schema: { params: trialFileParams },
    },
    async (request, reply) =>
      run(
        request,
        reply,
        { type: 'review', id: request.params.id },
        (tx, actor) => removeTrialFile(tx, actor, request.params.id, request.params.filename),
        204,
      ),
  );

  routes.post(
    '/api/reviews/:id/trial-runs',
    {
      preHandler: guards.requirePermission('review.decide'),
      schema: { params: idParams, body: trialBody },
    },
    async (request, reply) => {
      const { member } = companyContext(request);
      return run(
        request,
        reply,
        { type: 'review', id: request.params.id },
        (tx, actor) =>
          startTrial(
            tx,
            actor,
            member.companyId,
            request.params.id,
            request.body,
            deps.reviewScripts,
          ),
        202,
      );
    },
  );

  routes.post(
    '/api/reviews/:id/trial-runs/:runId/stop',
    { preHandler: guards.requirePermission('review.decide'), schema: { params: runParams } },
    async (request, reply) => {
      if (!isUuid(request.params.runId)) {
        return guards.notFound(request, reply, 'review', request.params.id);
      }
      return run(request, reply, { type: 'review', id: request.params.id }, (tx, actor) =>
        stopTrial(tx, actor, request.params.id, request.params.runId),
      );
    },
  );

  // Raw fake-file bodies, like PUT /api/skills/:id/draft/files/* (change 14).
  app.register(async (scope) => {
    const raw = scope.withTypeProvider<ZodTypeProvider>();
    scope.addContentTypeParser(
      RAW_TYPES,
      { parseAs: 'buffer', bodyLimit: SCRIPT_INPUT_MAX_BYTES },
      (_request, body, done) => done(null, body),
    );
    scope.setErrorHandler<FastifyError>((error, _request, reply) => {
      if (error.code === 'FST_ERR_CTP_BODY_TOO_LARGE') {
        return reply.status(422).send({
          error: {
            code: 'trial_files_too_large',
            message: 'trial_files_too_large',
            details: { maxFiles: SCRIPT_INPUT_MAX_FILES, maxBytes: SCRIPT_INPUT_MAX_BYTES },
          },
        });
      }
      throw error;
    });
    raw.put(
      '/api/reviews/:id/trial-files/:filename',
      {
        bodyLimit: SCRIPT_INPUT_MAX_BYTES,
        preHandler: guards.requirePermission('review.decide'),
        schema: { params: trialFileParams },
      },
      async (request, reply) => {
        const body = request.body;
        const bytes = Buffer.isBuffer(body) ? new Uint8Array(body) : new Uint8Array();
        return run(request, reply, { type: 'review', id: request.params.id }, (tx, actor) =>
          saveTrialFile(tx, actor, request.params.id, request.params.filename, bytes),
        );
      },
    );
  });

  routes.get(
    '/api/workers/:id/reviews',
    {
      preHandler: guards.requireCompany,
      schema: { params: idParams, querystring: workerReviewsQuery },
    },
    async (request, reply) =>
      run(request, reply, { type: 'worker', id: request.params.id }, async (tx, actor) => {
        const worker = await loadWorker(tx, request.params.id);
        if (!worker || !actorMay(actor, 'worker.view', worker.departmentId)) return notFound;
        return ok(await reviewList(tx, actor, { ...request.query, workerId: worker.id }));
      }),
  );
}
