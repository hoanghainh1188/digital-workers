import {
  nextRunAt,
  nextRunNotBefore,
  SCHEDULE_LIMITS,
  type ScheduleDestination,
  type ScheduleRule,
} from '@dw/core';
import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { insertMessage, lockConversation, notifyChat } from './chat.ts';
import type { Database } from './client.ts';
import { channelIdentities, chatGroups, workerChannels } from './schema/channels.ts';
import {
  type ScheduleDisabledReason,
  type ScheduleRunReason,
  scheduleRuns,
  workerProbationReminders,
  workerSchedules,
} from './schema/schedules.ts';
import { chatConversations, tasks } from './schema/tasks.ts';
import { databaseNow, nextRunnable } from './tasks.ts';
import { type CompanyTx, recordAudit } from './tenancy.ts';

/**
 * Worker schedules in the database (change add-schedules, design D2–D9). Every function
 * runs inside `withCompany`; RLS keeps one company from another. Times for due runs come
 * from the caller (`now`), so tests drive a fake clock.
 */

export type ScheduleRow = typeof workerSchedules.$inferSelect;
export type ScheduleRunRow = typeof scheduleRuns.$inferSelect;
export type ScheduleRunOutcome = ScheduleRunRow['outcome'];

/** What a person saves in the schedule form (time, repeat, instruction, destination). */
export interface ScheduleContent extends ScheduleRule {
  readonly instruction: string;
  readonly destination: ScheduleDestination;
  readonly chatGroupId: string | null;
}

export function ruleOf(row: ScheduleRow): ScheduleRule {
  return {
    repeat: row.repeat,
    weekdays: row.weekdays,
    monthDay: row.monthDay,
    minuteOfDay: row.minuteOfDay,
  };
}

const live = isNull(workerSchedules.deletedAt);

/** Schedules of a worker that are not deleted, earliest time of day first. */
export async function listSchedules(tx: CompanyTx, workerId: string): Promise<ScheduleRow[]> {
  return tx
    .select()
    .from(workerSchedules)
    .where(and(eq(workerSchedules.workerId, workerId), live))
    .orderBy(workerSchedules.minuteOfDay, workerSchedules.createdAt);
}

export async function scheduleById(
  tx: CompanyTx,
  workerId: string,
  scheduleId: string,
): Promise<ScheduleRow | null> {
  const [row] = await tx
    .select()
    .from(workerSchedules)
    .where(and(eq(workerSchedules.id, scheduleId), eq(workerSchedules.workerId, workerId), live));
  return row ?? null;
}

/**
 * Creates a schedule, at most 10 per worker counting disabled ones (0.2 #195). The worker
 * row is locked so two saves at once cannot pass the limit together. Null = limit reached.
 */
export async function createSchedule(
  tx: CompanyTx,
  input: {
    readonly companyId: string;
    readonly workerId: string;
    readonly ownerMemberId: string;
    readonly content: ScheduleContent;
    readonly now: Date;
  },
): Promise<ScheduleRow | null> {
  await tx.execute(sql`select 1 from workers where id = ${input.workerId} for update`);
  const [count] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(workerSchedules)
    .where(and(eq(workerSchedules.workerId, input.workerId), live));
  if ((count?.n ?? 0) >= SCHEDULE_LIMITS.perWorker) return null;
  const [row] = await tx
    .insert(workerSchedules)
    .values({
      companyId: input.companyId,
      workerId: input.workerId,
      ownerMemberId: input.ownerMemberId,
      ...contentColumns(input.content),
      nextRunAt: nextRunAt(input.content, input.now),
    })
    .returning();
  if (!row) throw new Error('schedule not inserted');
  return row;
}

function contentColumns(content: ScheduleContent) {
  return {
    repeat: content.repeat,
    weekdays: content.weekdays,
    monthDay: content.monthDay,
    minuteOfDay: content.minuteOfDay,
    instruction: content.instruction,
    destination: content.destination,
    chatGroupId: content.destination === 'group' ? content.chatGroupId : null,
  };
}

/**
 * Saves new content: the editor becomes the owner (design D4) and the next run is counted
 * from `now`. Enabled state is kept.
 */
export async function updateScheduleContent(
  tx: CompanyTx,
  input: {
    readonly scheduleId: string;
    readonly ownerMemberId: string;
    readonly content: ScheduleContent;
    readonly now: Date;
  },
): Promise<ScheduleRow | null> {
  const [row] = await tx
    .update(workerSchedules)
    .set({
      ...contentColumns(input.content),
      ownerMemberId: input.ownerMemberId,
      nextRunAt: nextRunAt(input.content, input.now),
      updatedAt: sql`now()`,
    })
    .where(and(eq(workerSchedules.id, input.scheduleId), live))
    .returning();
  return row ?? null;
}

/**
 * Turns a schedule on or off. Never changes the owner or destination (design D4). Turning
 * on resets the failure count and counts the next run from `now` — no catch-up (#199).
 */
export async function setScheduleEnabled(
  tx: CompanyTx,
  input: { readonly schedule: ScheduleRow; readonly enabled: boolean; readonly now: Date },
): Promise<ScheduleRow | null> {
  const on = input.enabled
    ? {
        enabled: true,
        failureStreak: 0,
        disabledReason: null,
        nextRunAt: nextRunAt(ruleOf(input.schedule), input.now),
      }
    : { enabled: false };
  const [row] = await tx
    .update(workerSchedules)
    .set({ ...on, updatedAt: sql`now()` })
    .where(and(eq(workerSchedules.id, input.schedule.id), live))
    .returning();
  return row ?? null;
}

/** Soft delete (design D9): the instruction is dropped, runs keep pointing at the row. */
export async function deleteSchedule(tx: CompanyTx, scheduleId: string): Promise<boolean> {
  const rows = await tx
    .update(workerSchedules)
    .set({ deletedAt: sql`now()`, instruction: null, enabled: false, updatedAt: sql`now()` })
    .where(and(eq(workerSchedules.id, scheduleId), live))
    .returning({ id: workerSchedules.id });
  return rows.length > 0;
}

/** Offboarding stops every schedule of the worker for good (FR-02-06). */
export async function disableWorkerSchedules(tx: CompanyTx, workerId: string): Promise<number> {
  const rows = await tx
    .update(workerSchedules)
    .set({ enabled: false, updatedAt: sql`now()` })
    .where(and(eq(workerSchedules.workerId, workerId), eq(workerSchedules.enabled, true), live))
    .returning({ id: workerSchedules.id });
  return rows.length;
}

export interface ScheduleRunView {
  readonly id: string;
  readonly scheduleId: string;
  readonly dueAt: Date;
  readonly outcome: ScheduleRunOutcome;
  readonly reason: ScheduleRunReason | null;
  readonly taskId: string | null;
  readonly taskStatus: (typeof tasks.$inferSelect)['status'] | null;
  readonly schedule: ScheduleRule & { readonly deleted: boolean };
}

/** The worker's latest runs, newest first, without any instruction (spec "Bật, tắt…"). */
const runViewColumns = {
  id: scheduleRuns.id,
  scheduleId: scheduleRuns.scheduleId,
  dueAt: scheduleRuns.dueAt,
  outcome: scheduleRuns.outcome,
  reason: scheduleRuns.reason,
  taskId: scheduleRuns.taskId,
  taskStatus: tasks.status,
  repeat: workerSchedules.repeat,
  weekdays: workerSchedules.weekdays,
  monthDay: workerSchedules.monthDay,
  minuteOfDay: workerSchedules.minuteOfDay,
  deletedAt: workerSchedules.deletedAt,
};

interface RunViewRow {
  readonly id: string;
  readonly scheduleId: string;
  readonly dueAt: Date;
  readonly outcome: ScheduleRunOutcome;
  readonly reason: string | null;
  readonly taskId: string | null;
  readonly taskStatus: ScheduleRunView['taskStatus'];
  readonly repeat: ScheduleRow['repeat'];
  readonly weekdays: number | null;
  readonly monthDay: number | null;
  readonly minuteOfDay: number;
  readonly deletedAt: Date | null;
}

function toRunView(row: RunViewRow): ScheduleRunView {
  return {
    id: row.id,
    scheduleId: row.scheduleId,
    dueAt: row.dueAt,
    outcome: row.outcome,
    reason: row.reason as ScheduleRunReason | null,
    taskId: row.taskId,
    taskStatus: row.taskStatus,
    schedule: {
      repeat: row.repeat,
      weekdays: row.weekdays,
      monthDay: row.monthDay,
      minuteOfDay: row.minuteOfDay,
      deleted: row.deletedAt !== null,
    },
  };
}

/** The worker's latest runs, newest first ("Lần chạy gần đây"). */
export async function recentScheduleRuns(
  tx: CompanyTx,
  workerId: string,
  limit: number,
): Promise<ScheduleRunView[]> {
  const rows = await tx
    .select(runViewColumns)
    .from(scheduleRuns)
    .innerJoin(workerSchedules, eq(workerSchedules.id, scheduleRuns.scheduleId))
    .leftJoin(tasks, eq(tasks.id, scheduleRuns.taskId))
    .where(eq(scheduleRuns.workerId, workerId))
    .orderBy(desc(scheduleRuns.dueAt), desc(scheduleRuns.createdAt))
    .limit(limit);
  return rows.map(toRunView);
}

/** The last run of each schedule, however busy the worker's other schedules are. */
export async function lastScheduleRuns(
  tx: CompanyTx,
  scheduleIds: readonly string[],
): Promise<ScheduleRunView[]> {
  if (scheduleIds.length === 0) return [];
  const rows = await tx
    .selectDistinctOn([scheduleRuns.scheduleId], runViewColumns)
    .from(scheduleRuns)
    .innerJoin(workerSchedules, eq(workerSchedules.id, scheduleRuns.scheduleId))
    .leftJoin(tasks, eq(tasks.id, scheduleRuns.taskId))
    .where(inArray(scheduleRuns.scheduleId, [...scheduleIds]))
    .orderBy(scheduleRuns.scheduleId, desc(scheduleRuns.dueAt), desc(scheduleRuns.createdAt));
  return rows.map(toRunView);
}

// ── Due runs (design D2, D3) ────────────────────────────────────────────────

export interface ClaimedSchedule {
  readonly schedule: ScheduleRow;
  /** The due time being handled; `schedule.next_run_at` has already moved past `now`. */
  readonly dueAt: Date;
}

/**
 * Locks a due schedule, re-reads `next_run_at` and moves it to the next due time after
 * `now` (no catch-up, #199). Null when it is no longer due (another runner took it), off
 * or deleted. The caller records the run in the same transaction.
 */
export async function claimDueSchedule(
  tx: CompanyTx,
  scheduleId: string,
  now: Date,
): Promise<ClaimedSchedule | null> {
  const [locked] = await tx
    .select()
    .from(workerSchedules)
    .where(and(eq(workerSchedules.id, scheduleId), eq(workerSchedules.enabled, true), live))
    .for('update');
  if (!locked || locked.nextRunAt.getTime() > now.getTime()) return null;
  const dueAt = locked.nextRunAt;
  const [moved] = await tx
    .update(workerSchedules)
    .set({ nextRunAt: nextRunNotBefore(ruleOf(locked), dueAt, now) })
    .where(eq(workerSchedules.id, scheduleId))
    .returning();
  if (!moved) return null;
  return { schedule: moved, dueAt };
}

/**
 * Records one run. Null when (schedule, due time) already has one — the exactly-once
 * guard behind the row lock (design D2).
 */
export async function recordScheduleRun(
  tx: CompanyTx,
  run: {
    readonly schedule: ScheduleRow;
    readonly dueAt: Date;
    readonly outcome: Exclude<ScheduleRunOutcome, 'task'>;
    readonly reason: ScheduleRunReason;
  },
): Promise<ScheduleRunRow | null> {
  const [row] = await tx
    .insert(scheduleRuns)
    .values({
      companyId: run.schedule.companyId,
      scheduleId: run.schedule.id,
      workerId: run.schedule.workerId,
      dueAt: run.dueAt,
      outcome: run.outcome,
      reason: run.reason,
    })
    .onConflictDoNothing({ target: [scheduleRuns.scheduleId, scheduleRuns.dueAt] })
    .returning();
  return row ?? null;
}

/** True while an earlier Task of the schedule collects, waits or runs (#199). */
export async function scheduleTaskInFlight(tx: CompanyTx, scheduleId: string): Promise<boolean> {
  const rows = await tx
    .select({ id: tasks.id })
    .from(tasks)
    .where(
      and(
        eq(tasks.scheduleId, scheduleId),
        inArray(tasks.status, ['collecting', 'queued', 'running']),
      ),
    )
    .limit(1);
  return rows.length > 0;
}

export interface StreakChange {
  readonly scheduleId: string;
  /** Set when this change turned the schedule off. */
  readonly disabled: ScheduleDisabledReason | null;
}

/**
 * One more failure (design D6, D7): the owner losing access turns the schedule off at once
 * (0.2 #204); otherwise the third failure in a row does.
 */
export async function addScheduleFailure(
  tx: CompanyTx,
  scheduleId: string,
  reason: 'owner_no_access' | 'other',
): Promise<StreakChange> {
  const [row] = await tx
    .update(workerSchedules)
    .set({ failureStreak: sql`${workerSchedules.failureStreak} + 1` })
    .where(eq(workerSchedules.id, scheduleId))
    .returning({ streak: workerSchedules.failureStreak, enabled: workerSchedules.enabled });
  const disabled: ScheduleDisabledReason | null = !row?.enabled
    ? null
    : reason === 'owner_no_access'
      ? 'owner_no_access'
      : row.streak >= SCHEDULE_LIMITS.maxFailureStreak
        ? 'failures'
        : null;
  if (disabled) {
    await tx
      .update(workerSchedules)
      .set({ enabled: false, disabledReason: disabled, updatedAt: sql`now()` })
      .where(eq(workerSchedules.id, scheduleId));
    // Turned off by the system (design D7): no person acted.
    await recordAudit(tx, {
      actorMemberId: null,
      action: 'schedule.disabled',
      targetType: 'worker_schedule',
      targetId: scheduleId,
      fields: ['enabled', 'disabled_reason'],
    });
  }
  return { scheduleId, disabled };
}

/** What the manager must hear about a run (design D6, D7). */
export interface ScheduleNotice {
  readonly runId: string;
  /** This failure turned the schedule off: the notice says so (one message, not two). */
  readonly disabled: boolean;
}

/**
 * End-of-Task hook for scheduled Tasks (design D6), in the transaction that ended the Task:
 * succeeded resets the streak, failed / stopped adds one (and may turn the schedule off);
 * cancelled and the rest change nothing. Returns the notice to send, or null.
 */
export async function settleScheduledTask(
  tx: CompanyTx,
  taskId: string,
  status: string,
): Promise<ScheduleNotice | null> {
  const found = await scheduleRunForTask(tx, taskId);
  if (!found) return null;
  if (status === 'succeeded') {
    await resetScheduleFailures(tx, found.scheduleId);
    return null;
  }
  if (status !== 'failed' && status !== 'stopped') return null;
  const change = await addScheduleFailure(tx, found.scheduleId, 'other');
  return { runId: found.runId, disabled: change.disabled !== null };
}

export async function resetScheduleFailures(tx: CompanyTx, scheduleId: string): Promise<void> {
  await tx
    .update(workerSchedules)
    .set({ failureStreak: 0 })
    .where(eq(workerSchedules.id, scheduleId));
}

/**
 * Creates the Task of a due run (design D5): queued (no coalescing), the owner as the
 * person who gave the work, the instruction as its `user` message with the schedule label.
 * `runNow` = this Task is next in its conversation, so the caller sends `task.run` after
 * commit.
 */
export async function createScheduledTask(
  tx: CompanyTx,
  input: {
    readonly schedule: ScheduleRow;
    readonly dueAt: Date;
    readonly conversationId: string;
    readonly label: string;
  },
): Promise<{ readonly taskId: string; readonly run: ScheduleRunRow; readonly runNow: boolean }> {
  const { schedule } = input;
  if (schedule.instruction === null) throw new Error('deleted schedule has no instruction');
  await lockConversation(tx, input.conversationId);
  const now = await databaseNow(tx);
  const [task] = await tx
    .insert(tasks)
    .values({
      companyId: schedule.companyId,
      workerId: schedule.workerId,
      conversationId: input.conversationId,
      requestedByMemberId: schedule.ownerMemberId,
      source: 'schedule',
      scheduleId: schedule.id,
      status: 'queued',
      messageCount: 1,
      firstMessageAt: now,
      lastMessageAt: now,
      queuedAt: now,
    })
    .returning({ id: tasks.id });
  if (!task) throw new Error('scheduled task not inserted');
  const { message } = await insertMessage(tx, {
    companyId: schedule.companyId,
    conversationId: input.conversationId,
    taskId: task.id,
    role: 'user',
    content: schedule.instruction,
    senderMemberId: schedule.ownerMemberId,
    scheduleLabel: input.label,
  });
  const [run] = await tx
    .insert(scheduleRuns)
    .values({
      companyId: schedule.companyId,
      scheduleId: schedule.id,
      workerId: schedule.workerId,
      dueAt: input.dueAt,
      outcome: 'task',
      taskId: task.id,
    })
    .returning();
  if (!run) throw new Error('schedule run not inserted');
  await notifyChat(tx, {
    companyId: schedule.companyId,
    conversationId: input.conversationId,
    event: 'message',
    messageId: message.id,
  });
  const next = await nextRunnable(tx, input.conversationId);
  return { taskId: task.id, run, runNow: next === task.id };
}

/** The schedule and run behind a scheduled Task, for the end-of-Task hook (design D6). */
export async function scheduleRunForTask(
  tx: CompanyTx,
  taskId: string,
): Promise<{ readonly scheduleId: string; readonly runId: string } | null> {
  const [row] = await tx
    .select({ scheduleId: scheduleRuns.scheduleId, runId: scheduleRuns.id })
    .from(scheduleRuns)
    .where(eq(scheduleRuns.taskId, taskId));
  return row ?? null;
}

export async function scheduleRunById(
  tx: CompanyTx,
  runId: string,
): Promise<ScheduleRunRow | null> {
  const [row] = await tx.select().from(scheduleRuns).where(eq(scheduleRuns.id, runId));
  return row ?? null;
}

/** Any schedule row, deleted or not (notifications of a run of a deleted schedule). */
export async function scheduleRowById(
  tx: CompanyTx,
  scheduleId: string,
): Promise<ScheduleRow | null> {
  const [row] = await tx.select().from(workerSchedules).where(eq(workerSchedules.id, scheduleId));
  return row ?? null;
}

/**
 * Claims the right to tell the manager about a run, once (design D6). False when someone
 * already did. A failed send calls `releaseRunNotice` so the retried job tries again.
 */
export async function claimRunNotice(tx: CompanyTx, runId: string): Promise<boolean> {
  const rows = await tx
    .update(scheduleRuns)
    .set({ notifiedAt: sql`now()` })
    .where(and(eq(scheduleRuns.id, runId), isNull(scheduleRuns.notifiedAt)))
    .returning({ id: scheduleRuns.id });
  return rows.length > 0;
}

export async function releaseRunNotice(tx: CompanyTx, runId: string): Promise<void> {
  await tx.update(scheduleRuns).set({ notifiedAt: null }).where(eq(scheduleRuns.id, runId));
}

// ── Probation reminder (design D12) ─────────────────────────────────────────

/** True the first time (worker, ends_on) is recorded; false when it was already reminded. */
export async function recordProbationReminder(
  tx: CompanyTx,
  input: { readonly companyId: string; readonly workerId: string; readonly endsOn: string },
): Promise<boolean> {
  const rows = await tx
    .insert(workerProbationReminders)
    .values(input)
    .onConflictDoNothing()
    .returning({ workerId: workerProbationReminders.workerId });
  return rows.length > 0;
}

/** Releases a reminder whose email could not be sent, so the next run tries again. */
export async function releaseProbationReminder(
  tx: CompanyTx,
  input: { readonly workerId: string; readonly endsOn: string },
): Promise<void> {
  await tx
    .delete(workerProbationReminders)
    .where(
      and(
        eq(workerProbationReminders.workerId, input.workerId),
        eq(workerProbationReminders.endsOn, input.endsOn),
      ),
    );
}

// ── Destinations (design D4) ─────────────────────────────────────────────────

export async function hasTelegramLink(tx: CompanyTx, memberId: string): Promise<boolean> {
  const rows = await tx
    .select({ id: channelIdentities.id })
    .from(channelIdentities)
    .where(and(eq(channelIdentities.memberId, memberId), eq(channelIdentities.kind, 'telegram')))
    .limit(1);
  return rows.length > 0;
}

export interface ScheduleGroup {
  readonly id: string;
  readonly title: string;
  readonly workerChannelId: string;
  readonly externalChatId: string;
}

/** Registered groups the worker's active bot is in (design D4). */
export async function registeredGroupsOf(
  tx: CompanyTx,
  workerId: string,
): Promise<ScheduleGroup[]> {
  return tx
    .select({
      id: chatGroups.id,
      title: chatGroups.title,
      workerChannelId: chatGroups.workerChannelId,
      externalChatId: chatGroups.externalChatId,
    })
    .from(chatGroups)
    .innerJoin(workerChannels, eq(workerChannels.id, chatGroups.workerChannelId))
    .where(
      and(
        eq(workerChannels.workerId, workerId),
        eq(workerChannels.status, 'active'),
        eq(chatGroups.status, 'registered'),
      ),
    )
    .orderBy(chatGroups.title);
}

/** Group titles by id, whatever their state (to show a schedule's destination). */
export async function groupTitles(
  tx: CompanyTx,
  ids: readonly string[],
): Promise<Record<string, string>> {
  if (ids.length === 0) return {};
  const rows = await tx
    .select({ id: chatGroups.id, title: chatGroups.title })
    .from(chatGroups)
    .where(inArray(chatGroups.id, [...ids]));
  return Object.fromEntries(rows.map((row) => [row.id, row.title]));
}

/** The open conversation of a group, created when missing (like the webhook does). */
export async function openGroupConversation(
  tx: CompanyTx,
  input: { readonly companyId: string; readonly workerId: string; readonly group: ScheduleGroup },
): Promise<string> {
  const find = async () => {
    const [row] = await tx
      .select({ id: chatConversations.id })
      .from(chatConversations)
      .where(
        and(
          eq(chatConversations.chatGroupId, input.group.id),
          eq(chatConversations.status, 'open'),
        ),
      );
    return row?.id ?? null;
  };
  const existing = await find();
  if (existing) return existing;
  const [created] = await tx
    .insert(chatConversations)
    .values({
      companyId: input.companyId,
      workerId: input.workerId,
      memberId: null,
      kind: 'telegram',
      workerChannelId: input.group.workerChannelId,
      externalChatId: input.group.externalChatId,
      chatGroupId: input.group.id,
    })
    .onConflictDoNothing()
    .returning({ id: chatConversations.id });
  const id = created?.id ?? (await find());
  if (!id) throw new Error('group conversation vanished');
  return id;
}

// ── Across companies (SECURITY DEFINER, apps/runner only) ───────────────────

/** Due schedules, ids only (design D2): `app.schedules_due`. Claiming happens per company. */
export async function schedulesDue(
  database: Pick<Database, 'pool'>,
  at: Date,
  maxRows: number,
): Promise<Array<{ readonly companyId: string; readonly scheduleId: string }>> {
  const { rows } = await database.pool.query<{ company_id: string; schedule_id: string }>(
    'select * from app.schedules_due($1, $2)',
    [at, maxRows],
  );
  return rows.map((row) => ({ companyId: row.company_id, scheduleId: row.schedule_id }));
}

/** Probation workers whose probation ended before `today` (YYYY-MM-DD, Vietnam), design D12. */
export async function probationRemindersDue(
  database: Pick<Database, 'pool'>,
  today: string,
): Promise<
  Array<{ readonly companyId: string; readonly workerId: string; readonly endsOn: string }>
> {
  const { rows } = await database.pool.query<{
    company_id: string;
    worker_id: string;
    ends_on: string;
  }>('select company_id, worker_id, ends_on::text from app.probation_reminders_due($1::date)', [
    today,
  ]);
  return rows.map((row) => ({
    companyId: row.company_id,
    workerId: row.worker_id,
    endsOn: row.ends_on,
  }));
}

export interface RetentionBatch {
  readonly messages: number;
  readonly audit: number;
  readonly runs: number;
}

/** One batch of `app.retention_cleanup` (design D11): one call, one transaction. */
export async function retentionCleanupBatch(
  database: Pick<Database, 'pool'>,
  batchLimit: number,
): Promise<RetentionBatch> {
  const { rows } = await database.pool.query<{
    messages_deleted: string;
    audit_deleted: string;
    runs_deleted: string;
  }>('select * from app.retention_cleanup($1)', [batchLimit]);
  const row = rows[0];
  return {
    messages: Number(row?.messages_deleted ?? 0),
    audit: Number(row?.audit_deleted ?? 0),
    runs: Number(row?.runs_deleted ?? 0),
  };
}
