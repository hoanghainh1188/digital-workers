import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  foreignKey,
  index,
  pgEnum,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { chatGroups } from './channels.ts';
import { tasks } from './tasks.ts';
import { companies, members } from './tenancy.ts';
import { workers } from './workers.ts';

/**
 * Worker schedules (change add-schedules, design D1–D12). Typed columns, no cron; times are
 * Vietnam time (UTC+7). Every table has company_id NOT NULL, RLS ENABLE + FORCE and
 * composite foreign keys. `tasks.schedule_id` points here (foreign key added in SQL, 0013).
 */

export const scheduleRepeat = pgEnum('schedule_repeat', ['daily', 'weekly', 'monthly']);
export const scheduleDestination = pgEnum('schedule_destination', ['web', 'telegram_dm', 'group']);
/** `task`: a Task was created; `skipped` / `failed`: none was (design D3). */
export const scheduleRunOutcome = pgEnum('schedule_run_outcome', ['task', 'skipped', 'failed']);

/** Why a run was skipped / failed at its due time (design D3). */
export const SCHEDULE_RUN_REASONS = [
  'late',
  'worker_paused',
  'previous_running',
  'credit_exhausted',
  'budget_exhausted',
  'owner_no_access',
  'destination_unavailable',
] as const;
export type ScheduleRunReason = (typeof SCHEDULE_RUN_REASONS)[number];

/** Why a schedule was turned off by the system (design D7, 0.2 #204). */
export const SCHEDULE_DISABLED_REASONS = ['failures', 'owner_no_access'] as const;
export type ScheduleDisabledReason = (typeof SCHEDULE_DISABLED_REASONS)[number];

const createdAt = timestamp('created_at', { withTimezone: true }).notNull().defaultNow();
const inList = (values: readonly string[]) =>
  sql.raw(values.map((value) => `'${value}'`).join(', '));

export const workerSchedules = pgTable(
  'worker_schedules',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    workerId: uuid('worker_id').notNull(),
    repeat: scheduleRepeat('repeat').notNull(),
    /** Bit 0 = Monday … bit 6 = Sunday; `weekly` only. */
    weekdays: smallint('weekdays'),
    /** 1–28, or 0 = the last day of the month; `monthly` only. */
    monthDay: smallint('month_day'),
    minuteOfDay: smallint('minute_of_day').notNull(),
    /** NULL once the schedule is deleted (design D9). */
    instruction: text('instruction'),
    destination: scheduleDestination('destination').notNull(),
    chatGroupId: uuid('chat_group_id'),
    /** Who last saved time / repeat / instruction / destination; toggling keeps it (D4). */
    ownerMemberId: uuid('owner_member_id').notNull(),
    enabled: boolean('enabled').notNull().default(true),
    failureStreak: smallint('failure_streak').notNull().default(0),
    disabledReason: text('disabled_reason'),
    /** Always the next due time (design D2). */
    nextRunAt: timestamp('next_run_at', { withTimezone: true }).notNull(),
    createdAt,
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (table) => [
    unique('worker_schedules_company_id_id_unique').on(table.companyId, table.id),
    foreignKey({
      name: 'worker_schedules_company_worker_fk',
      columns: [table.companyId, table.workerId],
      foreignColumns: [workers.companyId, workers.id],
    }),
    foreignKey({
      name: 'worker_schedules_company_owner_fk',
      columns: [table.companyId, table.ownerMemberId],
      foreignColumns: [members.companyId, members.id],
    }),
    foreignKey({
      name: 'worker_schedules_company_group_fk',
      columns: [table.companyId, table.chatGroupId],
      foreignColumns: [chatGroups.companyId, chatGroups.id],
    }),
    index('worker_schedules_worker_idx').on(table.companyId, table.workerId),
    // The tick reads only live, enabled schedules (design D2).
    index('worker_schedules_due_idx')
      .on(table.nextRunAt)
      .where(sql`${table.enabled} AND ${table.deletedAt} IS NULL`),
    check(
      'worker_schedules_weekdays_matches',
      sql`(${table.repeat} = 'weekly') = (${table.weekdays} IS NOT NULL)
        AND (${table.weekdays} IS NULL OR ${table.weekdays} BETWEEN 1 AND 127)`,
    ),
    check(
      'worker_schedules_month_day_matches',
      sql`(${table.repeat} = 'monthly') = (${table.monthDay} IS NOT NULL)
        AND (${table.monthDay} IS NULL OR ${table.monthDay} BETWEEN 0 AND 28)`,
    ),
    check(
      'worker_schedules_minute_step',
      sql`${table.minuteOfDay} BETWEEN 0 AND 1425 AND ${table.minuteOfDay} % 15 = 0`,
    ),
    check(
      'worker_schedules_instruction_kept',
      sql`(${table.deletedAt} IS NULL) = (${table.instruction} IS NOT NULL)
        AND (${table.instruction} IS NULL OR char_length(${table.instruction}) BETWEEN 1 AND 2000)`,
    ),
    check(
      'worker_schedules_group_matches',
      sql`(${table.destination} = 'group') = (${table.chatGroupId} IS NOT NULL)`,
    ),
    check('worker_schedules_deleted_off', sql`${table.deletedAt} IS NULL OR NOT ${table.enabled}`),
    check('worker_schedules_streak_non_negative', sql`${table.failureStreak} >= 0`),
    check(
      'worker_schedules_disabled_reason_known',
      sql`${table.disabledReason} IS NULL OR ${table.disabledReason} IN (${inList(SCHEDULE_DISABLED_REASONS)})`,
    ),
  ],
);

/** One row per (schedule, due time): the exactly-once guard (design D2). Kept 1 year. */
export const scheduleRuns = pgTable(
  'schedule_runs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    scheduleId: uuid('schedule_id').notNull(),
    workerId: uuid('worker_id').notNull(),
    dueAt: timestamp('due_at', { withTimezone: true }).notNull(),
    outcome: scheduleRunOutcome('outcome').notNull(),
    reason: text('reason'),
    taskId: uuid('task_id'),
    /** Set when the manager was told of this run's failure (design D6). */
    notifiedAt: timestamp('notified_at', { withTimezone: true }),
    createdAt,
  },
  (table) => [
    unique('schedule_runs_company_id_id_unique').on(table.companyId, table.id),
    unique('schedule_runs_schedule_due_unique').on(table.scheduleId, table.dueAt),
    foreignKey({
      name: 'schedule_runs_company_schedule_fk',
      columns: [table.companyId, table.scheduleId],
      foreignColumns: [workerSchedules.companyId, workerSchedules.id],
    }),
    foreignKey({
      name: 'schedule_runs_company_worker_fk',
      columns: [table.companyId, table.workerId],
      foreignColumns: [workers.companyId, workers.id],
    }),
    foreignKey({
      name: 'schedule_runs_company_task_fk',
      columns: [table.companyId, table.taskId],
      foreignColumns: [tasks.companyId, tasks.id],
    }),
    index('schedule_runs_worker_due_idx').on(table.companyId, table.workerId, table.dueAt),
    index('schedule_runs_task_idx').on(table.companyId, table.taskId),
    index('schedule_runs_created_idx').on(table.createdAt),
    check(
      'schedule_runs_task_matches',
      sql`(${table.outcome} = 'task') = (${table.taskId} IS NOT NULL)
        AND (${table.outcome} = 'task') = (${table.reason} IS NULL)`,
    ),
    check(
      'schedule_runs_reason_known',
      sql`${table.reason} IS NULL OR ${table.reason} IN (${inList(SCHEDULE_RUN_REASONS)})`,
    ),
  ],
);

/** "Hết hạn thử việc" email sent for (worker, ends_on): at most once (design D12, 0.2 #202). */
export const workerProbationReminders = pgTable(
  'worker_probation_reminders',
  {
    companyId: uuid('company_id')
      .notNull()
      .references(() => companies.id),
    workerId: uuid('worker_id').notNull(),
    endsOn: date('ends_on', { mode: 'string' }).notNull(),
    createdAt,
  },
  (table) => [
    primaryKey({
      name: 'worker_probation_reminders_pk',
      columns: [table.companyId, table.workerId, table.endsOn],
    }),
    foreignKey({
      name: 'worker_probation_reminders_company_worker_fk',
      columns: [table.companyId, table.workerId],
      foreignColumns: [workers.companyId, workers.id],
    }),
  ],
);
