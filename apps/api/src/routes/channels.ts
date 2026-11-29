import type { SecretBox } from '@dw/crypto';
import type { Database } from '@dw/db';
import type { ChannelQueue } from '@dw/db/queue';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { createFailedLoginLimiter, type FailedLoginLimiter } from '../auth/index.ts';
import {
  type BotResult,
  checkBot,
  connectBot,
  disconnectBot,
  TELEGRAM_TOKEN,
  viewBot,
} from '../channels/bots.ts';
import { decideGroup, type GroupAction, listGroups } from '../channels/groups.ts';
import { handleTelegramUpdate, type WebhookDeps, webhookChannel } from '../channels/webhook.ts';
import type { ZodTypeProvider } from '../plugins/zod.ts';
import { type AuditWriter, companyContext, type Guards, sendError } from '../tenancy/index.ts';

/**
 * Chat channels (change add-channel-telegram): a worker's Telegram bot and its groups
 * (Owner / Admin, `channel.connect`, 0.2 #147) and the Telegram webhook (public, design D2).
 */

export interface ChannelRouteDeps {
  readonly database: Database;
  readonly guards: Guards;
  readonly audit: AuditWriter;
  readonly channelsConfig: {
    readonly secrets: SecretBox;
    readonly apiRoot: string;
    readonly publicBaseUrl: string | undefined;
    readonly queue: ChannelQueue;
    readonly webhook: WebhookDeps;
    /** Wrong-secret requests per (IP, channel): 30 / minute (0.2 #158). */
    readonly badSecretLimiter?: FailedLoginLimiter;
  };
}

const workerParams = z.object({ id: z.string() });
const groupParams = z.object({
  id: z.string(),
  groupId: z.string(),
  action: z.enum(['register', 'reject', 'unregister']),
});
const connectBody = z.strictObject({
  token: z.string().trim().regex(TELEGRAM_TOKEN, 'not a Telegram bot token'),
});
const webhookParams = z.object({ workerChannelId: z.string() });

export function registerChannelRoutes(app: FastifyInstance, deps: ChannelRouteDeps): void {
  const routes = app.withTypeProvider<ZodTypeProvider>();
  const { guards } = deps;
  const config = deps.channelsConfig;
  const isUuid = (id: string) => z.uuid().safeParse(id).success;
  const manage = { preHandler: guards.requirePermission('channel.connect') };
  const botDeps = {
    database: deps.database,
    secrets: config.secrets,
    apiRoot: config.apiRoot,
    publicBaseUrl: config.publicBaseUrl,
  };

  const send = <T>(
    request: FastifyRequest,
    reply: FastifyReply,
    workerId: string,
    result: BotResult<T> | { ok: false; status: 404 | 409; code: string },
    status = 200,
  ) => {
    if (result.ok) return reply.status(status).send(result.value);
    if (result.status === 404) return guards.notFound(request, reply, 'worker', workerId);
    return sendError(reply, result.status, result.code, result.code);
  };

  routes.get(
    '/api/workers/:id/channels/telegram',
    { ...manage, schema: { params: workerParams } },
    async (request, reply) => {
      const { member } = companyContext(request);
      const { id } = request.params;
      if (!isUuid(id)) return guards.notFound(request, reply, 'worker', id);
      const result = await viewBot(botDeps, member, id);
      return result.ok ? reply.send({ telegram: result.value }) : send(request, reply, id, result);
    },
  );

  routes.post(
    '/api/workers/:id/channels/telegram',
    { ...manage, schema: { params: workerParams, body: connectBody } },
    async (request, reply) => {
      const { member } = companyContext(request);
      const { id } = request.params;
      if (!isUuid(id)) return guards.notFound(request, reply, 'worker', id);
      return send(
        request,
        reply,
        id,
        await connectBot(botDeps, member, id, request.body.token),
        201,
      );
    },
  );

  routes.post(
    '/api/workers/:id/channels/telegram/check',
    { ...manage, schema: { params: workerParams } },
    async (request, reply) => {
      const { member } = companyContext(request);
      const { id } = request.params;
      if (!isUuid(id)) return guards.notFound(request, reply, 'worker', id);
      return send(request, reply, id, await checkBot(botDeps, member, id));
    },
  );

  routes.delete(
    '/api/workers/:id/channels/telegram',
    { ...manage, schema: { params: workerParams } },
    async (request, reply) => {
      const { member } = companyContext(request);
      const { id } = request.params;
      if (!isUuid(id)) return guards.notFound(request, reply, 'worker', id);
      const result = await disconnectBot(botDeps, member, id);
      return result.ok ? reply.status(204).send() : send(request, reply, id, result);
    },
  );

  routes.get(
    '/api/workers/:id/channels/telegram/groups',
    { ...manage, schema: { params: workerParams } },
    async (request, reply) => {
      const { member } = companyContext(request);
      const { id } = request.params;
      if (!isUuid(id)) return guards.notFound(request, reply, 'worker', id);
      const result = await listGroups({ database: deps.database }, member, id);
      return result.ok ? reply.send({ groups: result.value }) : send(request, reply, id, result);
    },
  );

  routes.post(
    '/api/workers/:id/channels/telegram/groups/:groupId/:action',
    { ...manage, schema: { params: groupParams } },
    async (request, reply) => {
      const { member } = companyContext(request);
      const { id, groupId, action } = request.params;
      if (!isUuid(id) || !isUuid(groupId)) {
        return guards.notFound(request, reply, 'chat_group', groupId);
      }
      const result = await decideGroup(
        { database: deps.database, channels: config.queue },
        member,
        {
          workerId: id,
          groupId,
          action: action as GroupAction,
        },
      );
      if (result.ok) return reply.send(result.value);
      if (result.status === 404) return guards.notFound(request, reply, 'chat_group', groupId);
      return sendError(reply, 409, result.code, result.code);
    },
  );

  // ── Webhook: no session; the channel's secret authenticates (design D2) ──────
  const limiter =
    config.badSecretLimiter ?? createFailedLoginLimiter({ maxFailures: 30, windowMs: 60_000 });
  routes.post(
    '/webhooks/telegram/:workerChannelId',
    { bodyLimit: 1_048_576, schema: { params: webhookParams } },
    async (request, reply) => {
      const { workerChannelId } = request.params;
      const header = request.headers['x-telegram-bot-api-secret-token'];
      const channel = isUuid(workerChannelId)
        ? await webhookChannel(
            config.webhook,
            workerChannelId,
            typeof header === 'string' ? header : undefined,
          )
        : null;
      if (!channel) {
        // Only failures count, so a busy group's real updates are never limited (#158).
        const key = `${request.ip}:${workerChannelId.slice(0, 64)}`;
        if (limiter.isBlocked(key)) {
          return sendError(reply, 429, 'TOO_MANY_REQUESTS', 'Too many requests');
        }
        limiter.recordFailure(key);
        return sendError(reply, 401, 'UNAUTHENTICATED', 'Unauthorized');
      }
      // Errors propagate as 500: the transaction rolled back and Telegram retries (#161).
      const result = await handleTelegramUpdate(config.webhook, channel, request.body);
      request.log.debug(
        { workerChannelId, handled: 'handled' in result ? result.handled : null },
        'telegram update',
      );
      return reply.status(200).send({ ok: true });
    },
  );
}
