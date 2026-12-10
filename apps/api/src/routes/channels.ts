import type { SecretBox } from '@dw/crypto';
import type { Database } from '@dw/db';
import type { ChannelQueue } from '@dw/db/queue';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { createFailedLoginLimiter, type FailedLoginLimiter } from '../auth/index.ts';
import { type BotProvider, zaloBotProvider } from '../channels/bot-providers.ts';
import {
  type BotResult,
  checkBot,
  connectBot,
  disconnectBot,
  TELEGRAM_TOKEN,
  viewBot,
  ZALO_TOKEN,
} from '../channels/bots.ts';
import { viewChannelBriefs } from '../channels/brief.ts';
import { decideGroup, type GroupAction, listGroups } from '../channels/groups.ts';
import { type LinkResult, linkAccount, listLinks, previewLink, unlink } from '../channels/links.ts';
import { handleTelegramUpdate, type WebhookDeps, webhookChannel } from '../channels/webhook.ts';
import {
  handleZaloUpdate,
  type ZaloWebhookDeps,
  zaloWebhookChannel,
} from '../channels/zalo-webhook.ts';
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
    /** Zalo webhook (change add-channel-zalo-dm); defaults to `webhook` without Zalo extras. */
    readonly zaloWebhook?: ZaloWebhookDeps;
    /** Zalo calls for connect / check / disconnect; tests point it at the fake Zalo. */
    readonly zaloProvider?: BotProvider;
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
const zaloConnectBody = z.strictObject({
  token: z.string().trim().regex(ZALO_TOKEN, 'not a Zalo bot token'),
});
const webhookParams = z.object({ workerChannelId: z.string() });
const codeBody = z.strictObject({ code: z.string().trim().min(1).max(20) });
const linkParams = z.object({ id: z.string() });
const memberLinkParams = z.object({ id: z.string(), linkId: z.string() });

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

  // Read-only bots for anyone who may see the worker (change add-channel-telegram-ui D1).
  routes.get(
    '/api/workers/:id/channels',
    {
      preHandler: guards.requirePermission('worker.view'),
      schema: { params: workerParams },
    },
    async (request, reply) => {
      const { member } = companyContext(request);
      const { id } = request.params;
      if (!isUuid(id)) return guards.notFound(request, reply, 'worker', id);
      const briefs = await viewChannelBriefs(deps.database, member, id);
      return briefs ? reply.send(briefs) : guards.notFound(request, reply, 'worker', id);
    },
  );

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

  // ── Zalo bot (change add-channel-zalo-dm D6) ────────────────────────────────
  const zalo = config.zaloProvider ?? zaloBotProvider();

  routes.get(
    '/api/workers/:id/channels/zalo',
    { ...manage, schema: { params: workerParams } },
    async (request, reply) => {
      const { member } = companyContext(request);
      const { id } = request.params;
      if (!isUuid(id)) return guards.notFound(request, reply, 'worker', id);
      const result = await viewBot(botDeps, member, id, 'zalo');
      return result.ok ? reply.send({ zalo: result.value }) : send(request, reply, id, result);
    },
  );

  routes.put(
    '/api/workers/:id/channels/zalo',
    { ...manage, schema: { params: workerParams, body: zaloConnectBody } },
    async (request, reply) => {
      const { member } = companyContext(request);
      const { id } = request.params;
      if (!isUuid(id)) return guards.notFound(request, reply, 'worker', id);
      return send(
        request,
        reply,
        id,
        await connectBot(botDeps, member, id, request.body.token, zalo),
        201,
      );
    },
  );

  routes.post(
    '/api/workers/:id/channels/zalo/check',
    { ...manage, schema: { params: workerParams } },
    async (request, reply) => {
      const { member } = companyContext(request);
      const { id } = request.params;
      if (!isUuid(id)) return guards.notFound(request, reply, 'worker', id);
      return send(request, reply, id, await checkBot(botDeps, member, id, zalo));
    },
  );

  routes.delete(
    '/api/workers/:id/channels/zalo',
    { ...manage, schema: { params: workerParams } },
    async (request, reply) => {
      const { member } = companyContext(request);
      const { id } = request.params;
      if (!isUuid(id)) return guards.notFound(request, reply, 'worker', id);
      const result = await disconnectBot(botDeps, member, id, zalo);
      return result.ok ? reply.status(204).send() : send(request, reply, id, result);
    },
  );

  // ── Linked chat accounts (design D5, 0.2 #148, #149) ────────────────────────
  const linkDeps = { database: deps.database, channels: config.queue };
  const mine = { preHandler: guards.requirePermission('channel.link') };
  const others = { preHandler: guards.requirePermission('org.manage') };
  const sendLink = <T>(reply: FastifyReply, result: LinkResult<T>, status = 200) =>
    result.ok
      ? reply.status(status).send(result.value)
      : sendError(reply, result.status, result.code, result.code);

  routes.post(
    '/api/me/channel-links/preview',
    { ...mine, schema: { body: codeBody } },
    async (request, reply) => {
      const { member } = companyContext(request);
      return sendLink(reply, await previewLink(linkDeps, member, request.body.code));
    },
  );

  routes.post(
    '/api/me/channel-links',
    { ...mine, schema: { body: codeBody } },
    async (request, reply) => {
      const { member } = companyContext(request);
      return sendLink(reply, await linkAccount(linkDeps, member, request.body.code), 201);
    },
  );

  routes.get('/api/me/channel-links', mine, async (request, reply) => {
    const { member } = companyContext(request);
    return reply.send({
      links: (await listLinks(linkDeps, member.companyId, member.memberId)) ?? [],
    });
  });

  routes.delete(
    '/api/me/channel-links/:id',
    { ...mine, schema: { params: linkParams } },
    async (request, reply) => {
      const { member } = companyContext(request);
      const { id } = request.params;
      if (!isUuid(id)) return guards.notFound(request, reply, 'channel_identity', id);
      const result = await unlink(linkDeps, member, { memberId: member.memberId, linkId: id });
      if (!result.ok) return guards.notFound(request, reply, 'channel_identity', id);
      return reply.status(204).send();
    },
  );

  // Owner / Admin: see and remove another member's links; others get 403 (spec channel-identity).
  routes.get(
    '/api/members/:id/channel-links',
    { ...others, schema: { params: linkParams } },
    async (request, reply) => {
      const { member } = companyContext(request);
      const { id } = request.params;
      if (!isUuid(id)) return guards.notFound(request, reply, 'member', id);
      const links = await listLinks(linkDeps, member.companyId, id);
      if (!links) return guards.notFound(request, reply, 'member', id);
      return reply.send({ links });
    },
  );

  routes.delete(
    '/api/members/:id/channel-links/:linkId',
    { ...others, schema: { params: memberLinkParams } },
    async (request, reply) => {
      const { member } = companyContext(request);
      const { id, linkId } = request.params;
      if (!isUuid(id) || !isUuid(linkId))
        return guards.notFound(request, reply, 'channel_identity', linkId);
      const result = await unlink(linkDeps, member, { memberId: id, linkId });
      if (!result.ok) return guards.notFound(request, reply, 'channel_identity', linkId);
      return reply.status(204).send();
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

  routes.post(
    '/webhooks/zalo/:workerChannelId',
    { bodyLimit: 1_048_576, schema: { params: webhookParams } },
    async (request, reply) => {
      const { workerChannelId } = request.params;
      const header = request.headers['x-bot-api-secret-token'];
      const channel = isUuid(workerChannelId)
        ? await zaloWebhookChannel(
            config.webhook,
            workerChannelId,
            typeof header === 'string' ? header : undefined,
          )
        : null;
      if (!channel) {
        const key = `${request.ip}:${workerChannelId.slice(0, 64)}`;
        if (limiter.isBlocked(key)) {
          return sendError(reply, 429, 'TOO_MANY_REQUESTS', 'Too many requests');
        }
        limiter.recordFailure(key);
        return sendError(reply, 401, 'UNAUTHENTICATED', 'Unauthorized');
      }
      // Errors propagate as 500 after the "send again" reply (D2); Zalo does not retry.
      const result = await handleZaloUpdate(
        config.zaloWebhook ?? config.webhook,
        channel,
        request.body,
      );
      request.log.debug(
        { workerChannelId, handled: result.status === 200 ? result.handled : null },
        'zalo update',
      );
      return reply.status(200).send({ ok: true });
    },
  );
}
