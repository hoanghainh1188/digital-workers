import { CONNECTORS } from '@dw/connectors';
import { type Database, withCompany } from '@dw/db';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  type ConnectorDeps,
  knownConnector,
  listConnectors,
  putConnection,
  removeConnection,
  verifyConnection,
} from '../connectors/connections.ts';
import { deleteWorkerGrant, putWorkerGrant, workerGrantList } from '../connectors/grants.ts';
import {
  addConnectorResource,
  connectorResourceOptions,
  listConnectorResources,
  removeConnectorResource,
} from '../connectors/resources.ts';
import { companyOutcome, type Outcome, sendFailure } from '../org/outcome.ts';
import type { ZodTypeProvider } from '../plugins/zod.ts';
import { sendOutcomeValue } from '../reviews/http.ts';
import { type AuditWriter, companyContext, type Guards } from '../tenancy/index.ts';

/**
 * Connectors and worker grants (change add-connector-google-sheets design D12). Credentials
 * come in once, in the PUT body, and never go out: the request body is never logged and
 * validation errors name fields only.
 */

export interface ConnectorRouteDeps {
  readonly database: Database;
  readonly guards: Guards;
  readonly audit: AuditWriter;
  readonly connectorsConfig: Omit<ConnectorDeps, 'database'>;
}

const keyParams = z.object({ key: z.string().max(64) });
const resourceParams = z.object({ key: z.string().max(64), id: z.string() });
const workerParams = z.object({ id: z.string() });
const grantParams = z.object({ id: z.string(), resourceId: z.string() });
/** The pasted key file as text: each connector parses it with its own schema. */
const credentialsBody = z.strictObject({ credentials: z.string().min(1).max(20_000) });
const linkBody = z.strictObject({ link: z.string().trim().min(1).max(2_000) });
/** A form resource (email filter): the connector's own schema checks `config` (D5). */
const formBody = z.strictObject({
  name: z.string().trim().min(1).max(100),
  config: z.record(z.string(), z.unknown()),
});
const resourceBody = z.union([linkBody, formBody]);
const levelBody = z.strictObject({ level: z.enum(['read', 'draft', 'write']) });

type Failure = Exclude<Outcome<unknown>, { ok: true }>;

export function registerConnectorRoutes(app: FastifyInstance, deps: ConnectorRouteDeps): void {
  const routes = app.withTypeProvider<ZodTypeProvider>();
  const { guards } = deps;
  const service: ConnectorDeps = { database: deps.database, ...deps.connectorsConfig };
  const manage = { preHandler: guards.requirePermission('connector.manage') };
  const isUuid = (id: string) => z.uuid().safeParse(id).success;

  /** Rule failures carry the sentence the user sees as their message. */
  const fail = (
    request: FastifyRequest,
    reply: FastifyReply,
    failure: Failure,
    target: { type: string; id: string },
  ) => {
    if (failure.kind === 'rejected' && isMessage(failure.details)) {
      const { message, ...details } = failure.details;
      return reply.status(failure.status).send({
        error: { code: failure.code, message, ...(Object.keys(details).length ? { details } : {}) },
      });
    }
    return sendFailure(request, reply, deps, failure, target);
  };

  const send = <T>(
    request: FastifyRequest,
    reply: FastifyReply,
    outcome: Outcome<T>,
    target: { type: string; id: string },
    status = 200,
  ) =>
    outcome.ok
      ? outcome.value === null
        ? reply.status(204).send()
        : sendOutcomeValue(reply, outcome.value, status)
      : fail(request, reply, outcome, target);

  routes.get('/api/connectors', manage, async (request, reply) => {
    const { member } = companyContext(request);
    return reply.send({ connectors: await listConnectors(service, member, CONNECTORS) });
  });

  routes.put(
    '/api/connectors/:key',
    // The body is the secret: never logged, even on a failed request (design D12).
    { ...manage, logLevel: 'warn', schema: { params: keyParams, body: credentialsBody } },
    async (request, reply) => {
      const { member } = companyContext(request);
      const target = { type: 'connector', id: request.params.key };
      const connector = knownConnector(request.params.key);
      if (!connector.ok) return fail(request, reply, connector, target);
      const outcome = await putConnection(
        service,
        member,
        connector.value,
        request.body.credentials,
      );
      return send(request, reply, outcome, target);
    },
  );

  routes.post(
    '/api/connectors/:key/verify',
    { ...manage, schema: { params: keyParams } },
    async (request, reply) => {
      const { member } = companyContext(request);
      const target = { type: 'connector', id: request.params.key };
      const connector = knownConnector(request.params.key);
      if (!connector.ok) return fail(request, reply, connector, target);
      return send(request, reply, await verifyConnection(service, member, connector.value), target);
    },
  );

  routes.delete(
    '/api/connectors/:key',
    { ...manage, schema: { params: keyParams } },
    async (request, reply) => {
      const { member } = companyContext(request);
      const target = { type: 'connector', id: request.params.key };
      const connector = knownConnector(request.params.key);
      if (!connector.ok) return fail(request, reply, connector, target);
      return send(request, reply, await removeConnection(service, member, connector.value), target);
    },
  );

  routes.get(
    '/api/connectors/:key/resources',
    { ...manage, schema: { params: keyParams } },
    async (request, reply) => {
      const { member } = companyContext(request);
      const target = { type: 'connector', id: request.params.key };
      const connector = knownConnector(request.params.key);
      if (!connector.ok) return fail(request, reply, connector, target);
      return reply.send({
        resources: await listConnectorResources(service, member, connector.value),
      });
    },
  );

  routes.post(
    '/api/connectors/:key/resources',
    { ...manage, schema: { params: keyParams, body: resourceBody } },
    async (request, reply) => {
      const { member } = companyContext(request);
      const target = { type: 'connector', id: request.params.key };
      const connector = knownConnector(request.params.key);
      if (!connector.ok) return fail(request, reply, connector, target);
      const outcome = await addConnectorResource(service, member, connector.value, request.body);
      return send(request, reply, outcome, target, 201);
    },
  );

  routes.get(
    '/api/connectors/:key/resource-options',
    { ...manage, schema: { params: keyParams } },
    async (request, reply) => {
      const { member } = companyContext(request);
      const target = { type: 'connector', id: request.params.key };
      const connector = knownConnector(request.params.key);
      if (!connector.ok) return fail(request, reply, connector, target);
      const outcome = await connectorResourceOptions(service, member, connector.value);
      return send(request, reply, outcome, target);
    },
  );

  routes.delete(
    '/api/connectors/:key/resources/:id',
    { ...manage, schema: { params: resourceParams } },
    async (request, reply) => {
      const { member } = companyContext(request);
      const { key, id } = request.params;
      const target = { type: 'connector_resource', id };
      const connector = knownConnector(key);
      if (!connector.ok) return fail(request, reply, connector, target);
      if (!isUuid(id)) return guards.notFound(request, reply, target.type, id);
      return send(
        request,
        reply,
        await removeConnectorResource(service, member, connector.value, id),
        target,
      );
    },
  );

  // ── Worker grants (spec worker-grants) ───────────────────────────────────────
  routes.get(
    '/api/workers/:id/grants',
    { preHandler: guards.requirePermission('worker.view'), schema: { params: workerParams } },
    async (request, reply) => {
      const { member } = companyContext(request);
      const { id } = request.params;
      const target = { type: 'worker', id };
      if (!isUuid(id)) return guards.notFound(request, reply, 'worker', id);
      const outcome = await withCompany(deps.database, member.companyId, (tx) =>
        workerGrantList(tx, member, id),
      );
      return send(request, reply, outcome, target);
    },
  );

  routes.put(
    '/api/workers/:id/grants/:resourceId',
    {
      preHandler: guards.requirePermission('grant.manage'),
      schema: { params: grantParams, body: levelBody },
    },
    async (request, reply) => {
      const { member } = companyContext(request);
      const { id, resourceId } = request.params;
      const target = { type: 'worker', id };
      if (!isUuid(id) || !isUuid(resourceId)) {
        return guards.notFound(request, reply, 'worker', id);
      }
      const outcome = await companyOutcome(deps.database, member.companyId, (tx) =>
        putWorkerGrant(tx, member, { workerId: id, resourceId, level: request.body.level }),
      );
      return send(request, reply, outcome, target);
    },
  );

  routes.delete(
    '/api/workers/:id/grants/:resourceId',
    { preHandler: guards.requirePermission('grant.manage'), schema: { params: grantParams } },
    async (request, reply) => {
      const { member } = companyContext(request);
      const { id, resourceId } = request.params;
      const target = { type: 'worker', id };
      if (!isUuid(id) || !isUuid(resourceId)) {
        return guards.notFound(request, reply, 'worker', id);
      }
      const outcome = await companyOutcome(deps.database, member.companyId, (tx) =>
        deleteWorkerGrant(tx, member, { workerId: id, resourceId }),
      );
      return send(request, reply, outcome, target);
    },
  );
}

function isMessage(details: unknown): details is { message: string } & Record<string, unknown> {
  return (
    typeof details === 'object' &&
    details !== null &&
    typeof (details as { message?: unknown }).message === 'string'
  );
}
