import { readBalance } from '@dw/billing';
import type { CompanyTx } from '@dw/db';
import type { SkillBuilderJob, SkillBuilderQueue } from '@dw/db/queue';
import { MAX_SKILL_MD_BYTES, MAX_ZIP_BYTES } from '@dw/skills';
import type { FastifyError, FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { companyOutcome, type Outcome, sendFailure } from '../org/outcome.ts';
import { perKeyLimit, type RequestLimit } from '../plugins/request-guards.ts';
import type { ZodTypeProvider } from '../plugins/zod.ts';
import {
  BUILDER_ERRORS,
  type Caller,
  type Command,
  changeTestData,
  command,
  discardSession,
  editDraft,
  getSession,
  openCreateSession,
  openEditSession,
  putFile,
  removeFile,
  type SkillBuilderLimits,
  saveSession,
} from '../skill-builder/service.ts';
import { skillWriteError } from '../skills/index.ts';
import { companyContext, sendError } from '../tenancy/index.ts';
import type { OrgRouteDeps } from './departments.ts';

export type SkillBuilderRouteDeps = OrgRouteDeps & {
  readonly skillBuilder: {
    /** pg-boss in production, a recording queue in tests. */
    readonly queue: SkillBuilderQueue;
    readonly limits: SkillBuilderLimits;
    /** Commands that start a model call, per member (D11): 30 per minute. */
    readonly commandLimit: RequestLimit;
    readonly now?: () => Date;
  };
};

const STORY_MAX = 20_000;
const ANSWER_MAX = 4_000;

const idParams = z.object({ id: z.string() });
const fileParams = z.object({ id: z.string(), '*': z.string().min(1).max(200) });
const dataParams = z.object({ id: z.string(), dataId: z.string().min(1).max(64) });
const openInput = z.union([
  z.strictObject({ story: z.string().trim().min(1).max(STORY_MAX) }),
  z.strictObject({ skillId: z.uuid() }),
]);
const messageInput = z.strictObject({
  text: z.string().trim().min(1).max(ANSWER_MAX),
  clientMessageId: z.string().min(1).max(64),
});
const draftInput = z.strictObject({
  skillMd: z.string().min(1).max(MAX_SKILL_MD_BYTES),
  revision: z.number().int().min(0),
});
const testDataInput = z.strictObject({
  label: z.string().trim().min(1).max(80),
  input: z.string().min(1).max(2_000),
  toolData: z.string().max(6_000),
});
const trialInput = z.strictObject({ testDataId: z.string().min(1).max(64) });
const saveInput = z.strictObject({ revision: z.number().int().min(0) });

const RAW_TYPES = ['application/octet-stream'];
const toBytes = (body: unknown): Uint8Array =>
  Buffer.isBuffer(body)
    ? new Uint8Array(body.buffer, body.byteOffset, body.byteLength)
    : new Uint8Array(0);

/**
 * Skill builder (change add-skill-builder-vi D11, spec skill-builder). Any member who may edit
 * skills uses it; a session is the caller's own and "not found" for anybody else, Owner and
 * other companies included. The model is only reached through the queued runner job.
 */
export function registerSkillBuilderRoutes(
  app: FastifyInstance,
  deps: SkillBuilderRouteDeps,
): void {
  const { guards, database, skillBuilder } = deps;
  const now = skillBuilder.now ?? (() => new Date());
  const isUuid = (id: string) => z.uuid().safeParse(id).success;
  const commandLimit = perKeyLimit(
    skillBuilder.commandLimit,
    (request) => request.ctx?.member?.memberId ?? request.ip,
  );
  const preHandler = guards.requirePermission('skill.edit');

  const callerOf = (request: FastifyRequest): Caller => {
    const { member } = companyContext(request);
    return { companyId: member.companyId, memberId: member.memberId };
  };

  async function run<T>(
    request: FastifyRequest,
    reply: FastifyReply,
    id: string,
    fn: (tx: CompanyTx, caller: Caller) => Promise<Outcome<T>>,
    status = 200,
  ): Promise<{ value: T } | null> {
    if (id !== 'new' && !isUuid(id)) {
      await guards.notFound(request, reply, 'skill_builder_session', id);
      return null;
    }
    const caller = callerOf(request);
    const outcome = await companyOutcome(
      database,
      caller.companyId,
      (tx) => fn(tx, caller),
      skillWriteError,
    );
    if (!outcome.ok) {
      await sendFailure(request, reply, deps, outcome, { type: 'skill_builder_session', id });
      return null;
    }
    reply.status(status);
    return { value: outcome.value };
  }

  async function respond<T>(
    request: FastifyRequest,
    reply: FastifyReply,
    id: string,
    fn: (tx: CompanyTx, caller: Caller) => Promise<Outcome<T>>,
    status = 200,
  ) {
    const result = await run(request, reply, id, fn, status);
    if (!result) return reply;
    return status === 204 ? reply.send() : reply.send(result.value);
  }

  /** Reserves the session, then queues the job after the commit (D4). */
  async function queue(request: FastifyRequest, reply: FastifyReply, id: string, input: Command) {
    const result = await run(
      request,
      reply,
      id,
      (tx, caller) => command(tx, caller, id, input, skillBuilder.limits, now()),
      202,
    );
    if (!result) return reply;
    const job: SkillBuilderJob | null = result.value.job;
    if (job) await skillBuilder.queue.send(job);
    return reply.send({ status: 'queued' });
  }

  app.register(async (scope) => {
    const routes = scope.withTypeProvider<ZodTypeProvider>();

    routes.post(
      '/api/skill-builder/sessions',
      { preHandler, schema: { body: openInput } },
      async (request, reply) => {
        const caller = callerOf(request);
        const body = request.body;
        if ('skillId' in body && !isUuid(body.skillId)) {
          return guards.notFound(request, reply, 'skill', body.skillId);
        }
        // Opening needs credit (spec "Hết credit"), even though nothing is charged yet.
        if ((await readBalance(database, caller.companyId)) <= 0) {
          return sendError(
            reply,
            402,
            BUILDER_ERRORS.creditExhausted,
            BUILDER_ERRORS.creditExhausted,
          );
        }
        const outcome = await companyOutcome(database, caller.companyId, (tx) =>
          'story' in body
            ? openCreateSession(tx, caller, body.story, skillBuilder.limits, now())
            : openEditSession(tx, caller, body.skillId, skillBuilder.limits, now()),
        );
        if (!outcome.ok) {
          const target =
            'skillId' in body
              ? { type: 'skill', id: body.skillId }
              : { type: 'skill_builder_session', id: 'new' };
          return sendFailure(request, reply, deps, outcome, target);
        }
        return reply.status(201).send(outcome.value);
      },
    );

    routes.get(
      '/api/skill-builder/sessions/:id',
      { preHandler, schema: { params: idParams } },
      async (request, reply) =>
        respond(request, reply, request.params.id, (tx, caller) =>
          getSession(tx, caller, request.params.id, skillBuilder.limits, now()),
        ),
    );

    routes.delete(
      '/api/skill-builder/sessions/:id',
      { preHandler, schema: { params: idParams } },
      async (request, reply) =>
        respond(
          request,
          reply,
          request.params.id,
          (tx, caller) => discardSession(tx, caller, request.params.id),
          204,
        ),
    );

    routes.post(
      '/api/skill-builder/sessions/:id/start',
      { preHandler: [preHandler, commandLimit], schema: { params: idParams } },
      async (request, reply) => queue(request, reply, request.params.id, { kind: 'start' }),
    );

    routes.post(
      '/api/skill-builder/sessions/:id/messages',
      { preHandler: [preHandler, commandLimit], schema: { params: idParams, body: messageInput } },
      async (request, reply) =>
        queue(request, reply, request.params.id, { kind: 'answer', ...request.body }),
    );

    routes.post(
      '/api/skill-builder/sessions/:id/write-now',
      { preHandler: [preHandler, commandLimit], schema: { params: idParams } },
      async (request, reply) => queue(request, reply, request.params.id, { kind: 'write_now' }),
    );

    routes.post(
      '/api/skill-builder/sessions/:id/test-data/generate',
      { preHandler: [preHandler, commandLimit], schema: { params: idParams } },
      async (request, reply) => queue(request, reply, request.params.id, { kind: 'test_data' }),
    );

    routes.post(
      '/api/skill-builder/sessions/:id/trials',
      { preHandler: [preHandler, commandLimit], schema: { params: idParams, body: trialInput } },
      async (request, reply) =>
        queue(request, reply, request.params.id, {
          kind: 'trial',
          testDataId: request.body.testDataId,
        }),
    );

    routes.put(
      '/api/skill-builder/sessions/:id/draft',
      { preHandler, schema: { params: idParams, body: draftInput } },
      async (request, reply) =>
        respond(request, reply, request.params.id, (tx, caller) =>
          editDraft(tx, caller, request.params.id, request.body, now()),
        ),
    );

    routes.post(
      '/api/skill-builder/sessions/:id/test-data',
      { preHandler, schema: { params: idParams, body: testDataInput } },
      async (request, reply) =>
        respond(
          request,
          reply,
          request.params.id,
          (tx, caller) =>
            changeTestData(
              tx,
              caller,
              request.params.id,
              { kind: 'add', set: request.body },
              now(),
            ),
          201,
        ),
    );

    routes.put(
      '/api/skill-builder/sessions/:id/test-data/:dataId',
      { preHandler, schema: { params: dataParams, body: testDataInput } },
      async (request, reply) =>
        respond(request, reply, request.params.id, (tx, caller) =>
          changeTestData(
            tx,
            caller,
            request.params.id,
            { kind: 'update', dataId: request.params.dataId, set: request.body },
            now(),
          ),
        ),
    );

    routes.delete(
      '/api/skill-builder/sessions/:id/test-data/:dataId',
      { preHandler, schema: { params: dataParams } },
      async (request, reply) =>
        respond(request, reply, request.params.id, (tx, caller) =>
          changeTestData(
            tx,
            caller,
            request.params.id,
            { kind: 'remove', dataId: request.params.dataId },
            now(),
          ),
        ),
    );

    routes.post(
      '/api/skill-builder/sessions/:id/save',
      { preHandler, schema: { params: idParams, body: saveInput } },
      async (request, reply) => {
        const result = await run(request, reply, request.params.id, (tx, caller) =>
          saveSession(tx, caller, request.params.id, request.body.revision, now()),
        );
        if (!result) return reply;
        return reply.status(result.value.mode === 'create' ? 201 : 200).send(result.value);
      },
    );
  });

  // ── Raw file bodies, like PUT /api/skills/:id/draft/files/* (D11) ──────────
  app.register(async (scope) => {
    const routes = scope.withTypeProvider<ZodTypeProvider>();
    scope.addContentTypeParser(
      RAW_TYPES,
      { parseAs: 'buffer', bodyLimit: MAX_ZIP_BYTES },
      (_request, body, done) => done(null, body),
    );
    scope.setErrorHandler<FastifyError>((error, _request, reply) => {
      if (error.code === 'FST_ERR_CTP_BODY_TOO_LARGE') {
        return reply.status(413).send({
          error: {
            code: 'PACKAGE_TOO_LARGE',
            message: 'PACKAGE_TOO_LARGE',
            details: { max: MAX_ZIP_BYTES },
          },
        });
      }
      throw error;
    });

    routes.put(
      '/api/skill-builder/sessions/:id/files/*',
      { bodyLimit: MAX_ZIP_BYTES, preHandler, schema: { params: fileParams } },
      async (request, reply) =>
        respond(request, reply, request.params.id, (tx, caller) =>
          putFile(
            tx,
            caller,
            request.params.id,
            { path: request.params['*'], bytes: toBytes(request.body) },
            now(),
          ),
        ),
    );

    routes.delete(
      '/api/skill-builder/sessions/:id/files/*',
      { preHandler, schema: { params: fileParams } },
      async (request, reply) =>
        respond(
          request,
          reply,
          request.params.id,
          (tx, caller) => removeFile(tx, caller, request.params.id, request.params['*'], now()),
          204,
        ),
    );
  });
}
