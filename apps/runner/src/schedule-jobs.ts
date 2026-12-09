import { type ChannelAdapter, type IntakeWorker, readIntake } from '@dw/channels';
import {
  describeError,
  dueText,
  SCHEDULE_LIMITS,
  SCHEDULE_NOTICE,
  type ScheduleFailureCause,
  scheduleLabel,
  scheduleSentence,
  vnDate,
} from '@dw/core';
import {
  activeTelegramChannel,
  addScheduleFailure,
  type CompanyTx,
  claimDueSchedule,
  claimRunNotice,
  createScheduledTask,
  type Database,
  directConversationFor,
  memberProfiles,
  openConversation,
  openGroupConversation,
  probationRemindersDue,
  type RetentionBatch,
  recordProbationReminder,
  recordScheduleRun,
  registeredGroupsOf,
  releaseProbationReminder,
  releaseRunNotice,
  retentionCleanupBatch,
  ruleOf,
  type ScheduleRow,
  type ScheduleRunReason,
  scheduleRowById,
  scheduleRunById,
  schedulesDue,
  scheduleTaskInFlight,
  scriptRetentionBatch,
  taskById,
  withCompany,
  workers,
} from '@dw/db';
import { eq } from '@dw/db/drizzle';
import type { MaintenanceJob, ScheduleNotifyJob, ScheduleQueue, TaskQueue } from '@dw/db/queue';
import {
  type Mailer,
  probationEndedTemplate,
  scheduleDisabledTemplate,
  scheduleFailedTemplate,
} from '@dw/mail';
import type { LoopLogger } from './runtime/loop.ts';

/**
 * Schedules in the runner (change add-schedules D2–D7, D11, D12): the minute tick that turns
 * due schedules into runs and Tasks, the manager's notice of a failed run, and the nightly
 * maintenance. Every handler takes its clock from the caller, so tests set the time.
 */

export interface ScheduleJobDeps {
  readonly database: Pick<Database, 'db' | 'pool'>;
  readonly queue: TaskQueue;
  readonly schedules: ScheduleQueue;
  readonly channels?: { readonly telegram?: ChannelAdapter };
  readonly mailer: Pick<Mailer, 'send'>;
  readonly webOrigin: string;
  readonly logger: LoopLogger;
  /** The budget email (once a month per worker), as the runtime sends it (design D3). */
  readonly onBudgetExhausted?: (companyId: string, worker: IntakeWorker) => Promise<void>;
  /** Due schedules handled per tick (design D2); the rest wait for the next tick. */
  readonly tickLimit?: number;
  /** Rows per kind per `retention_cleanup` call, and the most calls per night (design D11). */
  readonly retentionBatch?: number;
  readonly retentionMaxRounds?: number;
}

export interface ScheduleJobs {
  readonly tick: (now: Date) => Promise<void>;
  readonly notify: (job: ScheduleNotifyJob) => Promise<void>;
  readonly maintenance: (job: MaintenanceJob, now: Date) => Promise<void>;
}

/** What one due schedule turned into, decided inside its transaction. */
type DueResult =
  | { readonly kind: 'none' }
  | { readonly kind: 'task'; readonly taskId: string; readonly runNow: boolean }
  | { readonly kind: 'budget'; readonly worker: IntakeWorker };

const LATE_MS = SCHEDULE_LIMITS.lateMinutes * 60_000;

export function createScheduleJobs(deps: ScheduleJobDeps): ScheduleJobs {
  const inCompany = <T>(companyId: string, fn: (tx: CompanyTx) => Promise<T>) =>
    withCompany(deps.database, companyId, fn);
  const schedulesUrl = (workerId: string) => `${deps.webOrigin}/workers/${workerId}?tab=schedules`;

  // ── tick (design D2, D3) ──────────────────────────────────────────────────
  async function tick(now: Date): Promise<void> {
    const due = await schedulesDue(deps.database, now, deps.tickLimit ?? 200);
    for (const item of due) {
      try {
        const result = await inCompany(item.companyId, (tx) => runDue(tx, item.scheduleId, now));
        if (result.kind === 'task' && result.runNow) {
          await deps.queue.sendRun({ companyId: item.companyId, taskId: result.taskId });
        }
        if (result.kind === 'budget' && deps.onBudgetExhausted) {
          await deps.onBudgetExhausted(item.companyId, result.worker);
        }
      } catch (error) {
        // One broken schedule must not stop the others; its next tick tries again.
        deps.logger.error(
          { scheduleId: item.scheduleId, error: describeError(error) },
          'schedule run failed',
        );
      }
    }
  }

  /** One due schedule, in one transaction: claim, decide in D3 order, record, create. */
  async function runDue(tx: CompanyTx, scheduleId: string, now: Date): Promise<DueResult> {
    const claimed = await claimDueSchedule(tx, scheduleId, now);
    if (!claimed) return { kind: 'none' };
    const { schedule, dueAt } = claimed;
    const intake = await readIntake(tx, {
      workerId: schedule.workerId,
      memberId: schedule.ownerMemberId,
    });
    // Draft: only the next time moves, no run is recorded. Offboarded: turned off already.
    if (!intake || intake.worker.status === 'draft' || intake.worker.status === 'offboarded') {
      return { kind: 'none' };
    }
    const skip = await skipReason(tx, schedule, dueAt, now, intake);
    if (skip) {
      await recordScheduleRun(tx, { schedule, dueAt, outcome: 'skipped', reason: skip });
      return skip === 'budget_exhausted' ? { kind: 'budget', worker: intake.worker } : NONE;
    }
    if (intake.access !== 'ok') {
      await fail(tx, schedule, dueAt, 'owner_no_access');
      return NONE;
    }
    const conversationId = await destinationConversation(tx, schedule, intake.worker.status);
    if (!conversationId) {
      await fail(tx, schedule, dueAt, 'destination_unavailable');
      return NONE;
    }
    const created = await createScheduledTask(tx, {
      schedule,
      dueAt,
      conversationId,
      label: scheduleLabel(ruleOf(schedule)),
    });
    return { kind: 'task', taskId: created.taskId, runNow: created.runNow };
  }

  /** Skips, in the order of design D3 — credit and budget before the two failures. */
  async function skipReason(
    tx: CompanyTx,
    schedule: ScheduleRow,
    dueAt: Date,
    now: Date,
    intake: { readonly worker: IntakeWorker; readonly funds: string },
  ): Promise<ScheduleRunReason | null> {
    if (now.getTime() - dueAt.getTime() > LATE_MS) return 'late';
    if (intake.worker.status === 'suspended') return 'worker_paused';
    if (await scheduleTaskInFlight(tx, schedule.id)) return 'previous_running';
    if (intake.funds === 'credit_exhausted' || intake.funds === 'budget_exhausted') {
      return intake.funds;
    }
    return null;
  }

  /**
   * A failed run (design D3): the streak changes in the same transaction, the owner losing
   * access turns the schedule off at once (#204), and the manager hears once, after commit.
   */
  async function fail(
    tx: CompanyTx,
    schedule: ScheduleRow,
    dueAt: Date,
    reason: 'owner_no_access' | 'destination_unavailable',
  ): Promise<void> {
    const run = await recordScheduleRun(tx, { schedule, dueAt, outcome: 'failed', reason });
    if (!run) return;
    const change = await addScheduleFailure(
      tx,
      schedule.id,
      reason === 'owner_no_access' ? 'owner_no_access' : 'other',
    );
    await deps.schedules.notify(
      { companyId: schedule.companyId, runId: run.id, disabled: change.disabled !== null },
      { tx },
    );
  }

  /**
   * The conversation the run's Task goes to (design D4), re-checked at every run: null when
   * the destination no longer works. Draft and probation workers get web chat only.
   */
  async function destinationConversation(
    tx: CompanyTx,
    schedule: ScheduleRow,
    workerStatus: string,
  ): Promise<string | null> {
    const owner = schedule.ownerMemberId;
    if (schedule.destination === 'web') {
      return (await openConversation(tx, schedule.companyId, schedule.workerId, owner)).id;
    }
    if (workerStatus !== 'active') return null;
    if (schedule.destination === 'telegram_dm') {
      const channel = await activeTelegramChannel(tx, schedule.workerId);
      if (!channel) return null;
      return directConversationFor(tx, {
        companyId: schedule.companyId,
        workerId: schedule.workerId,
        memberId: owner,
        workerChannelId: channel.id,
      });
    }
    const group = (await registeredGroupsOf(tx, schedule.workerId)).find(
      (candidate) => candidate.id === schedule.chatGroupId,
    );
    if (!group) return null;
    return openGroupConversation(tx, {
      companyId: schedule.companyId,
      workerId: schedule.workerId,
      group,
    });
  }

  // ── notify (design D6, D7) ────────────────────────────────────────────────
  async function notify(job: ScheduleNotifyJob): Promise<void> {
    const plan = await inCompany(job.companyId, async (tx) => {
      const run = await scheduleRunById(tx, job.runId);
      if (!run) return null;
      const schedule = await scheduleRowById(tx, run.scheduleId);
      const [worker] = await tx
        .select({ name: workers.name, status: workers.status, manager: workers.managerMemberId })
        .from(workers)
        .where(eq(workers.id, run.workerId));
      if (!schedule || !worker) return null;
      if (!worker.manager) return { kind: 'no_manager' as const, workerId: run.workerId };
      const [manager] = await tx
        .select({ name: memberProfiles.name, email: memberProfiles.email })
        .from(memberProfiles)
        .where(eq(memberProfiles.id, worker.manager));
      // Claimed before sending: a retried job never tells the manager twice.
      if (!manager || !(await claimRunNotice(tx, run.id))) return null;
      const task = run.taskId ? await taskById(tx, run.taskId) : null;
      const channel =
        worker.status === 'active' ? await activeTelegramChannel(tx, run.workerId) : null;
      const direct = channel
        ? await directConversationFor(tx, {
            companyId: job.companyId,
            workerId: run.workerId,
            memberId: worker.manager,
            workerChannelId: channel.id,
          })
        : null;
      const cause: ScheduleFailureCause =
        run.reason === 'owner_no_access' || run.reason === 'destination_unavailable'
          ? run.reason
          : task?.stopReason === 'permission_denied'
            ? 'permission_denied'
            : task?.status === 'stopped'
              ? 'task_stopped'
              : 'task_failed';
      return {
        kind: 'send' as const,
        run,
        schedule,
        worker,
        manager,
        direct,
        cause,
      };
    });
    if (!plan) return;
    if (plan.kind === 'no_manager') {
      deps.logger.warn({ workerId: plan.workerId }, 'schedule notice: worker has no manager');
      return;
    }
    const { run, schedule, worker, manager, cause } = plan;
    const sentence = scheduleSentence(ruleOf(schedule));
    const url = schedulesUrl(run.workerId);
    const disabledCause = job.disabled
      ? cause === 'owner_no_access'
        ? ('owner_no_access' as const)
        : ('failures' as const)
      : null;
    // Set once a message may have left (an outward call returned), as in approval-jobs.
    let left = false;
    try {
      const text = disabledCause
        ? disabledCause === 'owner_no_access'
          ? SCHEDULE_NOTICE.disabledOwner(worker.name, sentence, url)
          : SCHEDULE_NOTICE.disabledAfterFailures(worker.name, sentence, url)
        : SCHEDULE_NOTICE.failed(
            worker.name,
            sentence,
            dueText(run.dueAt),
            SCHEDULE_NOTICE.cause[cause],
            url,
          );
      if (plan.direct && deps.channels?.telegram) {
        const sent = await deps.channels.telegram.send(
          {
            kind: 'telegram',
            companyId: job.companyId,
            workerId: run.workerId,
            chatExternalId: plan.direct,
          },
          { text, role: 'notice', taskId: null },
        );
        if (sent.delivered !== false) {
          left = true;
          return;
        }
      }
      // No Telegram (or it could not be delivered): email instead (design D6).
      const email = disabledCause
        ? scheduleDisabledTemplate({
            name: manager.name,
            workerName: worker.name,
            sentence,
            cause: disabledCause,
            url,
          })
        : scheduleFailedTemplate({
            name: manager.name,
            workerName: worker.name,
            sentence,
            due: dueText(run.dueAt),
            cause: SCHEDULE_NOTICE.cause[cause],
            url,
          });
      await deps.mailer.send({ to: manager.email, ...email });
      left = true;
    } catch (error) {
      // Surely not told (the outward call itself failed; the Telegram adapter already turns a
      // possible delivery into "not delivered"): release the claim so the retried job tries
      // again. Once a message may have left, the claim stays: never told twice (#164).
      if (!left) await inCompany(job.companyId, (tx) => releaseRunNotice(tx, run.id));
      throw error;
    }
  }

  // ── maintenance (design D11, D12) ─────────────────────────────────────────
  async function maintenance(job: MaintenanceJob, now: Date): Promise<void> {
    if (job.kind === 'retention') await retention();
    else await probation(now);
  }

  /** Calls `retention_cleanup` batch by batch — each its own transaction — until all 0. */
  async function retention(): Promise<void> {
    const total: { -readonly [K in keyof RetentionBatch]: number } = {
      messages: 0,
      audit: 0,
      runs: 0,
    };
    const rounds = deps.retentionMaxRounds ?? 200;
    let done = false;
    for (let round = 0; round < rounds && !done; round++) {
      const batch = await retentionCleanupBatch(deps.database, deps.retentionBatch ?? 5000);
      total.messages += batch.messages;
      total.audit += batch.audit;
      total.runs += batch.runs;
      done = batch.messages + batch.audit + batch.runs === 0;
    }
    if (done) deps.logger.info(total, 'retention cleanup done');
    else deps.logger.warn(total, 'retention cleanup stopped at the round limit');
    await scriptRetention(rounds);
  }

  /** Script run files after 90 days, fake files of pending reviews after 30 (add-skill-scripts D11). */
  async function scriptRetention(rounds: number): Promise<void> {
    const total = { filesPurged: 0, trialFilesDeleted: 0 };
    for (let round = 0; round < rounds; round++) {
      // Files hold up to 30 MB a run: smaller batches than rows of text.
      const batch = await scriptRetentionBatch(deps.database, deps.retentionBatch ?? 500);
      total.filesPurged += batch.filesPurged;
      total.trialFilesDeleted += batch.trialFilesDeleted;
      if (batch.filesPurged + batch.trialFilesDeleted === 0) {
        deps.logger.info(total, 'script file cleanup done');
        return;
      }
    }
    deps.logger.warn(total, 'script file cleanup stopped at the round limit');
  }

  /** One email per (worker, probation end), to the worker's manager (design D12). */
  async function probation(now: Date): Promise<void> {
    const due = await probationRemindersDue(deps.database, vnDate(now));
    for (const item of due) {
      try {
        // Claimed and committed first (no connection held while SMTP answers), then sent; a
        // send that fails releases the claim so the next run tries again (like run notices).
        const claim = await inCompany(item.companyId, async (tx) => {
          const [worker] = await tx
            .select({ name: workers.name, manager: workers.managerMemberId })
            .from(workers)
            .where(eq(workers.id, item.workerId));
          if (!worker?.manager) return 'no_manager' as const;
          const [manager] = await tx
            .select({ name: memberProfiles.name, email: memberProfiles.email })
            .from(memberProfiles)
            .where(eq(memberProfiles.id, worker.manager));
          if (!manager) return 'no_manager' as const;
          if (!(await recordProbationReminder(tx, item))) return 'already' as const;
          return { workerName: worker.name, ...manager };
        });
        if (claim === 'already') continue;
        if (claim === 'no_manager') {
          deps.logger.warn({ workerId: item.workerId }, 'probation reminder: no manager');
          continue;
        }
        const [year, month, day] = item.endsOn.split('-');
        try {
          await deps.mailer.send({
            to: claim.email,
            ...probationEndedTemplate({
              name: claim.name,
              workerName: claim.workerName,
              endsOn: `${day}/${month}/${year}`,
              url: `${deps.webOrigin}/workers/${item.workerId}`,
            }),
          });
        } catch (error) {
          await inCompany(item.companyId, (tx) => releaseProbationReminder(tx, item));
          throw error;
        }
      } catch (error) {
        deps.logger.error(
          { workerId: item.workerId, error: describeError(error) },
          'probation reminder failed',
        );
      }
    }
  }

  return { tick, notify, maintenance };
}

const NONE: DueResult = { kind: 'none' };
