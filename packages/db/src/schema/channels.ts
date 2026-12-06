import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  customType,
  foreignKey,
  index,
  integer,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { companies, members } from './tenancy.ts';
import { workers } from './workers.ts';

/**
 * Chat channels: a worker's own bot (change add-channel-telegram, design D3, D4), the
 * members' linked chat accounts (D5) and the groups a bot was added to (D6). Every table
 * has company_id, RLS ENABLE + FORCE and composite foreign keys (migration 0009).
 */

const bytea = customType<{ data: Buffer }>({ dataType: () => 'bytea' });
const createdAt = timestamp('created_at', { withTimezone: true }).notNull().defaultNow();

/** Channels with a bot of their own. Web chat has no WorkerChannel. */
export const botChannelKind = pgEnum('bot_channel_kind', ['telegram', 'zalo']);
export const workerChannelStatus = pgEnum('worker_channel_status', [
  'pending',
  'active',
  'error',
  'disconnected',
]);
export const chatGroupStatus = pgEnum('chat_group_status', [
  'pending',
  'registered',
  'rejected',
  'left',
]);
/** Why a group ended as `left` (design D4, D6, D11). */
export const CHAT_GROUP_LEFT_REASONS = [
  'rejected',
  'unregistered',
  'pending_limit',
  'pending_expired',
  'kicked',
  'offboarded',
  'disconnected',
] as const;
export type ChatGroupLeftReason = (typeof CHAT_GROUP_LEFT_REASONS)[number];

export const workerChannels = pgTable(
  'worker_channels',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    workerId: uuid('worker_id').notNull(),
    kind: botChannelKind('kind').notNull(),
    status: workerChannelStatus('status').notNull().default('pending'),
    /** The bot's own user id on the channel (Telegram `getMe.id`). */
    botExternalId: text('bot_external_id').notNull(),
    botUsername: text('bot_username').notNull(),
    botName: text('bot_name').notNull(),
    /** packages/crypto secret box; NULL once the bot is disconnected (spec "Gỡ bot"). */
    tokenCiphertext: text('token_ciphertext'),
    /** SHA-256 of the webhook secret_token; the secret itself is never stored. */
    webhookSecretHash: bytea('webhook_secret_hash').notNull(),
    canReadAllGroupMessages: boolean('can_read_all_group_messages').notNull().default(false),
    errorNotifiedAt: timestamp('error_notified_at', { withTimezone: true }),
    connectedByMemberId: uuid('connected_by_member_id').notNull(),
    connectedAt: timestamp('connected_at', { withTimezone: true }),
    disconnectedAt: timestamp('disconnected_at', { withTimezone: true }),
    createdAt,
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('worker_channels_company_id_id_unique').on(table.companyId, table.id),
    foreignKey({
      name: 'worker_channels_company_worker_fk',
      columns: [table.companyId, table.workerId],
      foreignColumns: [workers.companyId, workers.id],
    }),
    foreignKey({
      name: 'worker_channels_company_connected_by_fk',
      columns: [table.companyId, table.connectedByMemberId],
      foreignColumns: [members.companyId, members.id],
    }),
    uniqueIndex('worker_channels_one_per_worker_uq')
      .on(table.companyId, table.workerId, table.kind)
      .where(sql`${table.status} <> 'disconnected'`),
    // System-wide on purpose: a bot belongs to one worker in one company (spec
    // "Một bot chỉ thuộc một worker"). Unique constraints are not hidden by RLS.
    uniqueIndex('worker_channels_bot_uq')
      .on(table.kind, table.botExternalId)
      .where(sql`${table.status} <> 'disconnected'`),
    check(
      'worker_channels_token_matches',
      sql`(${table.status} = 'disconnected') = (${table.tokenCiphertext} IS NULL)`,
    ),
    check(
      'worker_channels_disconnected_at_matches',
      sql`(${table.status} = 'disconnected') = (${table.disconnectedAt} IS NOT NULL)`,
    ),
  ],
);

/** A member's account on a chat app, linked with a one-time code (design D5). */
export const channelIdentities = pgTable(
  'channel_identities',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    memberId: uuid('member_id').notNull(),
    kind: botChannelKind('kind').notNull(),
    externalUserId: text('external_user_id').notNull(),
    displayName: text('display_name').notNull(),
    username: text('username'),
    linkedAt: timestamp('linked_at', { withTimezone: true }).notNull().defaultNow(),
    /**
     * Zalo only: the bot the account is linked with (`worker_channels.bot_external_id`). Zalo
     * gives each bot its own user ids, so a Zalo link belongs to one bot, and survives the bot
     * being disconnected and connected again (change add-channel-zalo-dm D9).
     */
    botExternalId: text('bot_external_id'),
  },
  (table) => [
    unique('channel_identities_company_id_id_unique').on(table.companyId, table.id),
    foreignKey({
      name: 'channel_identities_company_member_fk',
      columns: [table.companyId, table.memberId],
      foreignColumns: [members.companyId, members.id],
    }),
    check(
      'channel_identities_zalo_bot_check',
      sql`(${table.kind} = 'zalo') = (${table.botExternalId} IS NOT NULL)`,
    ),
    uniqueIndex('channel_identities_external_uq')
      .on(table.companyId, table.kind, table.externalUserId)
      .where(sql`${table.kind} <> 'zalo'`),
    uniqueIndex('channel_identities_member_uq')
      .on(table.companyId, table.kind, table.memberId)
      .where(sql`${table.kind} <> 'zalo'`),
    uniqueIndex('channel_identities_zalo_external_uq')
      .on(table.companyId, table.botExternalId, table.externalUserId)
      .where(sql`${table.kind} = 'zalo'`),
    uniqueIndex('channel_identities_zalo_member_uq')
      .on(table.companyId, table.botExternalId, table.memberId)
      .where(sql`${table.kind} = 'zalo'`),
  ],
);

/**
 * One-time link codes (design D5). The code is HMAC(master key, id) shown as 8 characters;
 * only its hash is stored, so a code can be shown again while valid without keeping it.
 */
export const channelLinkCodes = pgTable(
  'channel_link_codes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    workerChannelId: uuid('worker_channel_id').notNull(),
    kind: botChannelKind('kind').notNull(),
    externalUserId: text('external_user_id').notNull(),
    displayName: text('display_name').notNull(),
    username: text('username'),
    codeHash: bytea('code_hash').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    usedAt: timestamp('used_at', { withTimezone: true }),
    createdAt,
  },
  (table) => [
    unique('channel_link_codes_company_id_id_unique').on(table.companyId, table.id),
    foreignKey({
      name: 'channel_link_codes_company_channel_fk',
      columns: [table.companyId, table.workerChannelId],
      foreignColumns: [workerChannels.companyId, workerChannels.id],
    }),
    unique('channel_link_codes_code_unique').on(table.companyId, table.codeHash),
    index('channel_link_codes_external_idx').on(
      table.companyId,
      table.kind,
      table.externalUserId,
      table.createdAt,
    ),
  ],
);

/** Wrong-code counter: 10 per member per hour (0.2 #148). */
export const channelLinkAttempts = pgTable(
  'channel_link_attempts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    memberId: uuid('member_id').notNull(),
    ok: boolean('ok').notNull(),
    attemptedAt: timestamp('attempted_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'channel_link_attempts_company_member_fk',
      columns: [table.companyId, table.memberId],
      foreignColumns: [members.companyId, members.id],
    }),
    index('channel_link_attempts_member_idx').on(
      table.companyId,
      table.memberId,
      table.attemptedAt,
    ),
  ],
);

/** A group a bot was added to; only `registered` groups are served (design D6). */
export const chatGroups = pgTable(
  'chat_groups',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    workerChannelId: uuid('worker_channel_id').notNull(),
    externalChatId: text('external_chat_id').notNull(),
    title: text('title').notNull(),
    status: chatGroupStatus('status').notNull().default('pending'),
    leftReason: text('left_reason'),
    addedByExternalId: text('added_by_external_id'),
    adminsNotifiedAt: timestamp('admins_notified_at', { withTimezone: true }),
    decidedByMemberId: uuid('decided_by_member_id'),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    createdAt,
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('chat_groups_company_id_id_unique').on(table.companyId, table.id),
    foreignKey({
      name: 'chat_groups_company_channel_fk',
      columns: [table.companyId, table.workerChannelId],
      foreignColumns: [workerChannels.companyId, workerChannels.id],
    }),
    foreignKey({
      name: 'chat_groups_company_decided_by_fk',
      columns: [table.companyId, table.decidedByMemberId],
      foreignColumns: [members.companyId, members.id],
    }),
    unique('chat_groups_chat_unique').on(table.workerChannelId, table.externalChatId),
    index('chat_groups_channel_status_idx').on(
      table.companyId,
      table.workerChannelId,
      table.status,
    ),
    check(
      'chat_groups_left_reason_matches',
      sql`(${table.status} = 'left') = (${table.leftReason} IS NOT NULL)`,
    ),
    check(
      'chat_groups_left_reason_known',
      sql`${table.leftReason} IS NULL OR ${table.leftReason} IN (${sql.raw(
        CHAT_GROUP_LEFT_REASONS.map((reason) => `'${reason}'`).join(', '),
      )})`,
    ),
  ],
);

/** "New groups" email: at most once per company per hour (0.2 #157). */
export const channelGroupAlerts = pgTable(
  'channel_group_alerts',
  {
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    hour: timestamp('hour', { withTimezone: true }).notNull(),
    sentAt: timestamp('sent_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ name: 'channel_group_alerts_pk', columns: [table.companyId, table.hour] }),
    check(
      'channel_group_alerts_hour_truncated',
      sql`${table.hour} = date_trunc('hour', ${table.hour})`,
    ),
  ],
);

/** Update ids already handled, so a redelivered update is ignored (design D2). Kept 7 days. */
export const channelUpdates = pgTable(
  'channel_updates',
  {
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    workerChannelId: uuid('worker_channel_id').notNull(),
    updateId: bigint('update_id', { mode: 'number' }).notNull(),
    receivedAt: timestamp('received_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({
      name: 'channel_updates_pk',
      columns: [table.workerChannelId, table.updateId],
    }),
    foreignKey({
      name: 'channel_updates_company_channel_fk',
      columns: [table.companyId, table.workerChannelId],
      foreignColumns: [workerChannels.companyId, workerChannels.id],
    }),
    index('channel_updates_received_idx').on(table.receivedAt),
  ],
);

/**
 * Failed tries of an update, written outside the transaction that failed (0.2 #165). After
 * 5 failures the update is dropped with a dead-letter log, so one bad update cannot hold up
 * the bot's later ones for Telegram's 24 hours of redelivery. Kept 7 days.
 */
export const channelUpdateFailures = pgTable(
  'channel_update_failures',
  {
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    workerChannelId: uuid('worker_channel_id').notNull(),
    updateId: bigint('update_id', { mode: 'number' }).notNull(),
    failures: integer('failures').notNull().default(1),
    lastFailedAt: timestamp('last_failed_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({
      name: 'channel_update_failures_pk',
      columns: [table.workerChannelId, table.updateId],
    }),
    foreignKey({
      name: 'channel_update_failures_company_channel_fk',
      columns: [table.companyId, table.workerChannelId],
      foreignColumns: [workerChannels.companyId, workerChannels.id],
    }),
    check('channel_update_failures_positive', sql`${table.failures} > 0`),
  ],
);

/**
 * "Bot Zalo hết lượt gửi tin tháng này" e-mailed once per bot connection and month (VN time):
 * a row is claimed with INSERT … ON CONFLICT DO NOTHING (change add-channel-zalo-dm D10).
 */
export const zaloQuotaNotices = pgTable(
  'zalo_quota_notices',
  {
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    workerChannelId: uuid('worker_channel_id').notNull(),
    monthKey: text('month_key').notNull(),
    createdAt,
  },
  (table) => [
    primaryKey({
      name: 'zalo_quota_notices_pk',
      columns: [table.companyId, table.workerChannelId, table.monthKey],
    }),
    foreignKey({
      name: 'zalo_quota_notices_company_channel_fk',
      columns: [table.companyId, table.workerChannelId],
      foreignColumns: [workerChannels.companyId, workerChannels.id],
    }),
  ],
);

/** Wrong approval confirm codes on Zalo: 10 per hour, member and bot (D7). Insert-only. */
export const zaloConfirmFailures = pgTable(
  'zalo_confirm_failures',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    workerChannelId: uuid('worker_channel_id').notNull(),
    memberId: uuid('member_id').notNull(),
    attemptedAt: timestamp('attempted_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'zalo_confirm_failures_company_channel_fk',
      columns: [table.companyId, table.workerChannelId],
      foreignColumns: [workerChannels.companyId, workerChannels.id],
    }),
    foreignKey({
      name: 'zalo_confirm_failures_company_member_fk',
      columns: [table.companyId, table.memberId],
      foreignColumns: [members.companyId, members.id],
    }),
    index('zalo_confirm_failures_member_idx').on(
      table.companyId,
      table.workerChannelId,
      table.memberId,
      table.attemptedAt,
    ),
  ],
);
