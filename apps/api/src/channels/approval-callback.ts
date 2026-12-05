import { type ApprovalCard, type ParsedUpdate, parseApprovalCallback } from '@dw/channels';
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
  workerApprovalFacts,
} from '@dw/db';
import type { ApprovalQueue } from '@dw/db/queue';

/**
 * A press on an approval button in a private Telegram chat (change add-approval-inbox D11,
 * 0.2 #192). Decided inside the webhook's transaction; the Bot API calls (answer, edit) are
 * returned as an effect and made after commit. The person is found by their linked Telegram
 * account **in the bot's company**: an Approval of another company is simply not found, and
 * one of another worker's bot is refused like an unknown one.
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
}

export async function approvalCallback(
  tx: CompanyTx,
  update: CallbackUpdate,
  /** The worker whose bot received the press. */
  botWorkerId: string,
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
  // Buttons are only ever sent by the bot of the Approval's worker.
  const approval = found?.workerId === botWorkerId ? found : null;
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
