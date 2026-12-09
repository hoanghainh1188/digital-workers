import type { Provider } from '@dw/billing';
import {
  type BudgetWarning,
  type ChannelAdapter,
  type ChannelKind,
  type IntakeWorker,
  noteBudgetWarning,
  readIntake,
} from '@dw/channels';
import { actionByKey } from '@dw/connectors';
import {
  type ActionDefinition,
  APPROVAL_TEXTS,
  buildSystemPrompt,
  CHANNEL_TEXTS,
  type CoalesceWindow,
  type NoticeKind,
  noticeText,
  SCHEDULE_TEXT,
  type TaskLimits,
  type Visibility,
  wrapData,
} from '@dw/core';
import {
  type CompanyTx,
  claimTask,
  closeWindowIfDue,
  conversationById,
  conversationChannel,
  type Database,
  databaseNow,
  directConversationFor,
  finishTask,
  heartbeat,
  lockConversation,
  memberName,
  nextRunnable,
  pendingApprovalsOfConversation,
  recordAudit,
  recordGrantDenial,
  type StopReason,
  setConnectionStatus,
  settleScheduledTask,
  type TaskRow,
  taskById,
  tasksNeedingAttention,
  withCompany,
  workerApprovalFacts,
} from '@dw/db';
import type { ApprovalQueue, GrantQueue, ScheduleQueue, TaskJob, TaskQueue } from '@dw/db/queue';
import type { Gateway, Sandbox } from '@dw/llm';
import { approversNamed, summaryOf } from './approval-view.ts';
import { createRouter, type Route } from './routing.ts';
import { actionToolSet } from './runtime/action-tools.ts';
import { type ConnectorRuntime, connectorToolSet, type Denial } from './runtime/connector-tools.ts';
import { loadTaskContext } from './runtime/context.ts';
import { resolveFileLinks } from './runtime/file-links.ts';
import { type LoopLogger, runLoop } from './runtime/loop.ts';
import { toModelMessages } from './runtime/messages.ts';
import { type ScriptRules, scriptToolOffered, scriptToolSet } from './runtime/script-tool.ts';
import { taskSink } from './runtime/sink.ts';
import { groupToolSet, skillToolSet } from './runtime/skill-tools.ts';
import { repeatTyping } from './runtime/typing.ts';

export interface TaskHandlerDeps {
  readonly database: Pick<Database, 'db' | 'pool'>;
  readonly gateway: Gateway;
  /** Web chat, and the default for a conversation whose channel is not in `channels`. */
  readonly channel: ChannelAdapter;
  /** Chat apps by kind (change add-channel-telegram D1): chosen by the conversation. */
  readonly channels?: Partial<Record<ChannelKind, ChannelAdapter>>;
  /** "Đang làm…" is repeated this often on chat apps (Telegram keeps it ~5 s). */
  readonly typingRepeatMs?: number;
  /**
   * "Đang làm…" is repeated this often on web chat (change 5b D9, 0.2 #167): the page hides
   * it after 20 s without one, so a long Task stays visible and a reloaded page sees it.
   */
  readonly webTypingRepeatMs?: number;
  readonly queue: TaskQueue;
  readonly model: { readonly provider: Provider; readonly id: string };
  readonly limits: TaskLimits;
  readonly window: CoalesceWindow;
  readonly logger: LoopLogger;
  readonly onBudgetExhausted?: (companyId: string, worker: IntakeWorker) => Promise<void>;
  /** "80% ngân sách" email, after the commit that ended a Task (add-payroll-and-morning-report D4). */
  readonly onBudgetWarning?: (warning: BudgetWarning) => Promise<void>;
  /** Heartbeat while a model call is in flight (design D9). Default 15 s. */
  readonly heartbeatMs?: number;
  /** Reaper thresholds (design D9, 0.2 #132, #137). */
  readonly lostAfterSeconds?: number;
  readonly orphanAfterSeconds?: number;
  readonly now?: () => number;
  /**
   * Action tools and the approval queue (change add-approval-inbox D5). Without them the worker
   * has read-only tools only, as before change 7.
   */
  readonly approvals?: {
    readonly actions: readonly ActionDefinition[];
    readonly queue: ApprovalQueue;
  };
  /** The manager's notice of a failed scheduled Task (change add-schedules D6). */
  readonly schedules?: ScheduleQueue;
  /** Skill scripts (change add-skill-scripts D5): without a sandbox, `run_skill_script` is never offered. */
  readonly scripts?: {
    readonly sandbox: Sandbox;
    /** Origin of the `/files/<run>/<file>` download pages linked in answers (D5). */
    readonly webOrigin: string;
  };
  /** Connector tools (change add-connector-google-sheets): without them, none are offered. */
  readonly connectors?: Omit<ConnectorRuntime, 'onAuthFailed'> & {
    /** `grant.notify`: the manager hears of a denied Task once (D8). */
    readonly grants: GrantQueue;
  };
}

export interface TaskHandlers {
  readonly start: (job: TaskJob) => Promise<void>;
  readonly run: (job: TaskJob) => Promise<void>;
  readonly reap: () => Promise<void>;
}

/** Reason a Task is cancelled when the start-time re-check fails (design D5). */
const CANCEL_REASON: Readonly<Record<NoticeKind, StopReason>> = {
  worker_suspended: 'worker_suspended',
  worker_offboarded: 'worker_offboarded',
  credit_exhausted: 'credit_exhausted',
  budget_exhausted: 'budget_exhausted',
  no_access: 'no_access',
  // Chat-app refusals (change add-channel-telegram, design D7).
  not_assigned: 'no_access',
  worker_draft: 'worker_unavailable',
  worker_probation_web_only: 'worker_unavailable',
  max_steps: 'max_steps',
  max_seconds: 'max_seconds',
  max_charge: 'max_charge',
  credit_exhausted_midway: 'credit_exhausted',
  runner_lost: 'runner_lost',
  permission_denied: 'permission_denied',
  script_timeout: 'script_timeout',
  error: 'error',
};

export function createTaskHandlers(deps: TaskHandlerDeps): TaskHandlers {
  const now = deps.now ?? Date.now;
  const heartbeatMs = deps.heartbeatMs ?? 15_000;

  const route = createRouter(deps);

  /** Sends the next queued Task of the conversation, if it may start now (design D2). */
  async function dispatchNext(companyId: string, conversationId: string | null): Promise<void> {
    const next = await withCompany(deps.database, companyId, (tx) =>
      nextRunnable(tx, conversationId),
    );
    if (next) await deps.queue.sendRun({ companyId, taskId: next });
  }

  async function start(job: TaskJob): Promise<void> {
    const outcome = await withCompany(deps.database, job.companyId, async (tx) => {
      const task = await taskById(tx, job.taskId);
      if (!task?.conversationId) return { kind: 'not_collecting' } as const;
      await lockConversation(tx, task.conversationId);
      return closeWindowIfDue(tx, job.taskId, deps.window);
    });
    if (outcome.kind === 'wait') await deps.queue.sendStart(job, outcome.ms);
    if (outcome.kind === 'queued' && outcome.runnable) await deps.queue.sendRun(job);
  }

  async function run(job: TaskJob): Promise<void> {
    const startedAtMs = now();
    const claim = await withCompany(deps.database, job.companyId, async (tx) => {
      const queued = await taskById(tx, job.taskId);
      if (!queued?.conversationId) return null;
      await lockConversation(tx, queued.conversationId);
      const task = await claimTask(tx, job.taskId);
      if (!task) return null;
      // The worker or the person may have changed while the Task waited (design D5).
      const intake = task.requestedByMemberId
        ? await readIntake(tx, { workerId: task.workerId, memberId: task.requestedByMemberId })
        : null;
      return { task, intake };
    });
    // 0 rows: another runner took it, or it is not its turn (design D2). Drop the job.
    if (!claim) return;
    const { task, intake } = claim;

    if (intake?.decision.kind !== 'accept') {
      const notice: NoticeKind =
        intake?.decision.kind === 'notice' ? intake.decision.notice : 'no_access';
      await cancel(task, notice, intake?.worker.name ?? '');
      if (notice === 'budget_exhausted' && intake && deps.onBudgetExhausted) {
        await deps
          .onBudgetExhausted(task.companyId, intake.worker)
          .catch((error: unknown) =>
            deps.logger.error({ taskId: task.id, error: describe(error) }, 'budget alert failed'),
          );
      }
      return;
    }

    let stopTyping: (() => void) | null = null;
    const beat = setInterval(() => {
      void withCompany(deps.database, task.companyId, (tx) => heartbeat(tx, task.id)).catch(
        (error: unknown) =>
          deps.logger.warn({ taskId: task.id, error: describe(error) }, 'heartbeat failed'),
      );
    }, heartbeatMs);
    try {
      const context = await withCompany(deps.database, task.companyId, (tx) =>
        loadTaskContext(tx, task),
      );
      if (!context) {
        await end(task, 'failed', 'error', noticeText('error', ''));
        return;
      }
      const where = await route(task);
      const typing = () =>
        where.adapter
          .sendTyping(where.target)
          .catch((error: unknown) =>
            deps.logger.warn({ taskId: task.id, error: describe(error) }, 'typing failed'),
          );
      await typing();
      // Telegram shows "typing" for ~5 s only, web chat hides it after 20 s: repeat until
      // the Task ends (spec channel-adapter, web-chat).
      stopTyping = repeatTyping(where.adapter.kind, deps, () => void typing());
      const group = Boolean(where.conversation?.chatGroupId);
      const { promptAt, connectorTools } = await withCompany(
        deps.database,
        task.companyId,
        async (tx) => ({
          promptAt: await databaseNow(tx),
          connectorTools: deps.connectors ? await connectorToolSet(tx, task.workerId) : {},
        }),
      );
      const scriptRules: ScriptRules = {
        provider: deps.model.provider,
        probation: context.profile.status === 'probation',
      };
      const offerScripts = Boolean(deps.scripts) && scriptToolOffered(context.skills, scriptRules);
      // Set when the step that went over a grant ended the Task (D8); false: already ended.
      let deniedEnded = false;
      const denied: { warning: BudgetWarning | null } = { warning: null };
      const result = await runLoop(
        {
          database: deps.database,
          gateway: deps.gateway,
          model: deps.model,
          limits: deps.limits,
          logger: deps.logger,
          now,
        },
        {
          companyId: task.companyId,
          workerId: task.workerId,
          taskId: task.id,
          system: await systemWithPending(
            task,
            buildSystemPrompt(context.profile, context.summaries, promptAt),
          ),
          messages: toModelMessages(
            context.history,
            context.taskMessages,
            group ? { requesterMemberId: task.requestedByMemberId } : undefined,
          ),
          tools: {
            ...(group ? groupToolSet() : skillToolSet()),
            ...actionToolSet(deps.approvals?.actions ?? []),
            ...connectorTools,
            ...(offerScripts ? scriptToolSet() : {}),
          },
          group,
          startedAtMs,
          sink: taskSink({
            workerId: task.workerId,
            taskId: task.id,
            skills: context.skills,
            scriptRules,
            ...(deps.scripts
              ? {
                  scripts: {
                    database: deps.database,
                    sandbox: deps.scripts.sandbox,
                    model: deps.model,
                    companyId: task.companyId,
                    logger: deps.logger,
                  },
                }
              : {}),
            ...(deps.approvals
              ? {
                  actions: {
                    definitions: deps.approvals.actions,
                    context: {
                      assignerMemberId: task.requestedByMemberId,
                      queue: deps.approvals.queue,
                    },
                  },
                }
              : {}),
            ...(deps.connectors
              ? {
                  connectors: {
                    open: deps.connectors.open,
                    connect: deps.connectors.connect,
                    workerName: context.profile.workerName,
                    onAuthFailed: (connectionId: string) =>
                      withCompany(deps.database, task.companyId, (tx) =>
                        setConnectionStatus(tx, connectionId, 'needs_check'),
                      ),
                    onDenied: async (tx: CompanyTx, denial: Denial) => {
                      deniedEnded = await deny(tx, task, denial, denied);
                    },
                  },
                }
              : {}),
          }),
        },
      );
      stopTyping();
      const name = context.profile.workerName;
      const replyTo = context.taskMessages.at(-1)?.externalMessageId ?? undefined;
      const scheduleLabel =
        context.taskMessages.find((message) => message.scheduleLabel)?.scheduleLabel ?? null;
      if (result.kind === 'denied') {
        await warn(denied.warning);
        if (deniedEnded) {
          deps.logger.info(
            { companyId: task.companyId, taskId: task.id, status: 'failed' },
            'task stopped: over its data grant',
          );
          await deliver(task, noticeText('permission_denied', name), 'notice', '', {
            visibility: result.visibility,
            replyTo,
            scheduleLabel,
          });
        } else {
          deps.logger.warn({ companyId: task.companyId, taskId: task.id }, 'task ended elsewhere');
        }
      } else if (result.kind === 'lost') {
        deps.logger.warn({ companyId: task.companyId, taskId: task.id }, 'task ended elsewhere');
      } else if (result.kind === 'waiting') {
        await waiting(
          task,
          result.approval.groups.map((group) => group.approver),
          name,
          replyTo,
        );
      } else if (result.kind === 'answer' && result.text.trim()) {
        // `[[file:<id>]]` → download link of this Task's own output, others dropped (D5).
        const scripts = deps.scripts;
        const text = scripts
          ? await withCompany(deps.database, task.companyId, (tx) =>
              resolveFileLinks(tx, { taskId: task.id, webOrigin: scripts.webOrigin }, result.text),
            )
          : result.text;
        await end(task, 'succeeded', null, text.trim(), 'worker', '', {
          visibility: result.visibility,
          replyTo,
          scheduleLabel,
        });
      } else if (result.kind === 'answer') {
        // An empty answer is a failure: the notice is "stop" (red), not neutral (review #62).
        await end(task, 'failed', 'error', noticeText('error', name), 'notice', '', {
          visibility: result.visibility,
          replyTo,
          scheduleLabel,
        });
      } else if (result.kind === 'stopped') {
        const notice: NoticeKind =
          result.reason === 'credit_exhausted' ? 'credit_exhausted_midway' : result.reason;
        await end(
          task,
          // A script past its deadline is a failure, not a limit (change add-skill-scripts D2).
          result.reason === 'script_timeout' ? 'failed' : 'stopped',
          result.reason,
          noticeText(notice, name),
          'notice',
          result.partialText,
          { visibility: result.visibility, replyTo, scheduleLabel },
        );
      } else {
        await end(task, 'failed', 'error', noticeText('error', name));
      }
    } catch (error) {
      deps.logger.error({ taskId: task.id, error: describe(error) }, 'task failed');
      await end(task, 'failed', 'error', noticeText('error', '')).catch((failure: unknown) =>
        deps.logger.error({ taskId: task.id, error: describe(failure) }, 'task not ended'),
      );
    } finally {
      clearInterval(beat);
      stopTyping?.();
    }
  }

  /**
   * Ends the Task under the conversation lock first, and replies only when this runner
   * ended it: a Task the reaper already marked lost gets no second reply (design D9). The
   * next Task is dispatched after the reply, so answers keep the order of the messages.
   */
  async function end(
    task: TaskRow,
    status: 'succeeded' | 'failed' | 'stopped',
    reason: StopReason | null,
    text: string,
    role: 'worker' | 'notice' = 'notice',
    partialText = '',
    reply: {
      readonly visibility: Visibility;
      readonly replyTo?: string;
      /** Scheduled Task: its label opens the reply on chat apps (change add-schedules D5). */
      readonly scheduleLabel?: string | null;
    } = {
      visibility: 'group',
    },
  ): Promise<void> {
    let warning: BudgetWarning | null = null;
    const ended = await withCompany(deps.database, task.companyId, async (tx) => {
      if (task.conversationId) await lockConversation(tx, task.conversationId);
      const done = await finishTask(tx, task.id, status, reason);
      if (done) warning = await settle(tx, task, status);
      return done;
    });
    await warn(warning);
    if (!ended) {
      deps.logger.warn(
        { companyId: task.companyId, taskId: task.id },
        'task already ended: no reply',
      );
      return;
    }
    deps.logger.info(
      { companyId: task.companyId, taskId: task.id, status, stopReason: reason },
      'task finished',
    );
    await deliver(task, text, role, partialText, reply);
  }

  /** Replies for a Task this runner ended, then dispatches the next one (design D9). */
  async function deliver(
    task: TaskRow,
    text: string,
    role: 'worker' | 'notice',
    partialText: string,
    reply: {
      readonly visibility: Visibility;
      readonly replyTo?: string;
      readonly scheduleLabel?: string | null;
    },
  ): Promise<void> {
    try {
      const where = await route(task);
      const prefix =
        reply.scheduleLabel && where.adapter.kind !== 'web'
          ? `${SCHEDULE_TEXT.replyPrefix(reply.scheduleLabel)}\n`
          : '';
      const parts = [
        ...(partialText.trim() ? [{ text: partialText.trim(), role: 'worker' as const }] : []),
        { text, role },
      ].map((part, index) => (index === 0 ? { ...part, text: `${prefix}${part.text}` } : part));
      if (where.conversation?.chatGroupId && reply.visibility === 'private') {
        await sendPrivately(task, where, parts, reply.replyTo);
      } else {
        for (const part of parts) {
          await where.adapter.send(where.target, {
            ...part,
            taskId: task.id,
            ...(where.conversation?.chatGroupId && reply.replyTo
              ? { replyToExternalId: reply.replyTo }
              : {}),
          });
        }
      }
    } catch (error) {
      deps.logger.error({ taskId: task.id, error: describe(error) }, 'reply not sent');
    }
    await dispatchNext(task.companyId, task.conversationId);
  }

  /**
   * The Task stopped before an action that needs approval (change add-approval-inbox D5): it
   * stays `waiting_approval` (set with the Approval), the assigner hears who must approve —
   * never the content, also in a group — and the next Task of the conversation may start.
   */
  async function waiting(
    task: TaskRow,
    approvers: Parameters<typeof approversNamed>[1],
    workerName: string,
    replyTo: string | undefined,
  ): Promise<void> {
    deps.logger.info({ companyId: task.companyId, taskId: task.id }, 'task waiting for approval');
    // An approved action runs no model, so the Task's cost is final here: the 80% check runs
    // now, as a rejected / expired / executed Approval ends the Task outside the runner (D4).
    try {
      await warn(
        await withCompany(deps.database, task.companyId, (tx) =>
          noteBudgetWarning(tx, task.companyId, task.id, new Date(now())),
        ),
      );
    } catch (error) {
      deps.logger.error({ taskId: task.id, error: describe(error) }, 'budget warning not checked');
    }
    try {
      const names = await withCompany(deps.database, task.companyId, async (tx) => {
        const facts = await workerApprovalFacts(tx, task.workerId);
        return facts ? approversNamed(tx, approvers, facts) : '';
      });
      const where = await route(task);
      await where.adapter.send(where.target, {
        text: APPROVAL_TEXTS.waiting(names, workerName),
        role: 'notice',
        taskId: task.id,
        ...(where.conversation?.chatGroupId && replyTo ? { replyToExternalId: replyTo } : {}),
      });
    } catch (error) {
      deps.logger.error({ taskId: task.id, error: describe(error) }, 'waiting notice not sent');
    }
    await dispatchNext(task.companyId, task.conversationId);
  }

  /**
   * The approvals still pending in this conversation, as data (0.2 #194): the model can answer
   * "đang chờ duyệt K7Q2" instead of asking again. Code-side dedupe stays the real guard.
   */
  async function systemWithPending(task: TaskRow, system: string): Promise<string> {
    const requester = task.requestedByMemberId;
    if (!deps.approvals || !task.conversationId || !requester) return system;
    const found = await withCompany(deps.database, task.companyId, async (tx) => ({
      pending: await pendingApprovalsOfConversation(tx, task.conversationId ?? '', requester),
      group: Boolean((await conversationById(tx, task.conversationId ?? ''))?.chatGroupId),
    }));
    if (found.pending.length === 0) return system;
    // In a group the answer may be seen by everyone: the code and kind of action only.
    const lines = found.pending.map((row) =>
      found.group
        ? `${row.code} · ${actionByKey(row.actionKey)?.label ?? row.actionKey}`
        : `${row.code} · ${summaryOf(row).replace(/\n/g, ' ')}`,
    );
    return `${system}\n\n${APPROVAL_TEXTS.waitingData}\n${wrapData('approvals:pending', lines.join('\n'))}`;
  }

  /**
   * A group request whose answer is not for everyone (#017, design D9): the answer goes to
   * the requester's 1:1 chat with the same bot; the group only hears that it was sent, or
   * that it could not be — never the content.
   */
  async function sendPrivately(
    task: TaskRow,
    where: Route,
    parts: ReadonlyArray<{ readonly text: string; readonly role: 'worker' | 'notice' }>,
    replyTo: string | undefined,
  ): Promise<void> {
    const channelId = where.conversation?.workerChannelId;
    const requester = task.requestedByMemberId;
    const found =
      channelId && requester
        ? await withCompany(deps.database, task.companyId, async (tx) => ({
            directId: await directConversationFor(tx, {
              companyId: task.companyId,
              workerId: task.workerId,
              memberId: requester,
              workerChannelId: channelId,
            }),
            name: await memberName(tx, requester),
          }))
        : { directId: null, name: '' };
    // Parts sent to the requester, and whether every part arrived (review: a partial
    // answer must not be reported as "could not send privately").
    let arrived = 0;
    let complete = Boolean(found.directId);
    if (found.directId) {
      for (const part of parts) {
        const sent = await where.adapter.send(
          { ...where.target, chatExternalId: found.directId },
          { ...part, taskId: task.id },
        );
        arrived += sent.deliveredParts ?? (sent.delivered === false ? 0 : 1);
        if (sent.delivered === false) {
          complete = false;
          break;
        }
      }
    }
    const botUsername = await withCompany(
      deps.database,
      task.companyId,
      async (tx) =>
        (await conversationChannel(tx, where.target.chatExternalId))?.channel.botUsername ?? '',
    );
    await where.adapter.send(where.target, {
      text: complete
        ? CHANNEL_TEXTS.sentPrivately(found.name)
        : arrived > 0
          ? CHANNEL_TEXTS.sentPrivatelyInPart(found.name)
          : CHANNEL_TEXTS.cannotSendPrivately(botUsername),
      role: 'notice',
      taskId: task.id,
      ...(replyTo ? { replyToExternalId: replyTo } : {}),
    });
  }

  /**
   * End-of-Task hook for scheduled Tasks (change add-schedules D6), in the transaction that
   * ended it: the failure streak changes and the manager's notice is queued with it.
   */
  async function settle(
    tx: Parameters<typeof settleScheduledTask>[0],
    task: TaskRow,
    status: 'succeeded' | 'failed' | 'stopped',
  ): Promise<BudgetWarning | null> {
    if (task.source === 'schedule') {
      const notice = await settleScheduledTask(tx, task.id, status);
      if (notice) {
        await deps.schedules?.notify({ companyId: task.companyId, ...notice }, { tx });
      }
    }
    return noteBudgetWarning(tx, task.companyId, task.id, new Date(now()));
  }

  /** Sends a warning recorded by `settle` once its transaction committed (design D4). */
  async function warn(warning: BudgetWarning | null): Promise<void> {
    if (!warning || !deps.onBudgetWarning) return;
    await deps
      .onBudgetWarning(warning)
      .catch((error: unknown) =>
        deps.logger.error(
          { companyId: warning.companyId, workerId: warning.workerId, error: describe(error) },
          'budget warning not sent',
        ),
      );
  }

  /**
   * A call over the worker's grant (change add-connector-google-sheets D8), in the step's
   * transaction: the Task ends `failed/permission_denied`, `grant.denied` (no file, no value),
   * the denial row and the manager's `grant.notify` — or, for a scheduled Task, the schedule's
   * own failure notice instead. False when the Task had already ended.
   */
  async function deny(
    tx: CompanyTx,
    task: TaskRow,
    denial: Denial,
    out: { warning: BudgetWarning | null },
  ): Promise<boolean> {
    if (task.conversationId) await lockConversation(tx, task.conversationId);
    if (!(await finishTask(tx, task.id, 'failed', 'permission_denied'))) return false;
    await recordAudit(tx, {
      actorMemberId: null,
      action: 'grant.denied',
      targetType: 'task',
      targetId: task.id,
      fields: [`tool:${denial.tool}`, `need:${denial.need}`, `have:${denial.have ?? 'none'}`],
    });
    const scheduled = task.source === 'schedule';
    await recordGrantDenial(tx, { taskId: task.id, tool: denial.tool, notified: scheduled });
    if (!scheduled) {
      await deps.connectors?.grants.notify({ companyId: task.companyId, taskId: task.id }, { tx });
    }
    out.warning = await settle(tx, task, 'failed');
    return true;
  }

  async function cancel(task: TaskRow, notice: NoticeKind, workerName: string): Promise<void> {
    const ended = await withCompany(deps.database, task.companyId, async (tx) => {
      if (task.conversationId) await lockConversation(tx, task.conversationId);
      return finishTask(tx, task.id, 'cancelled', CANCEL_REASON[notice]);
    });
    if (ended) {
      const where = await route(task);
      await where.adapter.send(where.target, {
        text: noticeText(notice, workerName),
        role: 'notice',
        taskId: task.id,
      });
    }
    await dispatchNext(task.companyId, task.conversationId);
  }

  /** task.reap (design D9): lost runners and orphaned jobs, never running a Task twice. */
  async function reap(): Promise<void> {
    const due = await tasksNeedingAttention(deps.database, {
      lostAfterSeconds: deps.lostAfterSeconds ?? 60,
      orphanAfterSeconds: deps.orphanAfterSeconds ?? 120,
    });
    for (const item of due) {
      try {
        const job = { companyId: item.companyId, taskId: item.taskId };
        if (item.kind === 'collecting') await deps.queue.sendStart(job, 0);
        else if (item.kind === 'queued') await deps.queue.sendRun(job);
        else await markLost(item.companyId, item.taskId);
      } catch (error) {
        deps.logger.error({ taskId: item.taskId, error: describe(error) }, 'reap failed');
      }
    }
  }

  async function markLost(companyId: string, taskId: string): Promise<void> {
    const lostAfter = deps.lostAfterSeconds ?? 60;
    const lost = await withCompany(deps.database, companyId, async (tx) => {
      const row = await taskById(tx, taskId);
      if (!row?.conversationId || row.status !== 'running' || !row.heartbeatAt) return null;
      await lockConversation(tx, row.conversationId);
      const at = await databaseNow(tx);
      if (at.getTime() - row.heartbeatAt.getTime() < lostAfter * 1000) return null;
      // Never run again: the model may have been paid already (0.2 #132).
      if (!(await finishTask(tx, taskId, 'failed', 'runner_lost'))) return null;
      return { row, warning: await settle(tx, row, 'failed') };
    });
    if (!lost) return;
    const task = lost.row;
    await warn(lost.warning);
    deps.logger.warn({ companyId, taskId }, 'task lost: runner stopped reporting');
    const where = await route(task);
    await where.adapter.send(where.target, {
      text: noticeText('runner_lost', ''),
      role: 'notice',
      taskId,
    });
    await dispatchNext(companyId, task.conversationId);
  }

  return { start, run, reap };
}

function describe(error: unknown): string {
  return error instanceof Error ? error.name : 'unknown';
}
