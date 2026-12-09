import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  customType,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { reviews } from './reviews.ts';
import { skills, skillVersions } from './skills.ts';
import { tasks } from './tasks.ts';
import { companies, members } from './tenancy.ts';
import { workers } from './workers.ts';

/**
 * Skill script runs in the provider's sandbox (change add-skill-scripts D6). Every table has
 * company_id NOT NULL, composite foreign keys and RLS ENABLE + FORCE (migration).
 */

const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType: () => 'bytea',
});

export const SKILL_RUN_STATUSES = [
  'running',
  'succeeded',
  'timed_out',
  'stopped',
  'output_too_large',
  'failed',
] as const;
export type SkillRunStatus = (typeof SKILL_RUN_STATUSES)[number];

const statusList = SKILL_RUN_STATUSES.map((s) => `'${s}'`).join(', ');

export const skillRuns = pgTable(
  'skill_runs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    skillId: uuid('skill_id').notNull(),
    skillVersionId: uuid('skill_version_id').notNull(),
    workerId: uuid('worker_id'),
    taskId: uuid('task_id'),
    reviewId: uuid('review_id'),
    startedByMemberId: uuid('started_by_member_id'),
    script: text('script').notNull(),
    status: text('status').notNull().default('running'),
    errorCode: text('error_code'),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
    endedAt: timestamp('ended_at', { withTimezone: true }),
    /** Set once by the job that takes the run (D9): the sweep measures from it. */
    claimedAt: timestamp('claimed_at', { withTimezone: true }),
    /** Review scan the trial ran against (D7); NULL for real runs. */
    scanRevision: integer('scan_revision'),
    chargeMicroVnd: bigint('charge_microvnd', { mode: 'bigint' }).notNull().default(sql`0`),
    logTail: text('log_tail'),
    /** Free-form request (trials, official workers); null for probation (D5). */
    request: text('request'),
    provider: text('provider').notNull().default('anthropic'),
    /** Provider-side ids only (skill, files), never content (D1). */
    providerRefs: jsonb('provider_refs').notNull().default({}),
    cleanupPending: boolean('cleanup_pending').notNull().default(false),
    stopRequested: boolean('stop_requested').notNull().default(false),
  },
  (table) => [
    unique('skill_runs_company_id_id_unique').on(table.companyId, table.id),
    foreignKey({
      name: 'skill_runs_company_version_fk',
      columns: [table.companyId, table.skillId, table.skillVersionId],
      foreignColumns: [skillVersions.companyId, skillVersions.skillId, skillVersions.id],
    }),
    foreignKey({
      name: 'skill_runs_company_skill_fk',
      columns: [table.companyId, table.skillId],
      foreignColumns: [skills.companyId, skills.id],
    }),
    foreignKey({
      name: 'skill_runs_company_worker_fk',
      columns: [table.companyId, table.workerId],
      foreignColumns: [workers.companyId, workers.id],
    }),
    foreignKey({
      name: 'skill_runs_company_task_fk',
      columns: [table.companyId, table.taskId],
      foreignColumns: [tasks.companyId, tasks.id],
    }),
    foreignKey({
      name: 'skill_runs_company_review_fk',
      columns: [table.companyId, table.reviewId],
      foreignColumns: [reviews.companyId, reviews.id],
    }),
    foreignKey({
      name: 'skill_runs_company_started_by_fk',
      columns: [table.companyId, table.startedByMemberId],
      foreignColumns: [members.companyId, members.id],
    }),
    // One trial at a time per review (spec "Ai chạy thử script").
    uniqueIndex('skill_runs_one_running_trial_uq')
      .on(table.companyId, table.reviewId)
      .where(sql`${table.status} = 'running' AND ${table.reviewId} IS NOT NULL`),
    index('skill_runs_task_idx').on(table.companyId, table.taskId),
    index('skill_runs_review_idx').on(table.companyId, table.reviewId, table.startedAt),
    index('skill_runs_cleanup_idx')
      .on(table.startedAt)
      .where(sql`${table.cleanupPending} OR ${table.status} = 'running'`),
    check('skill_runs_status', sql.raw(`"skill_runs"."status" IN (${statusList})`)),
    check(
      'skill_runs_owner_shape',
      sql`(${table.taskId} IS NOT NULL AND ${table.workerId} IS NOT NULL AND ${table.reviewId} IS NULL AND ${table.startedByMemberId} IS NULL AND ${table.scanRevision} IS NULL)
        OR (${table.taskId} IS NULL AND ${table.reviewId} IS NOT NULL AND ${table.startedByMemberId} IS NOT NULL AND ${table.scanRevision} IS NOT NULL)`,
    ),
    check('skill_runs_ended', sql`(${table.status} = 'running') = (${table.endedAt} IS NULL)`),
    check('skill_runs_charge', sql`${table.chargeMicroVnd} >= 0`),
    check(
      'skill_runs_request_length',
      sql`${table.request} IS NULL OR char_length(${table.request}) <= 2000`,
    ),
    check(
      'skill_runs_log_tail_length',
      sql`${table.logTail} IS NULL OR octet_length(${table.logTail}) <= 4096`,
    ),
  ],
);

export const skillRunFiles = pgTable(
  'skill_run_files',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    runId: uuid('run_id').notNull(),
    direction: text('direction').notNull(),
    filename: text('filename').notNull(),
    mediaType: text('media_type').notNull(),
    size: integer('size').notNull(),
    sha256: text('sha256').notNull(),
    /** NULL once purged (90 days, D11). */
    content: bytea('content'),
    purgedAt: timestamp('purged_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('skill_run_files_company_id_id_unique').on(table.companyId, table.id),
    unique('skill_run_files_run_name_unique').on(
      table.companyId,
      table.runId,
      table.direction,
      table.filename,
    ),
    foreignKey({
      name: 'skill_run_files_company_run_fk',
      columns: [table.companyId, table.runId],
      foreignColumns: [skillRuns.companyId, skillRuns.id],
    }),
    index('skill_run_files_created_idx')
      .on(table.createdAt)
      .where(sql`${table.content} IS NOT NULL`),
    check('skill_run_files_direction', sql`${table.direction} IN ('in', 'out')`),
    check('skill_run_files_size', sql`${table.size} >= 0`),
    check(
      'skill_run_files_purged',
      sql`(${table.purgedAt} IS NULL) = (${table.content} IS NOT NULL)`,
    ),
  ],
);

/** Which scripts/ file an approver opened, per scan (D6: a rescan voids old marks). */
export const reviewScriptViews = pgTable(
  'review_script_views',
  {
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    reviewId: uuid('review_id').notNull(),
    memberId: uuid('member_id').notNull(),
    path: text('path').notNull(),
    scanRevision: integer('scan_revision').notNull(),
    viewedAt: timestamp('viewed_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({
      name: 'review_script_views_pk',
      columns: [table.companyId, table.reviewId, table.memberId, table.path, table.scanRevision],
    }),
    foreignKey({
      name: 'review_script_views_company_review_fk',
      columns: [table.companyId, table.reviewId],
      foreignColumns: [reviews.companyId, reviews.id],
    }),
    foreignKey({
      name: 'review_script_views_company_member_fk',
      columns: [table.companyId, table.memberId],
      foreignColumns: [members.companyId, members.id],
    }),
  ],
);

/** Fake input files for trial runs (D6); deleted on decision or after 30 days (D11). */
export const reviewTrialFiles = pgTable(
  'review_trial_files',
  {
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    reviewId: uuid('review_id').notNull(),
    filename: text('filename').notNull(),
    mediaType: text('media_type').notNull(),
    size: integer('size').notNull(),
    content: bytea('content').notNull(),
    uploadedByMemberId: uuid('uploaded_by_member_id').notNull(),
    uploadedAt: timestamp('uploaded_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({
      name: 'review_trial_files_pk',
      columns: [table.companyId, table.reviewId, table.filename],
    }),
    foreignKey({
      name: 'review_trial_files_company_review_fk',
      columns: [table.companyId, table.reviewId],
      foreignColumns: [reviews.companyId, reviews.id],
    }),
    foreignKey({
      name: 'review_trial_files_company_member_fk',
      columns: [table.companyId, table.uploadedByMemberId],
      foreignColumns: [members.companyId, members.id],
    }),
    index('review_trial_files_uploaded_idx').on(table.uploadedAt),
    check('review_trial_files_size', sql`${table.size} >= 0`),
  ],
);
