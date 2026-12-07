import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  pgEnum,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { workerChannels } from './channels.ts';
import { skills } from './skills.ts';
import { companies, members } from './tenancy.ts';
import { workers } from './workers.ts';

/**
 * Payroll and morning report (change add-payroll-and-morning-report, design D3 – D5, D8,
 * D10). Every table has company_id, RLS ENABLE + FORCE (migration 0019) and composite
 * foreign keys, so no row can point at another company.
 */

const createdAt = timestamp('created_at', { withTimezone: true }).notNull().defaultNow();

/** Minutes one Task of a kind saves; skill_id NULL = the worker's default ("việc khác"). */
export const workTimeEstimates = pgTable(
  'work_time_estimates',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    workerId: uuid('worker_id').notNull(),
    skillId: uuid('skill_id'),
    minutes: smallint('minutes').notNull(),
    updatedByMemberId: uuid('updated_by_member_id'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'work_time_estimates_company_worker_fk',
      columns: [table.companyId, table.workerId],
      foreignColumns: [workers.companyId, workers.id],
    }),
    foreignKey({
      name: 'work_time_estimates_company_skill_fk',
      columns: [table.companyId, table.skillId],
      foreignColumns: [skills.companyId, skills.id],
    }),
    foreignKey({
      name: 'work_time_estimates_company_updated_by_fk',
      columns: [table.companyId, table.updatedByMemberId],
      foreignColumns: [members.companyId, members.id],
    }),
    // One estimate per (worker, skill) and one default per worker (D3).
    uniqueIndex('work_time_estimates_skill_uq')
      .on(table.companyId, table.workerId, table.skillId)
      .where(sql`${table.skillId} IS NOT NULL`),
    uniqueIndex('work_time_estimates_default_uq')
      .on(table.companyId, table.workerId)
      .where(sql`${table.skillId} IS NULL`),
    check('work_time_estimates_minutes_range', sql`${table.minutes} BETWEEN 1 AND 480`),
  ],
);

/** "Đã dùng 80% ngân sách" email sent for (worker, Vietnam month): at most once (D4). */
export const workerBudgetWarnings = pgTable(
  'worker_budget_warnings',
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
      name: 'worker_budget_warnings_pk',
      columns: [table.companyId, table.workerId, table.month],
    }),
    foreignKey({
      name: 'worker_budget_warnings_company_worker_fk',
      columns: [table.companyId, table.workerId],
      foreignColumns: [workers.companyId, workers.id],
    }),
    check('worker_budget_warnings_month_format', sql`${table.month} ~ '^[0-9]{4}-[0-9]{2}$'`),
  ],
);

export const MORNING_REPORT_DAYS = ['weekdays', 'mon_sat', 'daily'] as const;
export type MorningReportDays = (typeof MORNING_REPORT_DAYS)[number];

/** A member's own morning report settings (D5). No row = the role's default. */
export const morningReportSettings = pgTable(
  'morning_report_settings',
  {
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    memberId: uuid('member_id').primaryKey(),
    enabled: boolean('enabled').notNull(),
    /** Minutes after midnight, Vietnam time: 06:00 – 10:00 every 30 minutes. */
    sendMinute: smallint('send_minute').notNull(),
    days: text('days').$type<MorningReportDays>().notNull(),
    /** The Telegram bot the report goes through; NULL = email (D7). */
    telegramWorkerChannelId: uuid('telegram_worker_channel_id'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: 'morning_report_settings_company_member_fk',
      columns: [table.companyId, table.memberId],
      foreignColumns: [members.companyId, members.id],
    }),
    foreignKey({
      name: 'morning_report_settings_company_channel_fk',
      columns: [table.companyId, table.telegramWorkerChannelId],
      foreignColumns: [workerChannels.companyId, workerChannels.id],
    }),
    check(
      'morning_report_settings_send_minute',
      sql`${table.sendMinute} BETWEEN 360 AND 600 AND ${table.sendMinute} % 30 = 0`,
    ),
    check('morning_report_settings_days', sql`${table.days} IN ('weekdays', 'mon_sat', 'daily')`),
  ],
);

export const morningReportSendKind = pgEnum('morning_report_send_kind', ['daily', 'test']);
export const morningReportSendStatus = pgEnum('morning_report_send_status', [
  /** Claimed by one runner, not sent yet. */
  'claimed',
  'sent_telegram',
  'sent_email',
  /** Nothing to report: no message (spec morning-report). */
  'empty',
  'failed',
]);

/**
 * One morning report send (D5, D8, D9): ids and status only, never content. The partial
 * unique index makes the daily report go out exactly once per member and day.
 */
export const morningReportSends = pgTable(
  'morning_report_sends',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    memberId: uuid('member_id').notNull(),
    kind: morningReportSendKind('kind').notNull(),
    status: morningReportSendStatus('status').notNull().default('claimed'),
    /** The Vietnam calendar day the report is for. */
    reportDate: date('report_date', { mode: 'string' }).notNull(),
    /** Telegram sends: the bot, chat and message the approval buttons live on (D8). */
    workerChannelId: uuid('worker_channel_id'),
    chatId: text('chat_id'),
    messageId: text('message_id'),
    approvalIds: uuid('approval_ids').array().notNull().default(sql`'{}'::uuid[]`),
    attempts: integer('attempts').notNull().default(0),
    createdAt,
  },
  (table) => [
    foreignKey({
      name: 'morning_report_sends_company_member_fk',
      columns: [table.companyId, table.memberId],
      foreignColumns: [members.companyId, members.id],
    }),
    foreignKey({
      name: 'morning_report_sends_company_channel_fk',
      columns: [table.companyId, table.workerChannelId],
      foreignColumns: [workerChannels.companyId, workerChannels.id],
    }),
    uniqueIndex('morning_report_sends_daily_uq')
      .on(table.companyId, table.memberId, table.reportDate)
      .where(sql`${table.kind} = 'daily'`),
    index('morning_report_sends_member_created_idx').on(
      table.companyId,
      table.memberId,
      table.createdAt,
    ),
    index('morning_report_sends_message_idx').on(
      table.companyId,
      table.workerChannelId,
      table.chatId,
      table.messageId,
    ),
    check(
      'morning_report_sends_telegram_shape',
      sql`(${table.messageId} IS NULL) OR (${table.workerChannelId} IS NOT NULL AND ${table.chatId} IS NOT NULL)`,
    ),
  ],
);
