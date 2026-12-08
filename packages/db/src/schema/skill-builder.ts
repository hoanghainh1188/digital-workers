import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  customType,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { skills, skillVersions } from './skills.ts';
import { companies, members } from './tenancy.ts';

/**
 * Skill builder (change add-skill-builder-vi, design D3, D4, D7). Sessions are working state
 * only: one per member, deleted on save, discard or after 2 hours idle. `skill_builder_usage`
 * is the durable per-member, per-Vietnam-day spend that outlives sessions (0.2 #285).
 * Every table has company_id, RLS ENABLE + FORCE (migration 0021) and composite foreign keys.
 */

const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType: () => 'bytea',
});

export const SKILL_BUILDER_MODES = ['create', 'edit'] as const;
export type SkillBuilderMode = (typeof SKILL_BUILDER_MODES)[number];

export const skillBuilderSessions = pgTable(
  'skill_builder_sessions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    memberId: uuid('member_id').notNull(),
    mode: text('mode').$type<SkillBuilderMode>().notNull(),
    /** Edit sessions: the skill and the version the session started from (D9). */
    skillId: uuid('skill_id'),
    baseVersionId: uuid('base_version_id'),
    /** Edit sessions: the base version's revision at open, to refuse a stale save (D9). */
    baseRevision: integer('base_revision'),
    skillMd: text('skill_md').notNull(),
    draftRevision: integer('draft_revision').notNull().default(0),
    questionRound: smallint('question_round').notNull().default(0),
    writeNow: boolean('write_now').notNull().default(false),
    /** Turn 1 has run (or is queued): files can no longer change the story's first read. */
    started: boolean('started').notNull().default(false),
    /** Chat history, at most 40 entries (D3). */
    transcript: jsonb('transcript').notNull().default(sql`'[]'::jsonb`),
    /** The assistant's last answer: understood, questions, error (D1, D2). */
    assistant: jsonb('assistant').notNull().default(sql`'{}'::jsonb`),
    /** Up to 5 test data sets (D6). */
    testData: jsonb('test_data').notNull().default(sql`'[]'::jsonb`),
    /** Last trial result per test data id (D5). */
    trials: jsonb('trials').notNull().default(sql`'{}'::jsonb`),
    spentVnd: bigint('spent_vnd', { mode: 'number' }).notNull().default(0),
    trialCount: integer('trial_count').notNull().default(0),
    /** One assistant turn or trial at a time (D4). */
    busyToken: uuid('busy_token'),
    busySince: timestamp('busy_since', { withTimezone: true }),
    busyUntil: timestamp('busy_until', { withTimezone: true }),
    lastActiveAt: timestamp('last_active_at', { withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique('skill_builder_sessions_company_id_id_unique').on(table.companyId, table.id),
    // One open session per member (D3): opening a new one ends the old one first.
    uniqueIndex('skill_builder_sessions_member_uq').on(table.companyId, table.memberId),
    index('skill_builder_sessions_last_active_idx').on(table.lastActiveAt),
    foreignKey({
      name: 'skill_builder_sessions_company_member_fk',
      columns: [table.companyId, table.memberId],
      foreignColumns: [members.companyId, members.id],
    }),
    foreignKey({
      name: 'skill_builder_sessions_company_skill_fk',
      columns: [table.companyId, table.skillId],
      foreignColumns: [skills.companyId, skills.id],
    }),
    foreignKey({
      name: 'skill_builder_sessions_company_base_version_fk',
      columns: [table.companyId, table.skillId, table.baseVersionId],
      foreignColumns: [skillVersions.companyId, skillVersions.skillId, skillVersions.id],
    }),
    check(
      'skill_builder_sessions_mode_shape',
      sql`(${table.mode} = 'create' AND ${table.skillId} IS NULL AND ${table.baseVersionId} IS NULL AND ${table.baseRevision} IS NULL)
        OR (${table.mode} = 'edit' AND ${table.skillId} IS NOT NULL AND ${table.baseVersionId} IS NOT NULL AND ${table.baseRevision} IS NOT NULL)`,
    ),
    check('skill_builder_sessions_question_round', sql`${table.questionRound} BETWEEN 0 AND 3`),
    check('skill_builder_sessions_trial_count', sql`${table.trialCount} >= 0`),
    check('skill_builder_sessions_spent', sql`${table.spentVnd} >= 0`),
    check('skill_builder_sessions_revision', sql`${table.draftRevision} >= 0`),
  ],
);

/** Attached files of a create session (D3). Deleted with the session (ON DELETE CASCADE). */
export const skillBuilderFiles = pgTable(
  'skill_builder_files',
  {
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    sessionId: uuid('session_id').notNull(),
    path: text('path').notNull(),
    content: bytea('content').notNull(),
    size: integer('size').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({
      name: 'skill_builder_files_pk',
      columns: [table.companyId, table.sessionId, table.path],
    }),
    foreignKey({
      name: 'skill_builder_files_company_session_fk',
      columns: [table.companyId, table.sessionId],
      foreignColumns: [skillBuilderSessions.companyId, skillBuilderSessions.id],
    }).onDelete('cascade'),
    check('skill_builder_files_size', sql`${table.size} >= 0`),
  ],
);

/** Spend per member and Vietnam day (D7, 0.2 #285). Never deleted with a session. */
export const skillBuilderUsage = pgTable(
  'skill_builder_usage',
  {
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    memberId: uuid('member_id').notNull(),
    day: date('day', { mode: 'string' }).notNull(),
    spentVnd: bigint('spent_vnd', { mode: 'number' }).notNull().default(0),
    sessions: integer('sessions').notNull().default(0),
  },
  (table) => [
    primaryKey({
      name: 'skill_builder_usage_pk',
      columns: [table.companyId, table.memberId, table.day],
    }),
    foreignKey({
      name: 'skill_builder_usage_company_member_fk',
      columns: [table.companyId, table.memberId],
      foreignColumns: [members.companyId, members.id],
    }),
    check('skill_builder_usage_spent', sql`${table.spentVnd} >= 0`),
    check('skill_builder_usage_sessions', sql`${table.sessions} >= 0`),
  ],
);
