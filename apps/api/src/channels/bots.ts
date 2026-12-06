import { createHash, randomUUID } from 'node:crypto';
import { tokenAad } from '@dw/channels';
import type { SecretBox } from '@dw/crypto';
import {
  type CompanyTx,
  type Database,
  isUniqueViolation,
  recordAudit,
  withCompany,
  workerChannels,
  workers,
} from '@dw/db';
import { and, eq, ne, sql } from '@dw/db/drizzle';
import { type BotProvider, telegramBotProvider } from './bot-providers.ts';

/**
 * A worker's own chat-app bot (change add-channel-telegram design D3; Zalo: change
 * add-channel-zalo-dm D6). Owner / Admin paste a token; it is checked with the app, sealed,
 * and the webhook is set with a fresh secret whose hash is the only thing stored. The app
 * calls differ per kind and live in a `BotProvider`; this flow is shared. Errors never carry
 * the token or the secret, so only codes leave this module.
 */

export { TELEGRAM_TOKEN, ZALO_TOKEN } from './bot-providers.ts';

export interface BotDeps {
  readonly database: Pick<Database, 'db'>;
  readonly secrets: SecretBox;
  readonly apiRoot: string;
  /** Unset in development without a tunnel: connecting is refused (503). */
  readonly publicBaseUrl: string | undefined;
}

export interface BotView {
  readonly kind: 'telegram' | 'zalo';
  readonly status: 'pending' | 'active' | 'error' | 'disconnected';
  readonly botName: string;
  readonly botUsername: string;
  readonly tokenConfigured: boolean;
  readonly canReadAllGroupMessages: boolean;
  /** Privacy mode still on: the bot will not see @mentions in groups (0.2 #151). */
  readonly privacyWarning: boolean;
  readonly connectedAt: string | null;
  /** Zalo stored the webhook but could not reach it (D6); absent otherwise. */
  readonly warning?: 'webhook_unverified';
}

export type BotFailure =
  | { readonly status: 404; readonly code: 'NOT_FOUND' }
  | { readonly status: 400; readonly code: 'TOKEN_INVALID' | 'NOT_A_BOT' }
  | {
      readonly status: 409;
      readonly code: 'WORKER_OFFBOARDED' | 'CHANNEL_EXISTS' | 'BOT_IN_USE' | 'NO_CHANNEL';
    }
  | { readonly status: 500; readonly code: 'PUBLIC_URL_NOT_HTTPS' }
  | { readonly status: 502; readonly code: 'TELEGRAM_UNAVAILABLE' | 'ZALO_UNAVAILABLE' }
  | { readonly status: 503; readonly code: 'PUBLIC_URL_NOT_CONFIGURED' };

export type BotResult<T> =
  | { readonly ok: true; readonly value: T }
  | ({ readonly ok: false } & BotFailure);

export const failBot = (failure: BotFailure): BotResult<never> => ({ ok: false, ...failure });
const fail = failBot;

interface Actor {
  readonly companyId: string;
  readonly memberId: string;
}

const hash = (secret: string) => createHash('sha256').update(secret).digest();

export function webhookUrl(
  publicBaseUrl: string,
  channelId: string,
  kind: 'telegram' | 'zalo' = 'telegram',
): string {
  return `${publicBaseUrl.replace(/\/+$/, '')}/webhooks/${kind}/${channelId}`;
}

function toView(row: typeof workerChannels.$inferSelect, verified = true): BotView {
  return {
    kind: row.kind === 'zalo' ? 'zalo' : 'telegram',
    status: row.status,
    botName: row.botName,
    botUsername: row.botUsername,
    tokenConfigured: row.tokenCiphertext !== null,
    canReadAllGroupMessages: row.canReadAllGroupMessages,
    privacyWarning: row.kind === 'telegram' && !row.canReadAllGroupMessages,
    connectedAt: row.connectedAt?.toISOString() ?? null,
    ...(verified ? {} : { warning: 'webhook_unverified' as const }),
  };
}

async function currentChannel(tx: CompanyTx, workerId: string, kind: BotProvider['kind']) {
  const [row] = await tx
    .select()
    .from(workerChannels)
    .where(
      and(
        eq(workerChannels.workerId, workerId),
        eq(workerChannels.kind, kind),
        ne(workerChannels.status, 'disconnected'),
      ),
    );
  return row ?? null;
}

/** The webhook URL for a new or checked channel, or why it cannot be set. */
function targetUrl(
  deps: Pick<BotDeps, 'publicBaseUrl'>,
  provider: BotProvider,
  channelId: string,
): BotResult<string> {
  if (!deps.publicBaseUrl) return fail({ status: 503, code: 'PUBLIC_URL_NOT_CONFIGURED' });
  const url = webhookUrl(deps.publicBaseUrl, channelId, provider.kind);
  // Zalo accepts http:// and overwrites the running webhook with it (zalo-probe E).
  if (provider.requireHttps && !url.startsWith('https://')) {
    return fail({ status: 500, code: 'PUBLIC_URL_NOT_HTTPS' });
  }
  return { ok: true, value: url };
}

export async function viewBot(
  deps: Pick<BotDeps, 'database'>,
  actor: Actor,
  workerId: string,
  kind: BotProvider['kind'] = 'telegram',
): Promise<BotResult<BotView | null>> {
  return withCompany(deps.database, actor.companyId, async (tx) => {
    const [worker] = await tx
      .select({ id: workers.id })
      .from(workers)
      .where(eq(workers.id, workerId));
    if (!worker) return fail({ status: 404, code: 'NOT_FOUND' });
    const row = await currentChannel(tx, workerId, kind);
    return { ok: true, value: row ? toView(row) : null };
  });
}

export async function connectBot(
  deps: BotDeps,
  actor: Actor,
  workerId: string,
  token: string,
  provider: BotProvider = telegramBotProvider(deps.apiRoot),
): Promise<BotResult<BotView>> {
  const precheck = await withCompany(deps.database, actor.companyId, async (tx) => {
    const [worker] = await tx
      .select({ status: workers.status })
      .from(workers)
      .where(eq(workers.id, workerId));
    if (!worker) return fail({ status: 404, code: 'NOT_FOUND' });
    if (worker.status === 'offboarded') return fail({ status: 409, code: 'WORKER_OFFBOARDED' });
    if (await currentChannel(tx, workerId, provider.kind)) {
      return fail({ status: 409, code: 'CHANNEL_EXISTS' });
    }
    return { ok: true, value: null } as const;
  });
  if (!precheck.ok) return precheck;
  const channelId = randomUUID();
  const url = targetUrl(deps, provider, channelId);
  if (!url.ok) return url;

  const me = await provider.getMe(token);
  if (!me.ok) return me;

  // Reserve the bot first: the system-wide unique index decides who gets it. The secret's
  // hash is stored now, so the app's own test call during setWebhook already passes (D6).
  const secret = provider.newSecret();
  const reserved = await withCompany(deps.database, actor.companyId, async (tx) => {
    try {
      await tx.insert(workerChannels).values({
        id: channelId,
        companyId: actor.companyId,
        workerId,
        kind: provider.kind,
        status: 'pending',
        botExternalId: me.value.externalId,
        botUsername: me.value.username,
        botName: me.value.name,
        tokenCiphertext: deps.secrets.seal(token, tokenAad(channelId)),
        webhookSecretHash: hash(secret),
        canReadAllGroupMessages: me.value.canReadAllGroupMessages,
        connectedByMemberId: actor.memberId,
      });
      return { ok: true, value: null } as const;
    } catch (error) {
      if (isUniqueViolation(error, 'worker_channels_bot_uq')) {
        return fail({ status: 409, code: 'BOT_IN_USE' });
      }
      if (isUniqueViolation(error, 'worker_channels_one_per_worker_uq')) {
        return fail({ status: 409, code: 'CHANNEL_EXISTS' });
      }
      throw error;
    }
  });
  if (!reserved.ok) return reserved;

  const set = await provider.setWebhook(token, url.value, secret);
  return withCompany(deps.database, actor.companyId, async (tx) => {
    if (!set) {
      // dw_app cannot delete channels: release the bot by disconnecting the reservation.
      await tx
        .update(workerChannels)
        .set({
          status: 'disconnected',
          tokenCiphertext: null,
          disconnectedAt: sql`now()`,
          updatedAt: sql`now()`,
        })
        .where(eq(workerChannels.id, channelId));
      return fail({ status: 502, code: provider.unavailable });
    }
    const [row] = await tx
      .update(workerChannels)
      .set({ status: 'active', connectedAt: sql`now()`, updatedAt: sql`now()` })
      .where(eq(workerChannels.id, channelId))
      .returning();
    await recordAudit(tx, {
      actorMemberId: actor.memberId,
      action: 'channel.connected',
      targetType: 'worker',
      targetId: workerId,
      fields: [provider.kind],
    });
    if (!row) throw new Error('reserved channel vanished');
    return { ok: true, value: toView(row, set.verified) };
  });
}

/** Checks the token, fixes the webhook URL, refreshes the bot's name (D3, D6). */
export async function checkBot(
  deps: BotDeps,
  actor: Actor,
  workerId: string,
  provider: BotProvider = telegramBotProvider(deps.apiRoot),
): Promise<BotResult<BotView>> {
  const found = await withCompany(deps.database, actor.companyId, async (tx) => {
    const [worker] = await tx
      .select({ id: workers.id })
      .from(workers)
      .where(eq(workers.id, workerId));
    if (!worker) return null;
    return { row: await currentChannel(tx, workerId, provider.kind) };
  });
  if (!found) return fail({ status: 404, code: 'NOT_FOUND' });
  const row = found.row;
  if (!row?.tokenCiphertext) return fail({ status: 409, code: 'NO_CHANNEL' });
  const token = deps.secrets.open(row.tokenCiphertext, tokenAad(row.id));
  const me = await provider.getMe(token);
  if (!me.ok && me.code === 'TOKEN_INVALID') {
    const updated = await withCompany(deps.database, actor.companyId, (tx) =>
      tx
        .update(workerChannels)
        .set({ status: 'error', updatedAt: sql`now()` })
        .where(eq(workerChannels.id, row.id))
        .returning(),
    );
    return updated[0]
      ? { ok: true, value: toView(updated[0]) }
      : fail({ status: 404, code: 'NOT_FOUND' });
  }
  if (!me.ok) return me;

  let secretHash: Buffer | null = null;
  let verified = true;
  if (deps.publicBaseUrl) {
    const wanted = targetUrl(deps, provider, row.id);
    if (!wanted.ok) return wanted;
    const current = await provider.webhookUrl(token);
    if (current === null) return fail({ status: 502, code: provider.unavailable });
    // The secret is not stored, so a lost webhook is set again with a new one.
    if (current !== wanted.value) {
      const secret = provider.newSecret();
      // Stored before the set, so the app's test call with the new secret passes.
      await withCompany(deps.database, actor.companyId, (tx) =>
        tx
          .update(workerChannels)
          .set({ webhookSecretHash: hash(secret), updatedAt: sql`now()` })
          .where(eq(workerChannels.id, row.id)),
      );
      const set = await provider.setWebhook(token, wanted.value, secret);
      if (!set) return fail({ status: 502, code: provider.unavailable });
      secretHash = hash(secret);
      verified = set.verified;
    }
  }
  const [updated] = await withCompany(deps.database, actor.companyId, (tx) =>
    tx
      .update(workerChannels)
      .set({
        status: 'active',
        botName: me.value.name,
        botUsername: me.value.username,
        canReadAllGroupMessages: me.value.canReadAllGroupMessages,
        // A token that works again may alert again later.
        errorNotifiedAt: null,
        ...(secretHash ? { webhookSecretHash: secretHash } : {}),
        updatedAt: sql`now()`,
      })
      .where(eq(workerChannels.id, row.id))
      .returning(),
  );
  if (!updated) return fail({ status: 404, code: 'NOT_FOUND' });
  return { ok: true, value: toView(updated, verified) };
}

/**
 * Deletes the webhook (an app error does not stop it), erases the token and marks the
 * channel disconnected (spec "Gỡ bot"); Telegram also leaves its groups.
 */
export async function disconnectBot(
  deps: Pick<BotDeps, 'database' | 'secrets' | 'apiRoot'>,
  actor: Actor,
  workerId: string,
  provider: BotProvider = telegramBotProvider(deps.apiRoot),
): Promise<BotResult<null>> {
  const found = await withCompany(deps.database, actor.companyId, async (tx) => {
    const [worker] = await tx
      .select({ id: workers.id })
      .from(workers)
      .where(eq(workers.id, workerId));
    if (!worker) return null;
    return { row: await currentChannel(tx, workerId, provider.kind) };
  });
  if (!found) return fail({ status: 404, code: 'NOT_FOUND' });
  const row = found.row;
  if (!row) return fail({ status: 409, code: 'NO_CHANNEL' });
  if (row.tokenCiphertext) {
    const token = deps.secrets.open(row.tokenCiphertext, tokenAad(row.id));
    await provider.beforeDisconnect?.(token, { database: deps.database, actor, channelId: row.id });
    await provider.deleteWebhook(token);
  }
  await withCompany(deps.database, actor.companyId, async (tx) => {
    await tx
      .update(workerChannels)
      .set({
        status: 'disconnected',
        tokenCiphertext: null,
        disconnectedAt: sql`now()`,
        updatedAt: sql`now()`,
      })
      .where(eq(workerChannels.id, row.id));
    await provider.afterDisconnect?.(tx, row.id);
    await recordAudit(tx, {
      actorMemberId: actor.memberId,
      action: 'channel.disconnected',
      targetType: 'worker',
      targetId: workerId,
      fields: [provider.kind],
    });
  });
  return { ok: true, value: null };
}
