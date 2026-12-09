import { sql } from 'drizzle-orm';
import {
  bigint,
  bigserial,
  check,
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
import { chatGroups, workerChannels } from './channels.ts';
import { skills } from './skills.ts';
import { companies, members } from './tenancy.ts';
import { workers } from './workers.ts';

/**
 * Tasks and web chat (change add-worker-runtime-webchat, design D1). `tasks` holds numbers
 * only (kept 1 year); message content lives in `task_messages` (deleted after 90 days,
 * 0.2 #019). Every table has company_id, RLS ENABLE + FORCE and composite foreign keys.
 */

export const conversationStatus = pgEnum('chat_conversation_status', ['open', 'closed']);
export const taskSource = pgEnum('task_source', ['web', 'telegram', 'zalo', 'schedule']);
export const taskStatus = pgEnum('task_status', [
  'collecting',
  'queued',
  'running',
  /** Stopped before an action that needs approval (change add-approval-inbox D5). */
  'waiting_approval',
  'succeeded',
  'failed',
  'stopped',
  'cancelled',
]);
/** `approval`: the approval card in web chat (change add-approval-inbox D8). */
export const taskMessageRole = pgEnum('task_message_role', [
  'user',
  'worker',
  'notice',
  'approval',
]);
/** Where a conversation lives (change add-channel-telegram, design D4). */
export const conversationKind = pgEnum('chat_conversation_kind', ['web', 'telegram', 'zalo']);
/** Whether a message reached the chat app (design D1a, 0.2 #159). NULL for web / user rows. */
export const deliveryStatus = pgEnum('task_message_delivery_status', [
  'pending',
  'delivered',
  'failed',
]);

/** Why a Task ended as stopped / failed / cancelled (design D5, D6, D9). */
export const STOP_REASONS = [
  'max_steps',
  'max_seconds',
  'max_charge',
  'credit_exhausted',
  'budget_exhausted',
  'runner_lost',
  'error',
  'worker_suspended',
  'worker_offboarded',
  'worker_unavailable',
  'no_access',
  /** Change add-approval-inbox D5: the Approval was rejected / not decided within 72 hours. */
  'approval_rejected',
  'approval_expired',
  /** Change add-connector-google-sheets D8: a connector tool beyond the worker's grant. */
  'permission_denied',
  /** Change add-skill-scripts D2: a skill script ran past its deadline. */
  'script_timeout',
] as const;
export type StopReason = (typeof STOP_REASONS)[number];

const createdAt = timestamp('created_at', { withTimezone: true }).notNull().defaultNow();

/**
 * One open direct conversation per (worker, member, kind); "Cuộc trò chuyện mới" closes it
 * (0.2 #126). A Telegram group has one open conversation with member_id NULL (design D4).
 */
export const chatConversations = pgTable(
  'chat_conversations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    workerId: uuid('worker_id').notNull(),
    /** NULL only for a group conversation (chat_group_id set). */
    memberId: uuid('member_id'),
    status: conversationStatus('status').notNull().default('open'),
    kind: conversationKind('kind').notNull().default('web'),
    /** Bot channels only: the bot and the chat id on the chat app. */
    workerChannelId: uuid('worker_channel_id'),
    externalChatId: text('external_chat_id'),
    chatGroupId: uuid('chat_group_id'),
    createdAt,
    closedAt: timestamp('closed_at', { withTimezone: true }),
  },
  (table) => [
    unique('chat_conversations_company_id_id_unique').on(table.companyId, table.id),
    foreignKey({
      name: 'chat_conversations_company_worker_fk',
      columns: [table.companyId, table.workerId],
      foreignColumns: [workers.companyId, workers.id],
    }),
    foreignKey({
      name: 'chat_conversations_company_member_fk',
      columns: [table.companyId, table.memberId],
      foreignColumns: [members.companyId, members.id],
    }),
    foreignKey({
      name: 'chat_conversations_company_channel_fk',
      columns: [table.companyId, table.workerChannelId],
      foreignColumns: [workerChannels.companyId, workerChannels.id],
    }),
    foreignKey({
      name: 'chat_conversations_company_group_fk',
      columns: [table.companyId, table.chatGroupId],
      foreignColumns: [chatGroups.companyId, chatGroups.id],
    }),
    // Replaces chat_conversations_one_open_uq (design D4): the running release only opens
    // web conversations, which this index still keeps to one per (worker, member).
    uniqueIndex('chat_conversations_one_open_direct_uq')
      .on(table.companyId, table.workerId, table.memberId, table.kind)
      .where(sql`${table.status} = 'open' AND ${table.chatGroupId} IS NULL`),
    uniqueIndex('chat_conversations_one_open_group_uq')
      .on(table.companyId, table.chatGroupId)
      .where(sql`${table.status} = 'open' AND ${table.chatGroupId} IS NOT NULL`),
    check(
      'chat_conversations_shape',
      sql`CASE ${table.kind}
        WHEN 'web' THEN ${table.memberId} IS NOT NULL AND ${table.workerChannelId} IS NULL
          AND ${table.externalChatId} IS NULL AND ${table.chatGroupId} IS NULL
        ELSE ${table.workerChannelId} IS NOT NULL AND ${table.externalChatId} IS NOT NULL
          AND ((${table.chatGroupId} IS NULL) = (${table.memberId} IS NOT NULL))
      END`,
    ),
    check(
      'chat_conversations_closed_at_matches',
      sql`(${table.status} = 'closed') = (${table.closedAt} IS NOT NULL)`,
    ),
  ],
);

export const tasks = pgTable(
  'tasks',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    workerId: uuid('worker_id').notNull(),
    /** NULL for scheduled Tasks (change 8). */
    conversationId: uuid('conversation_id'),
    requestedByMemberId: uuid('requested_by_member_id'),
    source: taskSource('source').notNull(),
    /** The schedule that made this Task (change add-schedules D5); foreign key added in SQL. */
    scheduleId: uuid('schedule_id'),
    status: taskStatus('status').notNull().default('collecting'),
    stopReason: text('stop_reason'),
    /** Model calls so far (one step = one call, design D6). */
    steps: integer('steps').notNull().default(0),
    /** Running total of the Task's CostEntries in đồng; cost_entries stays the source of truth. */
    chargeVnd: bigint('charge_vnd', { mode: 'number' }).notNull().default(0),
    messageCount: integer('message_count').notNull().default(0),
    firstMessageAt: timestamp('first_message_at', { withTimezone: true }),
    lastMessageAt: timestamp('last_message_at', { withTimezone: true }),
    queuedAt: timestamp('queued_at', { withTimezone: true }),
    startedAt: timestamp('started_at', { withTimezone: true }),
    heartbeatAt: timestamp('heartbeat_at', { withTimezone: true }),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    /**
     * The first skill the worker loaded with `load_skill` in this Task: its "kind of work"
     * for the payroll's time estimates (change add-payroll-and-morning-report D3).
     */
    skillId: uuid('skill_id'),
    createdAt,
  },
  (table) => [
    unique('tasks_company_id_id_unique').on(table.companyId, table.id),
    foreignKey({
      name: 'tasks_company_skill_fk',
      columns: [table.companyId, table.skillId],
      foreignColumns: [skills.companyId, skills.id],
    }),
    // Payroll counts Tasks by the month they ended in (change 13 D1).
    index('tasks_company_finished_idx')
      .on(table.companyId, table.finishedAt)
      .where(sql`${table.finishedAt} IS NOT NULL`),
    foreignKey({
      name: 'tasks_company_worker_fk',
      columns: [table.companyId, table.workerId],
      foreignColumns: [workers.companyId, workers.id],
    }),
    foreignKey({
      name: 'tasks_company_conversation_fk',
      columns: [table.companyId, table.conversationId],
      foreignColumns: [chatConversations.companyId, chatConversations.id],
    }),
    foreignKey({
      name: 'tasks_company_requested_by_fk',
      columns: [table.companyId, table.requestedByMemberId],
      foreignColumns: [members.companyId, members.id],
    }),
    index('tasks_company_conversation_idx').on(
      table.companyId,
      table.conversationId,
      table.createdAt,
    ),
    index('tasks_company_worker_created_idx').on(table.companyId, table.workerId, table.createdAt),
    // The reaper looks only at unfinished Tasks (design D9).
    index('tasks_unfinished_idx')
      .on(table.status, table.heartbeatAt)
      .where(sql`${table.status} IN ('collecting', 'queued', 'running')`),
    check(
      'tasks_stop_reason_known',
      sql`${table.stopReason} IS NULL OR ${table.stopReason} IN (${sql.raw(
        STOP_REASONS.map((reason) => `'${reason}'`).join(', '),
      )})`,
    ),
    check(
      'tasks_stop_reason_matches',
      sql`(${table.status} IN ('stopped', 'failed', 'cancelled')) = (${table.stopReason} IS NOT NULL)`,
    ),
    check(
      'tasks_finished_at_matches',
      sql`(${table.status} IN ('succeeded', 'stopped', 'failed', 'cancelled')) = (${table.finishedAt} IS NOT NULL)`,
    ),
    check(
      'tasks_counters_non_negative',
      sql`${table.steps} >= 0 AND ${table.chargeVnd} >= 0 AND ${table.messageCount} >= 0`,
    ),
  ],
);

/**
 * Message content (design D1). `task_id` is NULL for a message the worker did not take as
 * work (fixed reply, 0.2 #134). `seq` orders a conversation: every insert into one
 * conversation holds its advisory lock, so seq order = commit order.
 */
export const taskMessages = pgTable(
  'task_messages',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    seq: bigserial('seq', { mode: 'number' }).notNull(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    conversationId: uuid('conversation_id').notNull(),
    taskId: uuid('task_id'),
    role: taskMessageRole('role').notNull(),
    /** Set by the web for messages it sends, so a resend is recognised (0.2 #135). */
    clientMessageId: uuid('client_message_id'),
    content: text('content').notNull(),
    /** The approval card of a `approval` message (change add-approval-inbox D8). */
    approvalId: uuid('approval_id'),
    /** Who wrote a `user` message in a group conversation (design D10). */
    senderMemberId: uuid('sender_member_id'),
    /** The chat app's message id: replies and "reply to the bot" detection (design D6). */
    externalMessageId: text('external_message_id'),
    deliveryStatus: deliveryStatus('delivery_status'),
    /** The chat app's error code, never message content (design D1a). */
    deliveryError: text('delivery_error'),
    deliveryAttempts: integer('delivery_attempts').notNull().default(0),
    /** "08:00, Thứ 2 – Thứ 6" on the instruction of a scheduled Task (design D5); kept after the schedule is deleted. */
    scheduleLabel: text('schedule_label'),
    // Taken when the row is written (after the conversation lock), not at transaction
    // start, so created_at follows seq.
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .default(sql`clock_timestamp()`),
  },
  (table) => [
    unique('task_messages_company_id_id_unique').on(table.companyId, table.id),
    unique('task_messages_client_message_unique').on(
      table.companyId,
      table.conversationId,
      table.clientMessageId,
    ),
    foreignKey({
      name: 'task_messages_company_conversation_fk',
      columns: [table.companyId, table.conversationId],
      foreignColumns: [chatConversations.companyId, chatConversations.id],
    }),
    foreignKey({
      name: 'task_messages_company_task_fk',
      columns: [table.companyId, table.taskId],
      foreignColumns: [tasks.companyId, tasks.id],
    }),
    index('task_messages_conversation_seq_idx').on(
      table.companyId,
      table.conversationId,
      table.seq,
    ),
    index('task_messages_company_task_idx').on(table.companyId, table.taskId),
    foreignKey({
      name: 'task_messages_company_sender_fk',
      columns: [table.companyId, table.senderMemberId],
      foreignColumns: [members.companyId, members.id],
    }),
    // The reaper looks only at sends still in flight (design D1a).
    index('task_messages_delivery_pending_idx')
      .on(table.createdAt)
      .where(sql`${table.deliveryStatus} = 'pending'`),
    check(
      'task_messages_delivery_only_outgoing',
      sql`${table.deliveryStatus} IS NULL OR ${table.role} <> 'user'`,
    ),
    // No foreign key to approvals here (it would import approvals.ts into tasks.ts in a cycle):
    // migration 0012 adds task_messages_company_approval_fk in SQL.
    check('task_messages_content_length', sql`char_length(${table.content}) BETWEEN 1 AND 8000`),
    check(
      'task_messages_client_id_only_user',
      sql`${table.clientMessageId} IS NULL OR ${table.role} = 'user'`,
    ),
  ],
);

/** "Hết ngân sách" email sent for (worker, month in Vietnam time): at most once (0.2 #129). */
export const workerBudgetAlerts = pgTable(
  'worker_budget_alerts',
  {
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    workerId: uuid('worker_id').notNull(),
    month: text('month').notNull(),
    createdAt,
  },
  (table) => [
    primaryKey({
      name: 'worker_budget_alerts_pk',
      columns: [table.companyId, table.workerId, table.month],
    }),
    foreignKey({
      name: 'worker_budget_alerts_company_worker_fk',
      columns: [table.companyId, table.workerId],
      foreignColumns: [workers.companyId, workers.id],
    }),
    check('worker_budget_alerts_month_format', sql`${table.month} ~ '^[0-9]{4}-[0-9]{2}$'`),
  ],
);
