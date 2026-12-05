import { sql } from 'drizzle-orm';
import {
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { skillRisk, skills, skillVersions } from './skills.ts';
import { companies, members } from './tenancy.ts';
import { workerPromotionRequests, workers } from './workers.ts';

/**
 * Reviews and post-official monitoring (change add-review-and-scanner D2). Every table has
 * company_id NOT NULL, RLS ENABLE + FORCE and composite foreign keys. `findings` and
 * `metrics` hold codes, levels, paths, line numbers, masked excerpts and numbers only.
 */

export const reviewKind = pgEnum('review_kind', [
  'promotion',
  'skill_assignment',
  'skill_version',
  'grant_raise',
]);
export const reviewStatus = pgEnum('review_status', [
  'pending',
  'approved',
  'rejected',
  'superseded',
]);
export const reviewDecisionMode = pgEnum('review_decision_mode', ['quick', 'full']);
export const workerAlertKind = pgEnum('worker_alert_kind', [
  'cost_spike',
  'repeated_failures',
  'connector_denials',
  'connector_volume',
  'stranger_messages',
]);

const createdAt = timestamp('created_at', { withTimezone: true }).notNull().defaultNow();

export const reviews = pgTable(
  'reviews',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    kind: reviewKind('kind').notNull(),
    status: reviewStatus('status').notNull().default('pending'),
    workerId: uuid('worker_id'),
    skillId: uuid('skill_id'),
    skillVersionId: uuid('skill_version_id'),
    resourceId: uuid('resource_id'),
    /** grant_raise: { fromLevel, toLevel }; skill_assignment: { assignmentId }; promotion: { note }. */
    subject: jsonb('subject').notNull().default({}),
    scannerVersion: integer('scanner_version'),
    scanRevision: integer('scan_revision').notNull().default(0),
    /** NULL = not scanned yet (copied from before change 11, D10). */
    findings: jsonb('findings'),
    risk: skillRisk('risk').notNull().default('low'),
    finalRisk: skillRisk('final_risk'),
    decisionMode: reviewDecisionMode('decision_mode'),
    note: text('note'),
    rejectReason: text('reject_reason'),
    acknowledged: jsonb('acknowledged'),
    requestedByMemberId: uuid('requested_by_member_id').notNull(),
    decidedByMemberId: uuid('decided_by_member_id'),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    legacyPromotionRequestId: uuid('legacy_promotion_request_id'),
    createdAt,
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('reviews_company_id_id_unique').on(table.companyId, table.id),
    foreignKey({
      name: 'reviews_company_worker_fk',
      columns: [table.companyId, table.workerId],
      foreignColumns: [workers.companyId, workers.id],
    }),
    foreignKey({
      name: 'reviews_company_skill_fk',
      columns: [table.companyId, table.skillId],
      foreignColumns: [skills.companyId, skills.id],
    }),
    foreignKey({
      name: 'reviews_company_version_fk',
      columns: [table.companyId, table.skillVersionId],
      foreignColumns: [skillVersions.companyId, skillVersions.id],
    }),
    // FK (company_id, resource_id) → connector_resources ON DELETE SET NULL (resource_id) is
    // added by hand in the migration: a removed file keeps its decided reviews.
    foreignKey({
      name: 'reviews_company_requested_by_fk',
      columns: [table.companyId, table.requestedByMemberId],
      foreignColumns: [members.companyId, members.id],
    }),
    foreignKey({
      name: 'reviews_company_decided_by_fk',
      columns: [table.companyId, table.decidedByMemberId],
      foreignColumns: [members.companyId, members.id],
    }),
    foreignKey({
      name: 'reviews_company_legacy_request_fk',
      columns: [table.companyId, table.legacyPromotionRequestId],
      foreignColumns: [workerPromotionRequests.companyId, workerPromotionRequests.id],
    }),
    // At most one pending review per subject (spec "Một Review đang chờ cho mỗi đối tượng").
    uniqueIndex('reviews_pending_promotion_uq')
      .on(table.companyId, table.workerId)
      .where(sql`${table.status} = 'pending' AND ${table.kind} = 'promotion'`),
    uniqueIndex('reviews_pending_assignment_uq')
      .on(table.companyId, table.workerId, table.skillId)
      .where(sql`${table.status} = 'pending' AND ${table.kind} = 'skill_assignment'`),
    uniqueIndex('reviews_pending_version_uq')
      .on(table.companyId, table.skillVersionId)
      .where(sql`${table.status} = 'pending' AND ${table.kind} = 'skill_version'`),
    uniqueIndex('reviews_pending_grant_uq')
      .on(table.companyId, table.workerId, table.resourceId)
      .where(sql`${table.status} = 'pending' AND ${table.kind} = 'grant_raise'`),
    index('reviews_status_idx').on(table.companyId, table.status, table.createdAt),
    index('reviews_worker_idx').on(table.companyId, table.workerId),
    check(
      'reviews_subject_columns',
      sql`CASE ${table.kind}
        WHEN 'promotion' THEN ${table.workerId} IS NOT NULL
        WHEN 'skill_assignment' THEN ${table.workerId} IS NOT NULL AND ${table.skillId} IS NOT NULL
        WHEN 'skill_version' THEN ${table.skillId} IS NOT NULL AND ${table.skillVersionId} IS NOT NULL
        WHEN 'grant_raise' THEN ${table.workerId} IS NOT NULL
      END`,
    ),
    check(
      'reviews_decided',
      sql`(${table.status} IN ('approved', 'rejected')) = (${table.decidedByMemberId} IS NOT NULL)`,
    ),
    check(
      'reviews_rejected_has_reason',
      sql`${table.status} <> 'rejected' OR ${table.rejectReason} IS NOT NULL`,
    ),
    check(
      'reviews_approved_has_mode',
      sql`${table.status} <> 'approved' OR (${table.decisionMode} IS NOT NULL AND ${table.finalRisk} IS NOT NULL)`,
    ),
    check('reviews_note_length', sql`${table.note} IS NULL OR char_length(${table.note}) <= 1000`),
  ],
);

/** Who opened a review's detail (D6: a full review needs the approver's own view). */
export const reviewViews = pgTable(
  'review_views',
  {
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    reviewId: uuid('review_id').notNull(),
    memberId: uuid('member_id').notNull(),
    firstViewedAt: timestamp('first_viewed_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ name: 'review_views_pk', columns: [table.reviewId, table.memberId] }),
    foreignKey({
      name: 'review_views_company_review_fk',
      columns: [table.companyId, table.reviewId],
      foreignColumns: [reviews.companyId, reviews.id],
    }),
    foreignKey({
      name: 'review_views_company_member_fk',
      columns: [table.companyId, table.memberId],
      foreignColumns: [members.companyId, members.id],
    }),
  ],
);

/** One alert per kind per worker per day (D12, 0.2 #237). */
export const workerAlerts = pgTable(
  'worker_alerts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    workerId: uuid('worker_id').notNull(),
    kind: workerAlertKind('kind').notNull(),
    day: date('day', { mode: 'string' }).notNull(),
    metrics: jsonb('metrics').notNull(),
    createdAt,
    resolvedByMemberId: uuid('resolved_by_member_id'),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
    resolveNote: text('resolve_note'),
  },
  (table) => [
    unique('worker_alerts_company_id_id_unique').on(table.companyId, table.id),
    unique('worker_alerts_once_per_day').on(table.companyId, table.workerId, table.kind, table.day),
    foreignKey({
      name: 'worker_alerts_company_worker_fk',
      columns: [table.companyId, table.workerId],
      foreignColumns: [workers.companyId, workers.id],
    }),
    foreignKey({
      name: 'worker_alerts_company_resolved_by_fk',
      columns: [table.companyId, table.resolvedByMemberId],
      foreignColumns: [members.companyId, members.id],
    }),
    check(
      'worker_alerts_resolved_by_matches',
      sql`(${table.resolvedAt} IS NULL) = (${table.resolvedByMemberId} IS NULL)`,
    ),
    check(
      'worker_alerts_note_length',
      sql`${table.resolveNote} IS NULL OR char_length(${table.resolveNote}) <= 500`,
    ),
  ],
);

/** Counters the monitor job reads (D12); upserted `+1` by the runner and the webhook. */
export const workerActivityDaily = pgTable(
  'worker_activity_daily',
  {
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    workerId: uuid('worker_id').notNull(),
    day: date('day', { mode: 'string' }).notNull(),
    connectorCalls: integer('connector_calls').notNull().default(0),
    strangerMessages: integer('stranger_messages').notNull().default(0),
  },
  (table) => [
    primaryKey({
      name: 'worker_activity_daily_pk',
      columns: [table.companyId, table.workerId, table.day],
    }),
    foreignKey({
      name: 'worker_activity_daily_company_worker_fk',
      columns: [table.companyId, table.workerId],
      foreignColumns: [workers.companyId, workers.id],
    }),
    check(
      'worker_activity_daily_counts',
      sql`${table.connectorCalls} >= 0 AND ${table.strangerMessages} >= 0`,
    ),
  ],
);

export const reviewNoticeKind = pgEnum('review_notice_kind', ['requested', 'decided']);

/**
 * Emails a review owes (D13), written in the transaction that created or decided it, so a
 * rolled-back request owes nothing. The runner claims a row (`sent_at`) before sending:
 * a failed send is logged and not sent again.
 */
export const reviewNotices = pgTable(
  'review_notices',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    reviewId: uuid('review_id').notNull(),
    kind: reviewNoticeKind('kind').notNull(),
    createdAt,
    sentAt: timestamp('sent_at', { withTimezone: true }),
  },
  (table) => [
    foreignKey({
      name: 'review_notices_company_review_fk',
      columns: [table.companyId, table.reviewId],
      foreignColumns: [reviews.companyId, reviews.id],
    }),
    index('review_notices_unsent_idx')
      .on(table.companyId, table.createdAt)
      .where(sql`${table.sentAt} IS NULL`),
  ],
);
