import type { ChannelAdapter, ChannelKind } from '@dw/channels';
import {
  type AnyConnector,
  connectorByKey,
  openCredentials,
  type ToolContext,
} from '@dw/connectors';
import {
  ACTION_TIMEOUT_MS,
  APPROVAL_TEXTS,
  describeError,
  noticeText,
  runAction,
  TELEGRAM_APPROVAL_TEXTS,
} from '@dw/core';
import {
  type ApprovalRow,
  activeBotChannel,
  approvalById,
  approvalCards,
  approvalsDue,
  type CompanyTx,
  chatUserIds,
  claimNotice,
  claimOutcomeNotice,
  conversationById,
  type Database,
  expireApproval,
  finishWaitingTask,
  groupMemberIds,
  markReminded,
  memberEmails,
  memberNames,
  moveApproval,
  noticesOf,
  type ResolvedGrant,
  recordAudit,
  releaseNotice,
  releaseOutcomeNotice,
  requirementApprover,
  requirementsOf,
  resolveGrant,
  setConnectionStatus,
  settleScheduledTask,
  taskById,
  updateNotice,
  withCompany,
  workerApprovalFacts,
} from '@dw/db';
import type { ApprovalJob, ApprovalQueue, ScheduleQueue } from '@dw/db/queue';
import { approvalExpiredTemplate, approvalRequestTemplate, type Mailer } from '@dw/mail';
import {
  approvalAction,
  approvalUrl,
  effectivePayload,
  summaryOf,
  telegramDecidedText,
  telegramRequestText,
  zaloRequestText,
} from './approval-view.ts';
import { createRouter } from './routing.ts';
import type { LoopLogger } from './runtime/loop.ts';

/**
 * Approval jobs (change add-approval-inbox D7–D10): tell approvers, execute once, keep every
 * message in sync, and the 24 / 72-hour sweep run inside `task.reap`. Jobs carry ids only and
 * every handler is safe to run twice.
 */

export interface ApprovalJobDeps {
  readonly database: Pick<Database, 'db' | 'pool'>;
  /** Web chat (cards, notices). */
  readonly channel: ChannelAdapter;
  readonly channels?: Partial<Record<ChannelKind, ChannelAdapter>>;
  readonly mailer: Mailer;
  readonly webOrigin: string;
  readonly queue: ApprovalQueue;
  /** A scheduled Task that ends here counts for its schedule (change add-schedules D6). */
  readonly schedules?: ScheduleQueue;
  readonly logger: LoopLogger;
  /** `executing` longer than this = the runner died mid-way → failed, never re-run (D7). */
  readonly stuckAfterSeconds?: number;
  /**
   * Connector actions (change add-connector-google-sheets D9): credentials and clients.
   * Required: without it an approved connector write could only fail with no sign of why.
   */
  readonly connectors: {
    readonly open: (sealed: string, aad: string) => string;
    readonly connect: (connector: AnyConnector, credentials: unknown) => unknown;
  };
}

export interface ApprovalJobs {
  readonly handle: (job: ApprovalJob) => Promise<void>;
  readonly sweep: () => Promise<void>;
}

type NoticeVia = 'telegram' | 'zalo' | 'email' | 'web_card';

const STOP_FOR_WORKER = {
  suspended: 'worker_suspended',
  offboarded: 'worker_offboarded',
} as const;

export function createApprovalJobs(deps: ApprovalJobDeps): ApprovalJobs {
  const route = createRouter(deps);
  const telegram = deps.channels?.telegram;
  const zalo = deps.channels?.zalo;
  const inCompany = <T>(companyId: string, fn: (tx: CompanyTx) => Promise<T>) =>
    withCompany(deps.database, companyId, fn);
  const log = (approvalId: string, error: unknown, message: string) =>
    deps.logger.error({ approvalId, error: describeError(error) }, message);

  /** Streak and notice of a scheduled Task ended by its approval (change add-schedules D6). */
  async function settleSchedule(
    tx: CompanyTx,
    companyId: string,
    taskId: string,
    status: 'succeeded' | 'failed',
  ): Promise<void> {
    const notice = await settleScheduledTask(tx, taskId, status);
    if (notice) await deps.schedules?.notify({ companyId, ...notice }, { tx });
  }

  // ── notify (design D8) ────────────────────────────────────────────────────
  async function notify(companyId: string, approvalId: string, kind: 'notify' | 'remind') {
    const plan = await inCompany(companyId, async (tx) => {
      const approval = await approvalById(tx, approvalId);
      if (approval?.status !== 'pending') return null;
      const facts = await workerApprovalFacts(tx, approval.workerId);
      const task = await taskById(tx, approval.taskId);
      if (!facts || !task) return null;
      const conversation = task.conversationId
        ? await conversationById(tx, task.conversationId)
        : null;
      const recipients = new Set<string>();
      for (const requirement of await requirementsOf(tx, [approval.id])) {
        if (requirement.decision !== null) continue;
        for (const id of await groupMemberIds(tx, requirementApprover(requirement), facts)) {
          recipients.add(id);
        }
      }
      const ids = [...recipients];
      // Chat apps only for an active worker with an active bot (#146, design D8).
      const active = facts.workerStatus === 'active';
      const channel = active ? await activeBotChannel(tx, approval.workerId, 'telegram') : null;
      const zaloChannel = active ? await activeBotChannel(tx, approval.workerId, 'zalo') : null;
      return {
        approval,
        facts,
        conversation,
        ids,
        channel,
        zaloChannel,
        telegramIds: await chatUserIds(tx, 'telegram', ids),
        // Zalo links belong to one bot: only links with this worker's bot count (D8, D9).
        zaloIds: zaloChannel
          ? await chatUserIds(tx, 'zalo', ids, zaloChannel.botExternalId)
          : new Map<string, string>(),
        emails: await memberEmails(tx, ids),
        previous: kind === 'remind' ? await noticesOf(tx, approval.id) : [],
      };
    });
    if (!plan) return;
    const { approval, facts } = plan;
    const url = approvalUrl(deps.webOrigin, approval.id);
    let failed: unknown = null;
    for (const memberId of plan.ids) {
      const first = plan.previous.find(
        (notice) => notice.memberId === memberId && notice.kind === 'notify',
      );
      // The web card goes to the assigner's own web conversation instead of Telegram / email.
      const webCard =
        kind === 'notify' &&
        plan.conversation?.kind === 'web' &&
        approval.assignerMemberId === memberId;
      const telegramUser = plan.telegramIds.get(memberId);
      const zaloUser = plan.zaloIds.get(memberId);
      // Telegram (buttons) → Zalo (short code) → email (D8); a reminder follows the first.
      const via: NoticeVia =
        kind === 'remind' && first && first.via !== 'group'
          ? first.via
          : webCard
            ? 'web_card'
            : plan.channel && telegramUser && telegram?.sendApproval
              ? 'telegram'
              : plan.zaloChannel && zaloUser && zalo?.sendApproval
                ? 'zalo'
                : 'email';
      try {
        await tell(memberId, via, kind, { approval, facts, plan, telegramUser, zaloUser, url });
      } catch (error) {
        log(approval.id, error, 'approval notice failed');
        failed = error;
      }
    }
    // Retried by pg-boss: people already told keep their claim and are skipped.
    if (failed) throw failed;
  }

  async function tell(
    memberId: string,
    via: NoticeVia,
    kind: 'notify' | 'remind',
    ctx: {
      approval: ApprovalRow;
      facts: { workerName: string };
      plan: {
        channel: { id: string } | null;
        zaloChannel: { id: string } | null;
        conversation: { id: string } | null;
        emails: Record<string, string>;
      };
      telegramUser: string | undefined;
      zaloUser: string | undefined;
      url: string;
    },
  ): Promise<void> {
    const { approval } = ctx;
    const noticeId = await inCompany(approval.companyId, (tx) =>
      claimNotice(tx, {
        approvalId: approval.id,
        memberId,
        via,
        kind,
        workerChannelId:
          via === 'telegram'
            ? (ctx.plan.channel?.id ?? null)
            : via === 'zalo'
              ? (ctx.plan.zaloChannel?.id ?? null)
              : null,
        externalChatId:
          via === 'telegram'
            ? (ctx.telegramUser ?? null)
            : via === 'zalo'
              ? (ctx.zaloUser ?? null)
              : null,
      }),
    );
    // Already told (a retried job): never twice (design D8).
    if (!noticeId) return;
    // Set once a message may have left (the outward call returned): from then on the claim is
    // kept whatever fails, so a retried job never tells the person twice (#164).
    let left = false;
    try {
      await send(memberId, via, kind, ctx, noticeId, () => {
        left = true;
      });
    } catch (error) {
      // Surely not told (the call itself failed: Telegram's own at-most-once rules already
      // turn a possible delivery into "not delivered" without retrying it, and a mailer error
      // means the mail server refused it): release the claim so the retried job tries again.
      if (!left) await inCompany(approval.companyId, (tx) => releaseNotice(tx, noticeId));
      throw error;
    }
  }

  async function send(
    memberId: string,
    via: NoticeVia,
    kind: 'notify' | 'remind',
    ctx: Parameters<typeof tell>[3],
    noticeId: string,
    onLeft: () => void,
  ): Promise<void> {
    const { approval } = ctx;
    if (via === 'web_card' && ctx.plan.conversation) {
      if (kind === 'remind') {
        await deps.channel.send(
          {
            kind: 'web',
            companyId: approval.companyId,
            workerId: approval.workerId,
            chatExternalId: ctx.plan.conversation.id,
          },
          { text: APPROVAL_TEXTS.remindedCard, role: 'notice', taskId: approval.taskId },
        );
        onLeft();
        return;
      }
      const sent = await deps.channel.sendApproval?.(
        { companyId: approval.companyId, chatExternalId: ctx.plan.conversation.id },
        {
          approvalId: approval.id,
          text: summaryOf(approval),
          buttons: 'decide',
          taskId: approval.taskId,
        },
      );
      onLeft();
      if (sent?.delivered) {
        await inCompany(approval.companyId, (tx) =>
          updateNotice(tx, noticeId, { externalMessageId: sent.externalId }),
        );
      }
      return;
    }
    if (via === 'telegram' && telegram?.sendApproval && ctx.plan.channel && ctx.telegramUser) {
      const text =
        kind === 'remind'
          ? `${TELEGRAM_APPROVAL_TEXTS.reminder(approval.code)}\n\n${telegramRequestText(approval, ctx.facts.workerName)}`
          : telegramRequestText(approval, ctx.facts.workerName);
      const sent = await telegram.sendApproval(
        {
          companyId: approval.companyId,
          chatExternalId: ctx.telegramUser,
          workerChannelId: ctx.plan.channel.id,
        },
        { approvalId: approval.id, text, buttons: 'decide', webUrl: ctx.url },
      );
      if (sent.delivered) {
        onLeft();
        await inCompany(approval.companyId, (tx) =>
          updateNotice(tx, noticeId, { externalMessageId: sent.externalId }),
        );
        return;
      }
      // 403 (never wrote to the bot, blocked it) or any failure: email instead (design D8).
    }
    if (via === 'zalo' && zalo?.sendApproval && ctx.plan.zaloChannel && ctx.zaloUser) {
      const sent = await zalo.sendApproval(
        {
          companyId: approval.companyId,
          chatExternalId: ctx.zaloUser,
          workerChannelId: ctx.plan.zaloChannel.id,
        },
        {
          approvalId: approval.id,
          text: zaloRequestText(approval, ctx.facts.workerName, ctx.url, kind === 'remind'),
          buttons: 'none',
        },
      );
      if (sent.delivered) {
        onLeft();
        await inCompany(approval.companyId, (tx) =>
          updateNotice(tx, noticeId, { externalMessageId: sent.externalId }),
        );
        return;
      }
      // 410 / 422 / quota / any failure: email instead, and the reminder follows (D8).
    }
    // Not sent on the chat app — refused, or (a reminder) the bot or the link is gone since:
    // the notice says what was really used (PR #95 review).
    if (via === 'telegram' || via === 'zalo') {
      await inCompany(approval.companyId, (tx) => updateNotice(tx, noticeId, { via: 'email' }));
    }
    const to = ctx.plan.emails[memberId];
    if (!to) return;
    const action = approvalAction(approval);
    await deps.mailer.send({
      to,
      ...approvalRequestTemplate({
        workerName: ctx.facts.workerName,
        actionLabel: action?.label ?? approval.actionKey,
        code: approval.code,
        url: ctx.url,
        reminder: kind === 'remind',
      }),
    });
    onLeft();
  }

  // ── execute (design D7) ───────────────────────────────────────────────────
  type ConnectorTarget = {
    readonly connector: AnyConnector;
    readonly grant: Extract<ResolvedGrant, { ok: true }>;
    readonly worker: { readonly id: string; readonly name: string };
  };

  /**
   * D9: null for a plain action; the checked grant for a connector action; `denied` when the
   * worker no longer holds it — then the Approval and the Task fail here, `grant.denied` is
   * written, and no `grant.notify` is sent (the manager just changed the grant or decided).
   */
  async function connectorTarget(
    tx: CompanyTx,
    row: ApprovalRow,
  ): Promise<ConnectorTarget | 'denied' | null> {
    const action = approvalAction(row);
    const spec = action?.connector;
    const connector = spec ? connectorByKey(spec.key) : null;
    if (!action || !spec || !connector) return null;
    const payload = effectivePayload(row) ?? {};
    const grant = await resolveGrant(tx, {
      workerId: row.workerId,
      resourceId: String(payload[spec.resourceParam] ?? ''),
      connectorKey: spec.key,
      level: spec.level,
    });
    if (grant.ok) {
      const facts = await workerApprovalFacts(tx, row.workerId);
      return { connector, grant, worker: { id: row.workerId, name: facts?.workerName ?? '' } };
    }
    await moveApproval(tx, row.id, ['executing'], 'failed', {
      stamp: 'executedAt',
      resultText: noticeText('permission_denied', ''),
    });
    await recordAudit(tx, {
      actorMemberId: null,
      action: 'grant.denied',
      targetType: 'task',
      targetId: row.taskId,
      fields: [`tool:${action.toolName}`, `need:${spec.level}`, `have:${grant.have ?? 'none'}`],
    });
    if (await finishWaitingTask(tx, row.taskId, 'failed', 'permission_denied')) {
      await settleSchedule(tx, row.companyId, row.taskId, 'failed');
    }
    return 'denied';
  }

  /** The checked context of a connector action; null when its credentials no longer open. */
  function connectorContext(target: ConnectorTarget, signal: AbortSignal): ToolContext | null {
    const runtime = deps.connectors;
    const { grant } = target;
    if (grant.connection.status === 'needs_check') return null;
    const creds = openCredentials(target.connector, runtime.open, grant.connection);
    if (!creds) return null;
    return {
      worker: target.worker,
      resource: grant.resource,
      level: grant.level,
      files: [],
      client: runtime.connect(target.connector, creds),
      signal,
    };
  }

  async function execute(companyId: string, approvalId: string): Promise<void> {
    const claimed = await inCompany(companyId, async (tx) => {
      // Only the runner that moves approved → executing runs the action.
      const row = await moveApproval(tx, approvalId, ['approved'], 'executing', {
        stamp: 'executingAt',
      });
      if (!row) return null;
      const facts = await workerApprovalFacts(tx, row.workerId);
      const status = facts?.workerStatus;
      if (status !== 'probation' && status !== 'active') {
        await moveApproval(tx, approvalId, ['executing'], 'cancelled', { stamp: 'decidedAt' });
        await finishWaitingTask(
          tx,
          row.taskId,
          'cancelled',
          status === 'offboarded' ? STOP_FOR_WORKER.offboarded : STOP_FOR_WORKER.suspended,
        );
        return 'cancelled' as const;
      }
      // A connector action: the grant is checked again now, not when it was asked (D9).
      const target = await connectorTarget(tx, row);
      if (target === 'denied') return 'denied' as const;
      return { row, target };
    });
    if (!claimed) return;
    if (claimed !== 'cancelled' && claimed !== 'denied') {
      const { row: approved, target } = claimed;
      const action = approvalAction(approved);
      const parsed = action?.params.safeParse(effectivePayload(approved));
      let ok = false;
      let authFailed = false;
      let resultText: string | null = null;
      const signal = AbortSignal.timeout(ACTION_TIMEOUT_MS);
      const context = target ? connectorContext(target, signal) : null;
      if (action && parsed?.success && (!target || context)) {
        try {
          const result = await runAction(action, parsed.data, { signal, context });
          ok = result.ok;
          resultText = result.ok ? result.text : result.error;
          authFailed = !result.ok && result.code === 'auth_failed';
        } catch (error) {
          log(approvalId, error, 'approved action failed');
        }
      }
      await inCompany(companyId, async (tx) => {
        await moveApproval(tx, approvalId, ['executing'], ok ? 'done' : 'failed', {
          stamp: 'executedAt',
          resultText,
        });
        // Google refused the key while it ran: the company sees "Cần kiểm tra" (spec D3).
        if (authFailed && target) {
          await setConnectionStatus(tx, target.grant.connection.id, 'needs_check');
        }
        const status = ok ? 'succeeded' : 'failed';
        if (await finishWaitingTask(tx, approved.taskId, status, ok ? null : 'error')) {
          await settleSchedule(tx, companyId, approved.taskId, status);
        }
        await deps.queue.send({ kind: 'sync', companyId, approvalId }, { tx });
      });
      return;
    }
    await deps.queue.send({ kind: 'sync', companyId, approvalId });
  }

  // ── sync (design D6, D9, D10) ─────────────────────────────────────────────
  async function sync(companyId: string, approvalId: string): Promise<void> {
    const state = await inCompany(companyId, async (tx) => {
      const approval = await approvalById(tx, approvalId);
      if (!approval) return null;
      const task = await taskById(tx, approval.taskId);
      const conversation = task?.conversationId
        ? await conversationById(tx, task.conversationId)
        : null;
      const outcome = (await claimOutcomeNotice(tx, approvalId))
        ? await outcomeText(tx, approval, Boolean(conversation?.chatGroupId))
        : null;
      return {
        approval,
        outcome,
        notices: await noticesOf(tx, approvalId),
        cards: await approvalCards(tx, approvalId),
        task,
      };
    });
    if (!state) return;
    const { approval } = state;
    // Every web card is redrawn from the Approval's state (buttons only while pending).
    for (const card of state.cards) {
      await deps.channel.updateApproval?.(
        { companyId, chatExternalId: card.conversationId },
        card.id,
        { approvalId, text: '', buttons: 'none' },
      );
    }
    const decided = telegramDecidedText(approval);
    if (decided && telegram?.updateApproval) {
      for (const notice of state.notices) {
        if (notice.via !== 'telegram' || !notice.externalMessageId || !notice.externalChatId)
          continue;
        await telegram.updateApproval(
          {
            companyId,
            chatExternalId: notice.externalChatId,
            workerChannelId: notice.workerChannelId ?? undefined,
          },
          notice.externalMessageId,
          { approvalId, text: decided, buttons: 'none' },
        );
      }
    }
    if (state.outcome && state.task) {
      try {
        const where = await route(state.task);
        await where.adapter.send(where.target, {
          text: state.outcome.text,
          role: state.outcome.role,
          taskId: approval.taskId,
        });
      } catch (error) {
        // Not sent: the retried job sends it (the claim is released).
        await inCompany(companyId, (tx) => releaseOutcomeNotice(tx, approvalId));
        throw error;
      }
    }
  }

  /** The fixed sentence the assigner gets for a final Approval (spec approvals). */
  async function outcomeText(
    tx: CompanyTx,
    approval: ApprovalRow,
    /** A group sees no content: no done text, no reason (spec approval-inbox). */
    group: boolean,
  ): Promise<{ text: string; role: 'worker' | 'notice' } | null> {
    const requirements = await requirementsOf(tx, [approval.id]);
    const deciderIds = requirements
      .map((row) => row.decidedByMemberId)
      .filter((id): id is string => id !== null);
    const names = await memberNames(tx, deciderIds);
    const last = requirements
      .filter((row) => row.decidedAt !== null)
      .sort((a, b) => (b.decidedAt?.getTime() ?? 0) - (a.decidedAt?.getTime() ?? 0))[0];
    const decider = names[last?.decidedByMemberId ?? ''] ?? '';
    const facts = await workerApprovalFacts(tx, approval.workerId);
    const workerName = facts?.workerName ?? '';
    switch (approval.status) {
      case 'done': {
        const action = approvalAction(approval);
        const parsed = action?.params.safeParse(effectivePayload(approval));
        const done = action && parsed?.success && !group ? action.doneText(parsed.data) : '';
        return { text: APPROVAL_TEXTS.approved(decider, done).trim(), role: 'worker' };
      }
      case 'failed':
        // Over the worker's grant at execution (D9): the same sentence as in the loop.
        if ((await taskById(tx, approval.taskId))?.stopReason === 'permission_denied') {
          return { text: noticeText('permission_denied', workerName), role: 'notice' };
        }
        return { text: APPROVAL_TEXTS.executeFailed(decider), role: 'notice' };
      case 'rejected':
        return {
          text: APPROVAL_TEXTS.rejected(decider, group ? null : approval.rejectReason),
          role: 'notice',
        };
      case 'expired':
        return { text: APPROVAL_TEXTS.expired, role: 'notice' };
      case 'cancelled': {
        const task = await taskById(tx, approval.taskId);
        return {
          text:
            task?.stopReason === 'worker_offboarded'
              ? APPROVAL_TEXTS.cancelledOffboarded(workerName)
              : APPROVAL_TEXTS.cancelledSuspended(workerName),
          role: 'notice',
        };
      }
      default:
        return null;
    }
  }

  // ── sweep, inside task.reap (design D9) ───────────────────────────────────
  async function sweep(): Promise<void> {
    const due = await approvalsDue(deps.database, deps.stuckAfterSeconds ?? 300);
    for (const item of due) {
      try {
        if (item.kind === 'remind') await remind(item.companyId, item.approvalId);
        else if (item.kind === 'expire') await expire(item.companyId, item.approvalId);
        else await stuck(item.companyId, item.approvalId);
      } catch (error) {
        log(item.approvalId, error, 'approval sweep failed');
      }
    }
  }

  async function remind(companyId: string, approvalId: string): Promise<void> {
    const first = await inCompany(companyId, async (tx) => {
      if (!(await markReminded(tx, approvalId))) return false;
      await recordAudit(tx, {
        actorMemberId: null,
        action: 'approval.reminded',
        targetType: 'approval',
        targetId: approvalId,
      });
      return true;
    });
    // Only the sweep that set reminded_at sends: one reminder, however often it runs.
    if (first) await notify(companyId, approvalId, 'remind');
  }

  async function expire(companyId: string, approvalId: string): Promise<void> {
    const expired = await inCompany(companyId, async (tx) => {
      const row = await expireApproval(tx, approvalId);
      if (!row) return false;
      await finishWaitingTask(tx, row.taskId, 'cancelled', 'approval_expired');
      await recordAudit(tx, {
        actorMemberId: null,
        action: 'approval.expired',
        targetType: 'approval',
        targetId: approvalId,
      });
      await deps.queue.send({ kind: 'sync', companyId, approvalId }, { tx });
      return true;
    });
    if (!expired) return;
    deps.logger.info({ companyId, approvalId }, 'approval expired');
    // Approvers told by email hear it too; Telegram requests are edited by `sync` (D9).
    const told = await inCompany(companyId, async (tx) => {
      const approval = await approvalById(tx, approvalId);
      const facts = approval ? await workerApprovalFacts(tx, approval.workerId) : null;
      if (!approval || !facts) return null;
      const undecided = new Set<string>();
      for (const requirement of await requirementsOf(tx, [approvalId])) {
        if (requirement.decision !== null) continue;
        for (const id of await groupMemberIds(tx, requirementApprover(requirement), facts)) {
          undecided.add(id);
        }
      }
      const byEmail = (await noticesOf(tx, approvalId))
        .filter((notice) => notice.via === 'email' && notice.kind === 'notify' && notice.memberId)
        .map((notice) => notice.memberId ?? '')
        .filter((id) => undecided.has(id));
      return { approval, workerName: facts.workerName, emails: await memberEmails(tx, byEmail) };
    });
    if (!told) return;
    for (const to of Object.values(told.emails)) {
      await deps.mailer
        .send({
          to,
          ...approvalExpiredTemplate({
            workerName: told.workerName,
            actionLabel: approvalAction(told.approval)?.label ?? told.approval.actionKey,
            code: told.approval.code,
            url: approvalUrl(deps.webOrigin, approvalId),
          }),
        })
        .catch((error: unknown) => log(approvalId, error, 'expired email failed'));
    }
  }

  async function stuck(companyId: string, approvalId: string): Promise<void> {
    await inCompany(companyId, async (tx) => {
      // The runner died while executing: failed, never run again (D7, like #164).
      const row = await moveApproval(tx, approvalId, ['executing'], 'failed', {
        stamp: 'executedAt',
      });
      if (!row) return;
      if (await finishWaitingTask(tx, row.taskId, 'failed', 'runner_lost')) {
        await settleSchedule(tx, companyId, row.taskId, 'failed');
      }
      await deps.queue.send({ kind: 'sync', companyId, approvalId }, { tx });
    });
  }

  return {
    handle: async (job) => {
      if (job.kind === 'notify') await notify(job.companyId, job.approvalId, 'notify');
      else if (job.kind === 'execute') await execute(job.companyId, job.approvalId);
      else await sync(job.companyId, job.approvalId);
    },
    sweep,
  };
}
