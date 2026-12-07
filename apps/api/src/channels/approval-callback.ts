import {
  type ApprovalCard,
  type ParsedUpdate,
  parseApprovalCallback,
  type ReportButtonRow,
  reportKeyboard,
} from '@dw/channels';
import { actionByKey, summarizePayload } from '@dw/connectors';
import { APPROVAL_TEXTS, approvalRequestMessage, TELEGRAM_APPROVAL_TEXTS } from '@dw/core';
import {
  type ApprovalRow,
  approvalById,
  type CompanyTx,
  decideApproval,
  memberByTelegramUser,
  memberCanDecide,
  recordAudit,
  reportWithApproval,
  workerApprovalFacts,
} from '@dw/db';
import type { ApprovalQueue } from '@dw/db/queue';

/**
 * A press on an approval button in a private Telegram chat (change add-approval-inbox D11,
 * 0.2 #192). Decided inside the webhook's transaction; the Bot API calls (answer, edit) are
 * returned as an effect and made after commit. The person is found by their linked Telegram
 * account **in the bot's company**: an Approval of another company is simply not found, and
 * one of another worker's bot is refused like an unknown one — unless the press is on a
 * morning report that this bot sent to this chat with that Approval on it (change
 * add-payroll-and-morning-report D8). A report keeps its text: only its keyboard is edited.
 */

export type CallbackUpdate = Extract<ParsedUpdate, { kind: 'callback' }>;

export interface CallbackEffect {
  readonly callbackId: string;
  readonly answer: string;
  /** Edit the message that carried the button. */
  readonly edit: {
    readonly chatId: string;
    readonly messageId: string;
    readonly card: ApprovalCard;
  } | null;
  /** Replace only the buttons of a morning report (D8). */
  readonly keyboard?: {
    readonly chatId: string;
    readonly messageId: string;
    readonly keyboard: ReturnType<typeof reportKeyboard>;
  };
}

/** The bot that received the press. */
export interface PressedBot {
  readonly workerId: string;
  readonly workerChannelId: string;
}

export async function approvalCallback(
  tx: CompanyTx,
  update: CallbackUpdate,
  bot: PressedBot,
  queue: ApprovalQueue,
): Promise<{ readonly handled: string; readonly effect: CallbackEffect }> {
  const reply = (handled: string, answer: string, edit: CallbackEffect['edit'] = null) => ({
    handled,
    effect: { callbackId: update.callbackId, answer, edit },
  });
  const pressed = parseApprovalCallback(update.data);
  if (!pressed) return reply('callback_unknown', '');
  // Buttons only ever go privately; a press elsewhere (a forwarded message) decides nothing.
  if (update.chat?.type !== 'direct' || !update.messageId) {
    return reply('callback_refused', APPROVAL_TEXTS.noRight);
  }
  const here = { chatId: update.chat.id, messageId: update.messageId };
  const memberId = await memberByTelegramUser(tx, update.from.id);
  const found = await approvalById(tx, pressed.approvalId);
  const report = await reportWithApproval(tx, {
    workerChannelId: bot.workerChannelId,
    ...here,
    approvalId: pressed.approvalId,
  });
  // Buttons are only ever sent by the bot of the Approval's worker, or on a morning report.
  const approval = found && (report || found.workerId === bot.workerId) ? found : null;
  if (pressed.choice === 'n' && !report) return reply('callback_unknown', '');
  if (!memberId || !approval) {
    await recordAudit(tx, {
      actorMemberId: memberId,
      action: 'access.denied',
      targetType: 'approval',
      targetId: pressed.approvalId,
      fields: ['via:telegram'],
    });
    return reply('callback_denied', APPROVAL_TEXTS.noRight);
  }
  if (report) {
    const done = await reportPress(tx, { approval, memberId, choice: pressed.choice, queue });
    const keyboard = done.edit
      ? reportKeyboard(await reportRows(tx, report.approvalIds, done.confirm ? approval.id : null))
      : null;
    return {
      handled: done.handled,
      effect: {
        callbackId: update.callbackId,
        answer: done.answer,
        edit: null,
        ...(keyboard ? { keyboard: { ...here, keyboard } } : {}),
      },
    };
  }

  if (pressed.choice === 'a' || pressed.choice === 'x') {
    // Not a decision: `a` shows the confirm step, `x` goes back (nothing is stored).
    if (approval.status !== 'pending') {
      return reply('callback_decided', APPROVAL_TEXTS.alreadyDecided, {
        ...here,
        card: decidedCard(approval),
      });
    }
    if (!(await memberCanDecide(tx, approval, memberId))) {
      await recordAudit(tx, {
        actorMemberId: memberId,
        action: 'access.denied',
        targetType: 'approval',
        targetId: approval.id,
        fields: ['via:telegram'],
      });
      return reply('callback_denied', APPROVAL_TEXTS.noRight);
    }
    const card: ApprovalCard =
      pressed.choice === 'a'
        ? { approvalId: approval.id, text: TELEGRAM_APPROVAL_TEXTS.confirm, buttons: 'confirm' }
        : { approvalId: approval.id, text: await requestText(tx, approval), buttons: 'decide' };
    return reply(pressed.choice === 'a' ? 'callback_confirm' : 'callback_back', '', {
      ...here,
      card,
    });
  }

  const outcome = await decideApproval(
    tx,
    {
      approvalId: approval.id,
      memberId,
      decision: pressed.choice === 'c' ? 'approve' : 'reject',
      via: 'telegram',
    },
    { queue },
  );
  if (outcome.kind === 'recorded') {
    return reply(`callback_${outcome.status}`, '', {
      ...here,
      card: decidedCard(outcome.approval),
    });
  }
  if (outcome.kind === 'already_decided') {
    const now = await approvalById(tx, approval.id);
    return reply(
      'callback_decided',
      APPROVAL_TEXTS.alreadyDecided,
      now && now.status !== 'pending' ? { ...here, card: decidedCard(now) } : null,
    );
  }
  return reply('callback_denied', APPROVAL_TEXTS.noRight);
}

/** What a press on a morning report did; its keyboard is rebuilt from the Approvals after. */
async function reportPress(
  tx: CompanyTx,
  input: {
    readonly approval: ApprovalRow;
    readonly memberId: string;
    readonly choice: 'a' | 'c' | 'x' | 'r' | 'n';
    readonly queue: ApprovalQueue;
  },
): Promise<{ handled: string; answer: string; edit: boolean; confirm: boolean }> {
  const { approval, memberId, choice } = input;
  if (choice === 'n') return { handled: 'callback_noop', answer: '', edit: false, confirm: false };
  if (approval.status !== 'pending') {
    return {
      handled: 'callback_decided',
      answer: APPROVAL_TEXTS.alreadyDecided,
      edit: true,
      confirm: false,
    };
  }
  if (!(await memberCanDecide(tx, approval, memberId))) {
    await recordAudit(tx, {
      actorMemberId: memberId,
      action: 'access.denied',
      targetType: 'approval',
      targetId: approval.id,
      fields: ['via:telegram'],
    });
    return {
      handled: 'callback_denied',
      answer: APPROVAL_TEXTS.noRight,
      edit: false,
      confirm: false,
    };
  }
  if (choice === 'a' || choice === 'x') {
    const confirm = choice === 'a';
    return {
      handled: confirm ? 'callback_confirm' : 'callback_back',
      answer: '',
      edit: true,
      confirm,
    };
  }
  const outcome = await decideApproval(
    tx,
    {
      approvalId: approval.id,
      memberId,
      decision: choice === 'c' ? 'approve' : 'reject',
      via: 'telegram',
    },
    { queue: input.queue },
  );
  if (outcome.kind === 'recorded') {
    // Another group still has to approve: the row keeps its buttons, so say the press counted.
    const answer =
      outcome.status === 'pending' ? TELEGRAM_APPROVAL_TEXTS.decided.partial(approval.code) : '';
    return { handled: `callback_${outcome.status}`, answer, edit: true, confirm: false };
  }
  if (outcome.kind === 'already_decided') {
    return {
      handled: 'callback_decided',
      answer: APPROVAL_TEXTS.alreadyDecided,
      edit: true,
      confirm: false,
    };
  }
  return {
    handled: 'callback_denied',
    answer: APPROVAL_TEXTS.noRight,
    edit: false,
    confirm: false,
  };
}

/** The report's rows as they stand now; `confirming` shows the Gửi / Thôi step (D8). */
async function reportRows(
  tx: CompanyTx,
  approvalIds: readonly string[],
  confirming: string | null,
): Promise<ReportButtonRow[]> {
  const rows: ReportButtonRow[] = [];
  for (const id of approvalIds) {
    const row = await approvalById(tx, id);
    if (!row) continue;
    rows.push({ approvalId: row.id, code: row.code, state: reportState(row, confirming) });
  }
  return rows;
}

function reportState(row: ApprovalRow, confirming: string | null): ReportButtonRow['state'] {
  switch (row.status) {
    case 'pending':
      return row.id === confirming ? 'confirm' : 'decide';
    case 'rejected':
      return 'rejected';
    case 'expired':
    case 'cancelled':
      return 'closed';
    default:
      return 'approved';
  }
}

function decidedCard(approval: ApprovalRow): ApprovalCard {
  const decided = TELEGRAM_APPROVAL_TEXTS.decided;
  const text =
    approval.status === 'pending'
      ? decided.partial(approval.code)
      : approval.status === 'rejected'
        ? decided.rejected(approval.code)
        : approval.status === 'expired'
          ? decided.expired(approval.code)
          : approval.status === 'cancelled'
            ? decided.cancelled(approval.code)
            : approval.status === 'done'
              ? decided.done(approval.code)
              : approval.status === 'failed'
                ? decided.failed(approval.code)
                : decided.approved(approval.code);
  return { approvalId: approval.id, text, buttons: 'none' };
}

/** The request as first sent, rebuilt from the Approval (nothing of it is stored, #192). */
async function requestText(tx: CompanyTx, approval: ApprovalRow): Promise<string> {
  const facts = await workerApprovalFacts(tx, approval.workerId);
  return approvalRequestMessage({
    code: approval.code,
    workerName: facts?.workerName ?? '',
    actionLabel: actionByKey(approval.actionKey)?.label ?? approval.actionKey,
    summary: summarizePayload(
      approval.actionKey,
      approval.approvedPayload ?? approval.proposedPayload,
    ),
    expiresAt: approval.expiresAt,
  });
}
