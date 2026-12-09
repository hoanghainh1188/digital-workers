import { sql } from 'drizzle-orm';
import { fromDrizzle, PgBoss } from 'pg-boss';
import { z } from 'zod';
import type { CompanyTx } from './tenancy.ts';

/**
 * Task queue on pg-boss (design D2), schema `pgboss` (installed by migration 0007). Jobs carry
 * `{ companyId, taskId }` only — never message content. pg-boss is trusted for delivery
 * and timers, not for "runs once": that is `claimTask`'s conditional UPDATE.
 */

export const QUEUE_NAMES = {
  start: 'task.start',
  run: 'task.run',
  reap: 'task.reap',
  /** Chat-app jobs that may retry (change add-channel-telegram design D2, D6, D11). */
  channel: 'channel.work',
  /** Sends stored `pending` messages; never retried, so nothing is sent twice (D1a). */
  deliver: 'channel.deliver',
  /** Approvals (change add-approval-inbox D6–D8): notify approvers, execute, sync messages. */
  approval: 'approval.work',
  /** Every minute: due schedules become runs and Tasks (change add-schedules D2). */
  scheduleTick: 'schedule.tick',
  /** Tells the worker's manager about a failed run, once (D6, D7). */
  scheduleNotify: 'schedule.notify',
  /** Tells the worker's manager about a Task stopped for lack of a grant, once (D8). */
  grantNotify: 'grant.notify',
  /** Nightly retention 03:30 and probation reminders 08:00, Vietnam time (D11, D12). */
  maintenance: 'maintenance',
  /** Hourly at :05: post-official alerts (change add-review-and-scanner D12). */
  monitor: 'monitor',
  /** Every minute: sends the review emails written with each review's change (D13). */
  reviewNotify: 'review.notify',
  /** At :00 and :30: morning reports that are due (change add-payroll-and-morning-report D5). */
  morningReportTick: 'morning-report.tick',
  /** One assistant turn or one trial of a skill builder session (change add-skill-builder-vi D4). */
  skillBuilder: 'skill-builder.work',
  /** Every 10 minutes: ends idle sessions, cleans old usage (D3, D9b). */
  skillBuilderSweep: 'skill-builder.sweep',
  /** One trial run of a skill script in a Review (change add-skill-scripts D9). */
  skillScriptTrial: 'skill-script.trial',
  /** Every minute: interrupts runs stuck in `running`, retries provider cleanup (D9, D11). */
  skillScriptSweep: 'skill-script.sweep',
} as const;

/**
 * Chat-app jobs carry ids only — never message text or link codes (a code is rebuilt from
 * its row id with HMAC, design D5).
 */
const uuid = z.uuid();
export const channelJobSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('link_instructions'),
    companyId: uuid,
    workerChannelId: uuid,
    chatId: z.string().max(32),
    codeId: uuid.nullable(),
  }),
  z.strictObject({
    kind: z.literal('link_in_group'),
    companyId: uuid,
    workerChannelId: uuid,
    chatId: z.string().max(32),
    replyTo: z.string().max(32),
  }),
  z.strictObject({
    kind: z.literal('link_confirmed'),
    companyId: uuid,
    identityId: uuid,
    workerChannelId: uuid,
  }),
  z.strictObject({ kind: z.literal('group_not_registered'), companyId: uuid, groupId: uuid }),
  z.strictObject({ kind: z.literal('group_alert'), companyId: uuid }),
  z.strictObject({ kind: z.literal('group_expire'), companyId: uuid, groupId: uuid }),
  z.strictObject({ kind: z.literal('leave_group'), companyId: uuid, groupId: uuid }),
  z.strictObject({ kind: z.literal('cleanup') }),
  /** A send from the api found the token revoked: the runner e-mails Owner / Admin (once). */
  z.strictObject({ kind: z.literal('token_revoked'), companyId: uuid, workerChannelId: uuid }),
  /** A Zalo send from the api hit the monthly quota: the runner claims the month and e-mails. */
  z.strictObject({
    kind: z.literal('zalo_quota_exhausted'),
    companyId: uuid,
    workerChannelId: uuid,
  }),
]);
export type ChannelJob = z.infer<typeof channelJobSchema>;
export const deliverJobSchema = z.strictObject({
  companyId: uuid,
  messageIds: z.array(uuid).min(1).max(20),
});
export type DeliverJob = z.infer<typeof deliverJobSchema>;

/**
 * Approval jobs carry ids only (design D6–D8). `execute` runs the action at most once (a
 * conditional `approved → executing`), so a retried job is harmless; `notify` records each
 * notice once per person; `sync` only edits what was sent.
 */
export const approvalJobSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('notify'), companyId: uuid, approvalId: uuid }),
  z.strictObject({ kind: z.literal('execute'), companyId: uuid, approvalId: uuid }),
  z.strictObject({ kind: z.literal('sync'), companyId: uuid, approvalId: uuid }),
]);
export type ApprovalJob = z.infer<typeof approvalJobSchema>;

/** Schedule notices carry ids only — never the instruction (change add-schedules D6). */
export const scheduleNotifyJobSchema = z.strictObject({
  companyId: uuid,
  runId: uuid,
  /** This failure turned the schedule off: the notice says "đã tắt lịch" (D7). */
  disabled: z.boolean(),
});
export type ScheduleNotifyJob = z.infer<typeof scheduleNotifyJobSchema>;

/** A denied Task (change add-connector-google-sheets D8): ids only, never a file name. */
export const grantNotifyJobSchema = z.strictObject({ companyId: uuid, taskId: uuid });
export type GrantNotifyJob = z.infer<typeof grantNotifyJobSchema>;

export interface GrantQueue {
  readonly notify: (job: GrantNotifyJob, options?: SendOptions) => Promise<void>;
}

export const maintenanceJobSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('retention') }),
  z.strictObject({ kind: z.literal('probation') }),
  /** Morning report sends older than 400 days (change add-payroll-and-morning-report D11). */
  z.strictObject({ kind: z.literal('morning_report_cleanup') }),
]);
export type MaintenanceJob = z.infer<typeof maintenanceJobSchema>;

/**
 * Skill builder jobs (change add-skill-builder-vi D4): ids and the reservation token only,
 * never the story, answers or draft. The job claims its session with `token` before calling
 * the model; a replaced or already claimed token does nothing.
 */
export const SKILL_BUILDER_TURN_KINDS = ['start', 'answer', 'write_now', 'test_data'] as const;
export const skillBuilderJobSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('turn'),
    companyId: uuid,
    sessionId: uuid,
    token: uuid,
    turn: z.enum(SKILL_BUILDER_TURN_KINDS),
  }),
  z.strictObject({
    kind: z.literal('trial'),
    companyId: uuid,
    sessionId: uuid,
    token: uuid,
    testDataId: z.string().min(1).max(64),
  }),
]);
export type SkillBuilderJob = z.infer<typeof skillBuilderJobSchema>;

export interface SkillBuilderQueue {
  readonly send: (job: SkillBuilderJob, options?: SendOptions) => Promise<void>;
}

/** A script run job carries the run id only: request and files stay in the DB (D9). */
export const skillScriptJobSchema = z.strictObject({ companyId: uuid, runId: uuid });
export type SkillScriptJob = z.infer<typeof skillScriptJobSchema>;

export interface SkillScriptQueue {
  readonly trial: (job: SkillScriptJob, options?: SendOptions) => Promise<void>;
}

export interface ScheduleQueue {
  readonly notify: (job: ScheduleNotifyJob, options?: SendOptions) => Promise<void>;
}

export interface ApprovalQueue {
  readonly send: (job: ApprovalJob, options?: SendOptions) => Promise<void>;
}

export interface SendOptions {
  /** Enqueue inside this transaction: rolled back with it (0.2 #161). */
  readonly tx?: CompanyTx;
  readonly startAfter?: Date;
  /** pg-boss singleton key: one job per key while it is queued. */
  readonly singletonKey?: string;
}

export interface ChannelQueue {
  readonly send: (job: ChannelJob, options?: SendOptions) => Promise<void>;
  readonly deliver: (job: DeliverJob, options?: SendOptions) => Promise<void>;
}

export const taskJobSchema = z.strictObject({ companyId: z.uuid(), taskId: z.uuid() });
export type TaskJob = z.infer<typeof taskJobSchema>;

/** What api and runner send. The runner also works the queues (apps/runner). */
export interface TaskQueue {
  /** task.start after `afterMs` (the coalescing window, design D4). */
  readonly sendStart: (job: TaskJob, afterMs: number, options?: SendOptions) => Promise<void>;
  readonly sendRun: (job: TaskJob) => Promise<void>;
}

export interface QueueHandle {
  readonly boss: PgBoss;
  readonly queue: TaskQueue;
  readonly channels: ChannelQueue;
  readonly approvals: ApprovalQueue;
  readonly schedules: ScheduleQueue;
  readonly grants: GrantQueue;
  readonly skillBuilder: SkillBuilderQueue;
  readonly skillScripts: SkillScriptQueue;
  /** Stops fetching, waits up to `timeoutMs` for running handlers (design D9). */
  readonly stop: (timeoutMs: number) => Promise<void>;
}

export interface QueueOptions {
  readonly connectionString: string;
  readonly onError: (error: unknown) => void;
  /** Only the runner maintains pg-boss (expiry, archive) and runs schedules. */
  readonly supervise?: boolean;
  /** task.run may stay active this long before pg-boss expires it (> TASK_MAX_SECONDS). */
  readonly runExpireSeconds?: number;
}

export async function startQueue(options: QueueOptions): Promise<QueueHandle> {
  const supervise = options.supervise ?? false;
  const boss = new PgBoss({
    connectionString: options.connectionString,
    schema: 'pgboss',
    max: 4,
    supervise,
    schedule: supervise,
    // Tables are installed by migration 0007 as dw_owner; dw_app has DML only.
    migrate: false,
    reindex: false,
    application_name: 'dw-queue',
  });
  boss.on('error', options.onError);
  await boss.start();
  await ensureQueue(boss, QUEUE_NAMES.start, { retryLimit: 2, retryDelay: 1 });
  // No retry: a Task whose runner died is never run again (0.2 #132).
  await ensureQueue(boss, QUEUE_NAMES.run, {
    retryLimit: 0,
    expireInSeconds: options.runExpireSeconds ?? 600,
  });
  await ensureQueue(boss, QUEUE_NAMES.reap, { retryLimit: 0 });
  await ensureQueue(boss, QUEUE_NAMES.channel, {
    retryLimit: 5,
    retryDelay: 5,
    retryBackoff: true,
  });
  await ensureQueue(boss, QUEUE_NAMES.deliver, { retryLimit: 0 });
  await ensureQueue(boss, QUEUE_NAMES.approval, {
    retryLimit: 3,
    retryDelay: 5,
    retryBackoff: true,
  });
  // A missed tick is caught by the next one; maintenance runs again the next day.
  await ensureQueue(boss, QUEUE_NAMES.scheduleTick, { retryLimit: 0 });
  await ensureQueue(boss, QUEUE_NAMES.scheduleNotify, {
    retryLimit: 3,
    retryDelay: 30,
    retryBackoff: true,
  });
  await ensureQueue(boss, QUEUE_NAMES.grantNotify, {
    retryLimit: 3,
    retryDelay: 30,
    retryBackoff: true,
  });
  await ensureQueue(boss, QUEUE_NAMES.maintenance, { retryLimit: 1, retryDelay: 600 });
  // No retry: alerts are deduplicated per day and notices are claimed before sending, so a
  // missed run is caught by the next one and nothing is sent twice (D12, D13).
  await ensureQueue(boss, QUEUE_NAMES.monitor, { retryLimit: 0 });
  await ensureQueue(boss, QUEUE_NAMES.reviewNotify, { retryLimit: 0 });
  // No retry: each report is claimed once per day; a missed tick is caught by the next one.
  await ensureQueue(boss, QUEUE_NAMES.morningReportTick, { retryLimit: 0 });
  // No retry: a turn is paid for once; the user sends the command again (D4).
  await ensureQueue(boss, QUEUE_NAMES.skillBuilder, { retryLimit: 0, expireInSeconds: 600 });
  await ensureQueue(boss, QUEUE_NAMES.skillBuilderSweep, { retryLimit: 0 });
  // No retry: a run is paid for once; a dead job is ended by the sweep, never rerun (D9).
  await ensureQueue(boss, QUEUE_NAMES.skillScriptTrial, { retryLimit: 0, expireInSeconds: 300 });
  await ensureQueue(boss, QUEUE_NAMES.skillScriptSweep, { retryLimit: 0 });

  const queue: TaskQueue = {
    sendStart: async (job, afterMs, sendOptions) => {
      await boss.send(QUEUE_NAMES.start, taskJobSchema.parse(job), {
        startAfter: new Date(Date.now() + Math.max(0, afterMs)),
        ...dbOption(sendOptions),
      });
    },
    sendRun: async (job) => {
      // No singletonKey: a second job for the same Task is harmless (claimTask runs it
      // once), while a deduplicated send could leave the next Task waiting for the reaper.
      await boss.send(QUEUE_NAMES.run, taskJobSchema.parse(job));
    },
  };
  const channels: ChannelQueue = {
    send: async (job, sendOptions) => {
      await boss.send(QUEUE_NAMES.channel, channelJobSchema.parse(job), {
        ...dbOption(sendOptions),
        ...(sendOptions?.startAfter ? { startAfter: sendOptions.startAfter } : {}),
        ...(sendOptions?.singletonKey ? { singletonKey: sendOptions.singletonKey } : {}),
      });
    },
    deliver: async (job, sendOptions) => {
      await boss.send(QUEUE_NAMES.deliver, deliverJobSchema.parse(job), dbOption(sendOptions));
    },
  };
  const approvals: ApprovalQueue = {
    send: async (job, sendOptions) => {
      await boss.send(QUEUE_NAMES.approval, approvalJobSchema.parse(job), dbOption(sendOptions));
    },
  };
  const schedules: ScheduleQueue = {
    notify: async (job, sendOptions) => {
      await boss.send(
        QUEUE_NAMES.scheduleNotify,
        scheduleNotifyJobSchema.parse(job),
        dbOption(sendOptions),
      );
    },
  };
  const grants: GrantQueue = {
    notify: async (job, sendOptions) => {
      await boss.send(
        QUEUE_NAMES.grantNotify,
        grantNotifyJobSchema.parse(job),
        dbOption(sendOptions),
      );
    },
  };
  const skillBuilder: SkillBuilderQueue = {
    send: async (job, sendOptions) => {
      await boss.send(
        QUEUE_NAMES.skillBuilder,
        skillBuilderJobSchema.parse(job),
        dbOption(sendOptions),
      );
    },
  };
  const skillScripts: SkillScriptQueue = {
    trial: async (job, sendOptions) => {
      await boss.send(
        QUEUE_NAMES.skillScriptTrial,
        skillScriptJobSchema.parse(job),
        dbOption(sendOptions),
      );
    },
  };
  return Object.freeze({
    boss,
    queue,
    channels,
    approvals,
    schedules,
    grants,
    skillBuilder,
    skillScripts,
    stop: (timeoutMs: number) => boss.stop({ graceful: true, timeout: timeoutMs }),
  });
}

function dbOption(options: SendOptions | undefined) {
  return options?.tx ? { db: fromDrizzle(options.tx, sql) } : {};
}

async function ensureQueue(
  boss: PgBoss,
  name: string,
  options: {
    retryLimit: number;
    retryDelay?: number;
    retryBackoff?: boolean;
    expireInSeconds?: number;
  },
): Promise<void> {
  const existing = await boss.getQueue(name);
  if (existing) {
    await boss.updateQueue(name, options);
    return;
  }
  await boss.createQueue(name, options);
}

/** A channel queue that records jobs, for tests that do not run pg-boss. */
export function createRecordingChannelQueue(): ChannelQueue & {
  readonly jobs: ChannelJob[];
  readonly deliveries: DeliverJob[];
  /** Options of each `send`, same order as `jobs` (no transaction object). */
  readonly options: Array<{ readonly startAfter?: Date; readonly singletonKey?: string }>;
} {
  const jobs: ChannelJob[] = [];
  const deliveries: DeliverJob[] = [];
  const options: Array<{ readonly startAfter?: Date; readonly singletonKey?: string }> = [];
  return {
    jobs,
    deliveries,
    options,
    send: async (job, sendOptions) => {
      jobs.push(channelJobSchema.parse(job));
      options.push({
        startAfter: sendOptions?.startAfter,
        singletonKey: sendOptions?.singletonKey,
      });
    },
    deliver: async (job) => {
      deliveries.push(deliverJobSchema.parse(job));
    },
  };
}

/** An approval queue that records jobs, for tests that do not run pg-boss. */
export function createRecordingApprovalQueue(): ApprovalQueue & { readonly jobs: ApprovalJob[] } {
  const jobs: ApprovalJob[] = [];
  return {
    jobs,
    send: async (job) => {
      jobs.push(approvalJobSchema.parse(job));
    },
  };
}

/** A skill builder queue that records jobs, for tests that do not run pg-boss. */
export function createRecordingSkillBuilderQueue(): SkillBuilderQueue & {
  readonly jobs: SkillBuilderJob[];
} {
  const jobs: SkillBuilderJob[] = [];
  return {
    jobs,
    send: async (job) => {
      jobs.push(skillBuilderJobSchema.parse(job));
    },
  };
}

/** A schedule queue that records jobs, for tests that do not run pg-boss. */
export function createRecordingScheduleQueue(): ScheduleQueue & {
  readonly jobs: ScheduleNotifyJob[];
} {
  const jobs: ScheduleNotifyJob[] = [];
  return {
    jobs,
    notify: async (job) => {
      jobs.push(scheduleNotifyJobSchema.parse(job));
    },
  };
}

/** A grant queue that records jobs, for tests that do not run pg-boss. */
export function createRecordingGrantQueue(): GrantQueue & { readonly jobs: GrantNotifyJob[] } {
  const jobs: GrantNotifyJob[] = [];
  return {
    jobs,
    notify: async (job) => {
      jobs.push(grantNotifyJobSchema.parse(job));
    },
  };
}

/** A queue that records jobs, for tests that do not run pg-boss. */
export function createRecordingQueue(): TaskQueue & {
  readonly starts: Array<{ job: TaskJob; afterMs: number }>;
  readonly runs: TaskJob[];
} {
  const starts: Array<{ job: TaskJob; afterMs: number }> = [];
  const runs: TaskJob[] = [];
  return {
    starts,
    runs,
    sendStart: async (job, afterMs) => {
      starts.push({ job, afterMs });
    },
    sendRun: async (job) => {
      runs.push(job);
    },
  };
}

/**
 * A queue for processes that must start without the database (apps/api, spec
 * service-health): pg-boss starts in the background and retries every `retryMs`. A send
 * before it is up throws; the caller logs it and the reaper re-sends after 2 minutes.
 */
export function startQueueInBackground(options: QueueOptions & { readonly retryMs?: number }): {
  readonly queue: TaskQueue;
  readonly channels: ChannelQueue;
  readonly approvals: ApprovalQueue;
  readonly skillBuilder: SkillBuilderQueue;
  readonly skillScripts: SkillScriptQueue;
  readonly stop: (timeoutMs: number) => Promise<void>;
} {
  let handle: QueueHandle | null = null;
  let stopped = false;
  let timer: NodeJS.Timeout | null = null;
  const attempt = () => {
    if (stopped) return;
    startQueue(options).then(
      async (started) => {
        if (stopped) await started.stop(1_000);
        else handle = started;
      },
      (error: unknown) => {
        options.onError(error);
        timer = setTimeout(attempt, options.retryMs ?? 5_000);
      },
    );
  };
  attempt();
  const started = (): QueueHandle => {
    if (!handle) throw new Error('task queue not started yet');
    return handle;
  };
  return {
    queue: {
      sendStart: (job, afterMs, sendOptions) =>
        started().queue.sendStart(job, afterMs, sendOptions),
      sendRun: (job) => started().queue.sendRun(job),
    },
    channels: {
      send: (job, sendOptions) => started().channels.send(job, sendOptions),
      deliver: (job, sendOptions) => started().channels.deliver(job, sendOptions),
    },
    approvals: {
      send: (job, sendOptions) => started().approvals.send(job, sendOptions),
    },
    skillBuilder: {
      send: (job, sendOptions) => started().skillBuilder.send(job, sendOptions),
    },
    skillScripts: {
      trial: (job, sendOptions) => started().skillScripts.trial(job, sendOptions),
    },
    stop: async (timeoutMs) => {
      stopped = true;
      if (timer) clearTimeout(timer);
      await handle?.stop(timeoutMs);
    },
  };
}

/** A skill script queue that records jobs, for tests that do not run pg-boss. */
export function createRecordingSkillScriptQueue(): SkillScriptQueue & {
  readonly jobs: SkillScriptJob[];
} {
  const jobs: SkillScriptJob[] = [];
  return {
    jobs,
    trial: async (job) => {
      jobs.push(skillScriptJobSchema.parse(job));
    },
  };
}
