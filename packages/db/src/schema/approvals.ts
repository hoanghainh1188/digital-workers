import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  foreignKey,
  index,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { workerChannels } from './channels.ts';
import { tasks } from './tasks.ts';
import { companies, members } from './tenancy.ts';
import { workers } from './workers.ts';

/**
 * Approvals (change add-approval-inbox D2, D13). Every table has company_id NOT NULL, RLS
 * ENABLE + FORCE and composite foreign keys. Content columns (payloads, reason, result) are
 * emptied after 90 days (0.2 #019); status, code, who and when are kept like the task log.
 */

export const approverKind = pgEnum('approval_approver_kind', [
  'manager',
  'department_head',
  'owner_admin',
  'member',
]);
export const APPROVAL_STATUSES = [
  'pending',
  'approved',
  'executing',
  'done',
  'failed',
  'rejected',
  'expired',
  'cancelled',
] as const;
export const approvalStatus = pgEnum('approval_status', APPROVAL_STATUSES);
export const approvalDecision = pgEnum('approval_decision', ['approved', 'rejected']);
/** Where someone decided (spec approvals "Nhật ký duyệt"). */
export const approvalVia = pgEnum('approval_via', ['web', 'telegram', 'web_chat', 'zalo']);
/**
 * How an approver was told (design D8). `group`: the plain notice in a Telegram group; `zalo`:
 * a request from the worker's Zalo bot (change add-channel-zalo-dm D8).
 */
export const approvalNoticeVia = pgEnum('approval_notice_via', [
  'telegram',
  'email',
  'web_card',
  'group',
  'zalo',
]);
export const approvalNoticeKind = pgEnum('approval_notice_kind', ['notify', 'remind']);

const createdAt = timestamp('created_at', { withTimezone: true }).notNull().defaultNow();

export const approvalRules = pgTable(
  'approval_rules',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    workerId: uuid('worker_id').notNull(),
    actionKey: text('action_key').notNull(),
    /** A `Condition` of @dw/core, checked with Zod by action (design D2). */
    condition: jsonb('condition').notNull(),
    approverKind: approverKind('approver_kind').notNull(),
    approverMemberId: uuid('approver_member_id'),
    mandatory: boolean('mandatory').notNull().default(false),
    createdByMemberId: uuid('created_by_member_id').notNull(),
    createdAt,
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('approval_rules_company_id_id_unique').on(table.companyId, table.id),
    foreignKey({
      name: 'approval_rules_company_worker_fk',
      columns: [table.companyId, table.workerId],
      foreignColumns: [workers.companyId, workers.id],
    }),
    foreignKey({
      name: 'approval_rules_company_approver_fk',
      columns: [table.companyId, table.approverMemberId],
      foreignColumns: [members.companyId, members.id],
    }),
    foreignKey({
      name: 'approval_rules_company_created_by_fk',
      columns: [table.companyId, table.createdByMemberId],
      foreignColumns: [members.companyId, members.id],
    }),
    // One mandatory rule per action and worker (0.2 #184).
    uniqueIndex('approval_rules_one_mandatory_uq')
      .on(table.companyId, table.workerId, table.actionKey)
      .where(sql`${table.mandatory}`),
    index('approval_rules_worker_idx').on(table.companyId, table.workerId),
    check(
      'approval_rules_member_matches',
      sql`(${table.approverKind} = 'member') = (${table.approverMemberId} IS NOT NULL)`,
    ),
  ],
);

export const approvals = pgTable(
  'approvals',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    taskId: uuid('task_id').notNull(),
    workerId: uuid('worker_id').notNull(),
    /** NULL only for scheduled Tasks (change 8). */
    assignerMemberId: uuid('assigner_member_id'),
    actionKey: text('action_key').notNull(),
    /** 4 characters from ABCDEFGHJKLMNPQRSTUVWXYZ23456789 (spec "Mã việc ngắn"). */
    code: text('code').notNull(),
    /** sha256(action_key + canonical JSON of the parameters), hex (0.2 #194). */
    dedupeKey: text('dedupe_key').notNull(),
    status: approvalStatus('status').notNull().default('pending'),
    proposedPayload: jsonb('proposed_payload'),
    approvedPayload: jsonb('approved_payload'),
    editedByMemberId: uuid('edited_by_member_id'),
    rejectReason: text('reject_reason'),
    resultText: text('result_text'),
    createdAt,
    remindAt: timestamp('remind_at', { withTimezone: true }).notNull(),
    remindedAt: timestamp('reminded_at', { withTimezone: true }),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    executingAt: timestamp('executing_at', { withTimezone: true }),
    executedAt: timestamp('executed_at', { withTimezone: true }),
    /** The assigner was told the outcome (set once before sending: no second message). */
    outcomeNotifiedAt: timestamp('outcome_notified_at', { withTimezone: true }),
    /** Set when the 90-day clean-up emptied the content (0.2 #019). */
    contentPurgedAt: timestamp('content_purged_at', { withTimezone: true }),
  },
  (table) => [
    unique('approvals_company_id_id_unique').on(table.companyId, table.id),
    // At most one Approval per Task (0.2 #187).
    unique('approvals_company_task_unique').on(table.companyId, table.taskId),
    foreignKey({
      name: 'approvals_company_task_fk',
      columns: [table.companyId, table.taskId],
      foreignColumns: [tasks.companyId, tasks.id],
    }),
    foreignKey({
      name: 'approvals_company_worker_fk',
      columns: [table.companyId, table.workerId],
      foreignColumns: [workers.companyId, workers.id],
    }),
    foreignKey({
      name: 'approvals_company_assigner_fk',
      columns: [table.companyId, table.assignerMemberId],
      foreignColumns: [members.companyId, members.id],
    }),
    foreignKey({
      name: 'approvals_company_edited_by_fk',
      columns: [table.companyId, table.editedByMemberId],
      foreignColumns: [members.companyId, members.id],
    }),
    uniqueIndex('approvals_pending_code_uq')
      .on(table.companyId, table.code)
      .where(sql`${table.status} = 'pending'`),
    // No second Approval for the same call while one is open (0.2 #194).
    uniqueIndex('approvals_open_dedupe_uq')
      .on(table.companyId, table.workerId, table.assignerMemberId, table.dedupeKey)
      .where(sql`${table.status} IN ('pending', 'approved', 'executing')`),
    index('approvals_company_status_idx').on(table.companyId, table.status, table.expiresAt),
    index('approvals_company_worker_idx').on(table.companyId, table.workerId, table.status),
    // The sweep looks only at open approvals (design D9).
    index('approvals_open_due_idx')
      .on(table.status, table.expiresAt)
      .where(sql`${table.status} IN ('pending', 'executing')`),
    check('approvals_code_format', sql`${table.code} ~ '^[A-HJ-NP-Z2-9]{4}$'`),
    check(
      'approvals_reject_reason_length',
      sql`${table.rejectReason} IS NULL OR char_length(${table.rejectReason}) <= 500`,
    ),
    check(
      'approvals_payload_kept',
      sql`${table.contentPurgedAt} IS NOT NULL OR ${table.proposedPayload} IS NOT NULL`,
    ),
  ],
);

/** One row per approver group (0.2 #176): each must approve once; any rejection rejects. */
export const approvalRequirements = pgTable(
  'approval_requirements',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    approvalId: uuid('approval_id').notNull(),
    approverKind: approverKind('approver_kind').notNull(),
    approverMemberId: uuid('approver_member_id'),
    /** `ApprovalReason[]` of @dw/core: why this group must approve. */
    reasons: jsonb('reasons').notNull(),
    decision: approvalDecision('decision'),
    decidedByMemberId: uuid('decided_by_member_id'),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    via: approvalVia('via'),
  },
  (table) => [
    unique('approval_requirements_company_id_id_unique').on(table.companyId, table.id),
    foreignKey({
      name: 'approval_requirements_company_approval_fk',
      columns: [table.companyId, table.approvalId],
      foreignColumns: [approvals.companyId, approvals.id],
    }),
    foreignKey({
      name: 'approval_requirements_company_approver_fk',
      columns: [table.companyId, table.approverMemberId],
      foreignColumns: [members.companyId, members.id],
    }),
    foreignKey({
      name: 'approval_requirements_company_decided_by_fk',
      columns: [table.companyId, table.decidedByMemberId],
      foreignColumns: [members.companyId, members.id],
    }),
    index('approval_requirements_approval_idx').on(table.companyId, table.approvalId),
    check(
      'approval_requirements_member_matches',
      sql`(${table.approverKind} = 'member') = (${table.approverMemberId} IS NOT NULL)`,
    ),
    check(
      'approval_requirements_decision_complete',
      sql`(${table.decision} IS NULL) = (${table.decidedByMemberId} IS NULL)
        AND (${table.decision} IS NULL) = (${table.decidedAt} IS NULL)
        AND (${table.decision} IS NULL) = (${table.via} IS NULL)`,
    ),
  ],
);

/** Each notice sent about an Approval: reminders go the same way, Telegram messages get edited (D8). */
export const approvalNotifications = pgTable(
  'approval_notifications',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    approvalId: uuid('approval_id').notNull(),
    /** NULL for the plain notice in a group. */
    memberId: uuid('member_id'),
    via: approvalNoticeVia('via').notNull(),
    kind: approvalNoticeKind('kind').notNull(),
    workerChannelId: uuid('worker_channel_id'),
    externalChatId: text('external_chat_id'),
    externalMessageId: text('external_message_id'),
    createdAt,
  },
  (table) => [
    unique('approval_notifications_company_id_id_unique').on(table.companyId, table.id),
    foreignKey({
      name: 'approval_notifications_company_approval_fk',
      columns: [table.companyId, table.approvalId],
      foreignColumns: [approvals.companyId, approvals.id],
    }),
    foreignKey({
      name: 'approval_notifications_company_member_fk',
      columns: [table.companyId, table.memberId],
      foreignColumns: [members.companyId, members.id],
    }),
    foreignKey({
      name: 'approval_notifications_company_channel_fk',
      columns: [table.companyId, table.workerChannelId],
      foreignColumns: [workerChannels.companyId, workerChannels.id],
    }),
    // A retried job never tells the same person twice (design D8).
    uniqueIndex('approval_notifications_once_uq')
      .on(table.approvalId, table.memberId, table.kind)
      .where(sql`${table.memberId} IS NOT NULL`),
    index('approval_notifications_approval_idx').on(table.companyId, table.approvalId),
  ],
);
