import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { tokenAad } from '@dw/channels';
import type { SecretBox } from '@dw/crypto';
import {
  type CompanyTx,
  chatGroups,
  type Database,
  isUniqueViolation,
  recordAudit,
  withCompany,
  workerChannels,
  workers,
} from '@dw/db';
import { and, eq, inArray, ne, sql } from '@dw/db/drizzle';
import { Api, GrammyError } from 'grammy';

/**
 * A worker's own Telegram bot (change add-channel-telegram design D3). Owner / Admin paste a
 * token; it is checked with getMe, sealed, and the webhook is set with a fresh secret whose
 * hash is the only thing stored. Errors never carry the token or the secret (GrammyError's
 * payload holds them), so only codes leave this module.
 */

export const TELEGRAM_TOKEN = /^\d{5,16}:[A-Za-z0-9_-]{30,64}$/;
const GET_ME_TIMEOUT_SECONDS = 10;
const ALLOWED_UPDATES = ['message', 'my_chat_member'] as const;

export interface BotDeps {
  readonly database: Pick<Database, 'db'>;
  readonly secrets: SecretBox;
  readonly apiRoot: string;
  /** Unset in development without a tunnel: connecting is refused (503). */
  readonly publicBaseUrl: string | undefined;
}

export interface BotView {
  readonly kind: 'telegram';
  readonly status: 'pending' | 'active' | 'error' | 'disconnected';
  readonly botName: string;
  readonly botUsername: string;
  readonly tokenConfigured: boolean;
  readonly canReadAllGroupMessages: boolean;
  /** Privacy mode still on: the bot will not see @mentions in groups (0.2 #151). */
  readonly privacyWarning: boolean;
  readonly connectedAt: string | null;
}

export type BotFailure =
  | { readonly status: 404; readonly code: 'NOT_FOUND' }
  | { readonly status: 400; readonly code: 'TOKEN_INVALID' | 'NOT_A_BOT' }
  | {
      readonly status: 409;
      readonly code: 'WORKER_OFFBOARDED' | 'CHANNEL_EXISTS' | 'BOT_IN_USE' | 'NO_CHANNEL';
    }
  | { readonly status: 502; readonly code: 'TELEGRAM_UNAVAILABLE' }
  | { readonly status: 503; readonly code: 'PUBLIC_URL_NOT_CONFIGURED' };

export type BotResult<T> =
  | { readonly ok: true; readonly value: T }
  | ({ readonly ok: false } & BotFailure);

const fail = (failure: BotFailure): BotResult<never> => ({ ok: false, ...failure });

interface Actor {
  readonly companyId: string;
  readonly memberId: string;
}

const hash = (secret: string) => createHash('sha256').update(secret).digest();

export function webhookUrl(publicBaseUrl: string, channelId: string): string {
  return `${publicBaseUrl.replace(/\/+$/, '')}/webhooks/telegram/${channelId}`;
}

function toView(row: typeof workerChannels.$inferSelect): BotView {
  return {
    kind: 'telegram',
    status: row.status,
    botName: row.botName,
    botUsername: row.botUsername,
    tokenConfigured: row.tokenCiphertext !== null,
    canReadAllGroupMessages: row.canReadAllGroupMessages,
    privacyWarning: !row.canReadAllGroupMessages,
    connectedAt: row.connectedAt?.toISOString() ?? null,
  };
}

async function currentChannel(tx: CompanyTx, workerId: string) {
  const [row] = await tx
    .select()
    .from(workerChannels)
    .where(
      and(
        eq(workerChannels.workerId, workerId),
        eq(workerChannels.kind, 'telegram'),
        ne(workerChannels.status, 'disconnected'),
      ),
    );
  return row ?? null;
}

/** getMe → the bot, or the reason it cannot be used. */
type BotInfo = Awaited<ReturnType<Api['getMe']>> & { readonly username: string };

async function checkToken(api: Api): Promise<BotResult<BotInfo>> {
  try {
    const me = await api.getMe();
    // Every bot has a username; without one it cannot be mentioned (D6).
    if (!me.is_bot || !me.username) return fail({ status: 400, code: 'NOT_A_BOT' });
    return { ok: true, value: { ...me, username: me.username } };
  } catch (error) {
    if (error instanceof GrammyError && (error.error_code === 401 || error.error_code === 404)) {
      return fail({ status: 400, code: 'TOKEN_INVALID' });
    }
    return fail({ status: 502, code: 'TELEGRAM_UNAVAILABLE' });
  }
}

/** Sets the webhook with a new secret; returns the secret's hash, or null if Telegram failed. */
async function setWebhook(api: Api, url: string): Promise<Buffer | null> {
  const secret = randomBytes(32).toString('base64url');
  try {
    await api.setWebhook(url, {
      secret_token: secret,
      allowed_updates: [...ALLOWED_UPDATES],
      drop_pending_updates: true,
      max_connections: 10,
    });
    return hash(secret);
  } catch {
    return null;
  }
}

export async function viewBot(
  deps: Pick<BotDeps, 'database'>,
  actor: Actor,
  workerId: string,
): Promise<BotResult<BotView | null>> {
  return withCompany(deps.database, actor.companyId, async (tx) => {
    const [worker] = await tx
      .select({ id: workers.id })
      .from(workers)
      .where(eq(workers.id, workerId));
    if (!worker) return fail({ status: 404, code: 'NOT_FOUND' });
    const row = await currentChannel(tx, workerId);
    return { ok: true, value: row ? toView(row) : null };
  });
}

export async function connectBot(
  deps: BotDeps,
  actor: Actor,
  workerId: string,
  token: string,
): Promise<BotResult<BotView>> {
  const precheck = await withCompany(deps.database, actor.companyId, async (tx) => {
    const [worker] = await tx
      .select({ status: workers.status })
      .from(workers)
      .where(eq(workers.id, workerId));
    if (!worker) return fail({ status: 404, code: 'NOT_FOUND' });
    if (worker.status === 'offboarded') return fail({ status: 409, code: 'WORKER_OFFBOARDED' });
    if (await currentChannel(tx, workerId)) return fail({ status: 409, code: 'CHANNEL_EXISTS' });
    return { ok: true, value: null } as const;
  });
  if (!precheck.ok) return precheck;
  if (!deps.publicBaseUrl) return fail({ status: 503, code: 'PUBLIC_URL_NOT_CONFIGURED' });

  const api = new Api(token, { apiRoot: deps.apiRoot, timeoutSeconds: GET_ME_TIMEOUT_SECONDS });
  const me = await checkToken(api);
  if (!me.ok) return me;

  // Reserve the bot first: the system-wide unique index decides who gets it.
  const channelId = randomUUID();
  const reserved = await withCompany(deps.database, actor.companyId, async (tx) => {
    try {
      await tx.insert(workerChannels).values({
        id: channelId,
        companyId: actor.companyId,
        workerId,
        kind: 'telegram',
        status: 'pending',
        botExternalId: String(me.value.id),
        botUsername: me.value.username,
        botName: me.value.first_name,
        tokenCiphertext: deps.secrets.seal(token, tokenAad(channelId)),
        webhookSecretHash: Buffer.alloc(32),
        canReadAllGroupMessages: me.value.can_read_all_group_messages,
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

  const secretHash = await setWebhook(api, webhookUrl(deps.publicBaseUrl, channelId));
  return withCompany(deps.database, actor.companyId, async (tx) => {
    if (!secretHash) {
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
      return fail({ status: 502, code: 'TELEGRAM_UNAVAILABLE' });
    }
    const [row] = await tx
      .update(workerChannels)
      .set({
        status: 'active',
        webhookSecretHash: secretHash,
        connectedAt: sql`now()`,
        updatedAt: sql`now()`,
      })
      .where(eq(workerChannels.id, channelId))
      .returning();
    await recordAudit(tx, {
      actorMemberId: actor.memberId,
      action: 'channel.connected',
      targetType: 'worker',
      targetId: workerId,
      fields: ['telegram'],
    });
    if (!row) throw new Error('reserved channel vanished');
    return { ok: true, value: toView(row) };
  });
}

/** getMe + getWebhookInfo: fixes the webhook URL, refreshes name and privacy flag (D3). */
export async function checkBot(
  deps: BotDeps,
  actor: Actor,
  workerId: string,
): Promise<BotResult<BotView>> {
  const found = await withCompany(deps.database, actor.companyId, async (tx) => {
    const [worker] = await tx
      .select({ id: workers.id })
      .from(workers)
      .where(eq(workers.id, workerId));
    if (!worker) return null;
    return { row: await currentChannel(tx, workerId) };
  });
  if (!found) return fail({ status: 404, code: 'NOT_FOUND' });
  const row = found.row;
  if (!row?.tokenCiphertext) return fail({ status: 409, code: 'NO_CHANNEL' });
  const api = new Api(deps.secrets.open(row.tokenCiphertext, tokenAad(row.id)), {
    apiRoot: deps.apiRoot,
    timeoutSeconds: GET_ME_TIMEOUT_SECONDS,
  });
  const me = await checkToken(api);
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
  if (deps.publicBaseUrl) {
    const wanted = webhookUrl(deps.publicBaseUrl, row.id);
    const info = await api.getWebhookInfo().catch(() => null);
    if (info === null) return fail({ status: 502, code: 'TELEGRAM_UNAVAILABLE' });
    // The secret is not stored, so a lost webhook is set again with a new one.
    if (info.url !== wanted) {
      secretHash = await setWebhook(api, wanted);
      if (!secretHash) return fail({ status: 502, code: 'TELEGRAM_UNAVAILABLE' });
    }
  }
  const [updated] = await withCompany(deps.database, actor.companyId, (tx) =>
    tx
      .update(workerChannels)
      .set({
        status: 'active',
        botName: me.value.first_name,
        botUsername: me.value.username,
        canReadAllGroupMessages: me.value.can_read_all_group_messages,
        // A token that works again may alert again later.
        errorNotifiedAt: null,
        ...(secretHash ? { webhookSecretHash: secretHash } : {}),
        updatedAt: sql`now()`,
      })
      .where(eq(workerChannels.id, row.id))
      .returning(),
  );
  if (!updated) return fail({ status: 404, code: 'NOT_FOUND' });
  return { ok: true, value: toView(updated) };
}

/**
 * Deletes the webhook (a Telegram error does not stop it), erases the token, marks the
 * channel disconnected and its groups left (spec "Gỡ bot").
 */
export async function disconnectBot(
  deps: Pick<BotDeps, 'database' | 'secrets' | 'apiRoot'>,
  actor: Actor,
  workerId: string,
): Promise<BotResult<null>> {
  const found = await withCompany(deps.database, actor.companyId, async (tx) => {
    const [worker] = await tx
      .select({ id: workers.id })
      .from(workers)
      .where(eq(workers.id, workerId));
    if (!worker) return null;
    return { row: await currentChannel(tx, workerId) };
  });
  if (!found) return fail({ status: 404, code: 'NOT_FOUND' });
  const row = found.row;
  if (!row) return fail({ status: 409, code: 'NO_CHANNEL' });
  if (row.tokenCiphertext) {
    const token = deps.secrets.open(row.tokenCiphertext, tokenAad(row.id));
    const api = new Api(token, { apiRoot: deps.apiRoot, timeoutSeconds: GET_ME_TIMEOUT_SECONDS });
    // Leave the groups now: once the token is erased the bot could never leave, and a later
    // owner of the same bot would be told about these groups (security review).
    const groups = await withCompany(deps.database, actor.companyId, (tx) =>
      tx
        .select({ chatId: chatGroups.externalChatId })
        .from(chatGroups)
        .where(
          and(
            eq(chatGroups.workerChannelId, row.id),
            inArray(chatGroups.status, ['pending', 'registered']),
          ),
        ),
    );
    for (const group of groups) await api.leaveChat(group.chatId).catch(() => undefined);
    await api.deleteWebhook({ drop_pending_updates: true }).catch(() => undefined);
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
    await tx
      .update(chatGroups)
      .set({ status: 'left', leftReason: 'disconnected', updatedAt: sql`now()` })
      .where(
        and(
          eq(chatGroups.workerChannelId, row.id),
          inArray(chatGroups.status, ['pending', 'registered']),
        ),
      );
    await recordAudit(tx, {
      actorMemberId: actor.memberId,
      action: 'channel.disconnected',
      targetType: 'worker',
      targetId: workerId,
      fields: ['telegram'],
    });
  });
  return { ok: true, value: null };
}
