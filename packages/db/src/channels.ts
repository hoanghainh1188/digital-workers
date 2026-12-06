import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import { type ChatAppKind, identityScope } from './chat-identity.ts';
import type { Database } from './client.ts';
import { channelIdentities, workerChannels } from './schema/channels.ts';
import { chatConversations, taskMessages } from './schema/tasks.ts';
import { memberProfiles } from './schema/tenancy.ts';
import type { CompanyTx } from './tenancy.ts';

/**
 * Chat-channel lookups that run before the company is known (change add-channel-telegram,
 * design D2) and the daily clean-up across companies. Both go through SECURITY DEFINER
 * functions of migration 0009; everything else uses withCompany.
 */

export type BotChannelKind = 'telegram' | 'zalo';
export type WorkerChannelStatus = 'pending' | 'active' | 'error' | 'disconnected';

export interface WebhookChannel {
  readonly id: string;
  readonly companyId: string;
  readonly workerId: string;
  readonly kind: BotChannelKind;
  readonly status: WorkerChannelStatus;
  readonly webhookSecretHash: Buffer;
  readonly botExternalId: string;
  readonly botUsername: string;
}

/** The channel with exactly this id, or null. There is no way to list channels. */
export async function workerChannelForWebhook(
  database: Pick<Database, 'pool'>,
  id: string,
): Promise<WebhookChannel | null> {
  const { rows } = await database.pool.query<{
    id: string;
    company_id: string;
    worker_id: string;
    kind: BotChannelKind;
    status: WorkerChannelStatus;
    webhook_secret_hash: Buffer;
    bot_external_id: string;
    bot_username: string;
  }>('select * from app.worker_channel_for_webhook($1)', [id]);
  const row = rows[0];
  return row
    ? {
        id: row.id,
        companyId: row.company_id,
        workerId: row.worker_id,
        kind: row.kind,
        status: row.status,
        webhookSecretHash: row.webhook_secret_hash,
        botExternalId: row.bot_external_id,
        botUsername: row.bot_username,
      }
    : null;
}

export interface ChannelCleanupResult {
  readonly updatesDeleted: number;
  readonly codesDeleted: number;
  readonly attemptsDeleted: number;
  readonly sendsFailed: number;
}

/**
 * Deletes update ids older than 7 days, link codes and attempts older than a day, and ends
 * sends stuck in `pending` for `stuckAfterSeconds` as `failed` (design D1a: never re-sent).
 */
export async function channelCleanup(
  database: Pick<Database, 'pool'>,
  stuckAfterSeconds: number,
): Promise<ChannelCleanupResult> {
  const { rows } = await database.pool.query<{
    updates_deleted: string;
    codes_deleted: string;
    attempts_deleted: string;
    sends_failed: string;
  }>('select * from app.channel_cleanup($1)', [stuckAfterSeconds]);
  const row = rows[0];
  return {
    updatesDeleted: Number(row?.updates_deleted ?? 0),
    codesDeleted: Number(row?.codes_deleted ?? 0),
    attemptsDeleted: Number(row?.attempts_deleted ?? 0),
    sendsFailed: Number(row?.sends_failed ?? 0),
  };
}

// ── Company-scoped helpers (inside withCompany) ─────────────────────────────

/** The bot and chat a conversation lives in; null for web chat or another company. */
export interface ConversationChannel {
  readonly conversationId: string;
  readonly kind: 'telegram' | 'zalo';
  readonly externalChatId: string;
  readonly chatGroupId: string | null;
  readonly memberId: string | null;
  readonly channel: {
    readonly id: string;
    readonly status: WorkerChannelStatus;
    readonly tokenCiphertext: string | null;
    readonly updatedAt: Date;
    readonly botUsername: string;
    readonly botExternalId: string;
  };
}

export async function conversationChannel(
  tx: CompanyTx,
  conversationId: string,
): Promise<ConversationChannel | null> {
  const [row] = await tx
    .select({
      conversationId: chatConversations.id,
      kind: chatConversations.kind,
      externalChatId: chatConversations.externalChatId,
      chatGroupId: chatConversations.chatGroupId,
      memberId: chatConversations.memberId,
      channelId: workerChannels.id,
      status: workerChannels.status,
      tokenCiphertext: workerChannels.tokenCiphertext,
      updatedAt: workerChannels.updatedAt,
      botUsername: workerChannels.botUsername,
      botExternalId: workerChannels.botExternalId,
    })
    .from(chatConversations)
    .innerJoin(workerChannels, eq(workerChannels.id, chatConversations.workerChannelId))
    .where(eq(chatConversations.id, conversationId));
  if (!row || row.kind === 'web' || row.externalChatId === null) return null;
  return {
    conversationId: row.conversationId,
    kind: row.kind,
    externalChatId: row.externalChatId,
    chatGroupId: row.chatGroupId,
    memberId: row.memberId,
    channel: {
      id: row.channelId,
      status: row.status,
      tokenCiphertext: row.tokenCiphertext,
      updatedAt: row.updatedAt,
      botUsername: row.botUsername,
      botExternalId: row.botExternalId,
    },
  };
}

/** The channel's current status and token (re-read before every send, design D1 / #162). */
export async function channelForSend(
  tx: CompanyTx,
  channelId: string,
): Promise<{
  readonly status: WorkerChannelStatus;
  readonly tokenCiphertext: string | null;
  readonly updatedAt: Date;
} | null> {
  const [row] = await tx
    .select({
      status: workerChannels.status,
      tokenCiphertext: workerChannels.tokenCiphertext,
      updatedAt: workerChannels.updatedAt,
    })
    .from(workerChannels)
    .where(eq(workerChannels.id, channelId));
  return row ?? null;
}

export interface DeliveryUpdate {
  readonly status: 'delivered' | 'failed';
  readonly attempts: number;
  readonly externalMessageId?: string;
  /** The chat app's error code or a short reason, never content (D1a). */
  readonly error?: string;
}

export async function setDelivery(
  tx: CompanyTx,
  messageId: string,
  update: DeliveryUpdate,
): Promise<void> {
  await tx
    .update(taskMessages)
    .set({
      deliveryStatus: update.status,
      deliveryAttempts: update.attempts,
      externalMessageId: update.externalMessageId ?? null,
      deliveryError: update.error ?? null,
    })
    .where(eq(taskMessages.id, messageId));
}

/**
 * Puts an active channel into `error` (its token stopped working). True the first time, so
 * Owner / Admin are e-mailed once (spec "Token bị thu hồi").
 */
export async function markChannelError(tx: CompanyTx, channelId: string): Promise<boolean> {
  const rows = await tx
    .update(workerChannels)
    .set({ status: 'error', errorNotifiedAt: sql`now()`, updatedAt: sql`now()` })
    .where(
      and(
        eq(workerChannels.id, channelId),
        sql`${workerChannels.status} IN ('active', 'pending')`,
        isNull(workerChannels.errorNotifiedAt),
      ),
    )
    .returning({ id: workerChannels.id });
  if (rows.length > 0) return true;
  await tx
    .update(workerChannels)
    .set({ status: 'error', updatedAt: sql`now()` })
    .where(and(eq(workerChannels.id, channelId), eq(workerChannels.status, 'active')));
  return false;
}

/** Stored messages still `pending`, oldest first (a deliver job, design D1a). */
export async function pendingMessages(
  tx: CompanyTx,
  messageIds: readonly string[],
): Promise<
  Array<{ readonly id: string; readonly conversationId: string; readonly content: string }>
> {
  if (messageIds.length === 0) return [];
  return tx
    .select({
      id: taskMessages.id,
      conversationId: taskMessages.conversationId,
      content: taskMessages.content,
    })
    .from(taskMessages)
    .where(
      and(inArray(taskMessages.id, [...messageIds]), eq(taskMessages.deliveryStatus, 'pending')),
    )
    .orderBy(taskMessages.seq);
}

/**
 * The open 1:1 conversation of `memberId` with the bot of `workerChannelId`, created when
 * missing (a private answer to a group request, design D9). Null when the member has no
 * linked account on that channel.
 */
export async function directConversationFor(
  tx: CompanyTx,
  input: {
    readonly companyId: string;
    readonly workerId: string;
    readonly memberId: string;
    readonly workerChannelId: string;
    /** Default Telegram. Zalo needs the bot: its links are per bot (D9). */
    readonly kind?: ChatAppKind;
    readonly botExternalId?: string;
  },
): Promise<string | null> {
  const kind = input.kind ?? 'telegram';
  const [identity] = await tx
    .select({ externalUserId: channelIdentities.externalUserId })
    .from(channelIdentities)
    .where(
      and(eq(channelIdentities.memberId, input.memberId), identityScope(kind, input.botExternalId)),
    );
  if (!identity) return null;
  const open = and(
    eq(chatConversations.workerId, input.workerId),
    eq(chatConversations.memberId, input.memberId),
    eq(chatConversations.kind, kind),
    eq(chatConversations.status, 'open'),
    isNull(chatConversations.chatGroupId),
  );
  const [existing] = await tx
    .select({ id: chatConversations.id })
    .from(chatConversations)
    .where(open);
  if (existing) {
    // In a 1:1 chat (Telegram and Zalo alike), the chat id is the user's id.
    await tx
      .update(chatConversations)
      .set({ workerChannelId: input.workerChannelId, externalChatId: identity.externalUserId })
      .where(eq(chatConversations.id, existing.id));
    return existing.id;
  }
  const [created] = await tx
    .insert(chatConversations)
    .values({
      companyId: input.companyId,
      workerId: input.workerId,
      memberId: input.memberId,
      kind,
      workerChannelId: input.workerChannelId,
      externalChatId: identity.externalUserId,
    })
    .onConflictDoNothing()
    .returning({ id: chatConversations.id });
  if (created) return created.id;
  const [raced] = await tx.select({ id: chatConversations.id }).from(chatConversations).where(open);
  return raced?.id ?? null;
}

/** A member's name as shown to colleagues ("Đã gửi riêng cho …"). */
export async function memberName(tx: CompanyTx, memberId: string): Promise<string> {
  const [row] = await tx
    .select({ name: memberProfiles.name })
    .from(memberProfiles)
    .where(eq(memberProfiles.id, memberId));
  return row?.name ?? '';
}
