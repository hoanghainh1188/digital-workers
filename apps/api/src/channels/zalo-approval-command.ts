import {
  parseZaloApprovalCommand,
  ZALO_CONFIRM_FAILURES_PER_HOUR,
  zaloConfirmCode,
  zaloConfirmCodeValid,
} from '@dw/channels';
import { actionByKey, summarizePayload } from '@dw/connectors';
import { APPROVAL_TEXTS, ZALO_APPROVAL_TEXTS } from '@dw/core';
import {
  type ApprovalRow,
  approvalByCode,
  type CompanyTx,
  decideApproval,
  memberCanDecide,
  recordAudit,
  recordZaloConfirmFailure,
  type WebhookChannel,
  workerApprovalFacts,
  zaloConfirmFailuresLastHour,
} from '@dw/db';
import type { ApprovalQueue } from '@dw/db/queue';
import type { Dispatched } from './webhook.ts';

/**
 * Approval commands on Zalo (change add-channel-zalo-dm D7): `2 <mã>` rejects at once,
 * `1 <mã>` answers with a 3-digit confirm code, `1 <mã> <xác nhận>` approves. Handled in the
 * webhook's transaction, before intake: no Task, never shown to a model, never stored as a
 * chat message. The reply is sent after commit, like a Telegram button's answer.
 */

export interface ZaloCommandDeps {
  readonly approvals: ApprovalQueue;
  /** `deriveZaloConfirmKey(ENCRYPTION_KEY)`. */
  readonly confirmKey: Buffer;
  readonly now?: () => number;
}

export interface ZaloCommandInput {
  readonly memberId: string;
  readonly text: string;
}

export async function zaloApprovalCommand(
  deps: ZaloCommandDeps,
  tx: CompanyTx,
  channel: WebhookChannel,
  input: ZaloCommandInput,
): Promise<Dispatched | null> {
  const command = parseZaloApprovalCommand(input.text);
  if (!command) return null;
  // A worker that does not work on Zalo (Thử việc, Tạm nghỉ …): an ordinary message, whose
  // status notice the intake gives (#146). Its Approvals never go to Zalo anyway.
  const facts = await workerApprovalFacts(tx, channel.workerId);
  if (facts?.workerStatus !== 'active') return null;
  const reply = (handled: string, text: string): Dispatched => ({
    handled,
    budget: null,
    zaloReply: text,
  });

  // Only this bot's worker's Approvals, in this company (RLS): one answer for every miss.
  const approval = await approvalByCode(tx, channel.workerId, command.code);
  if (!approval) return reply('zalo_command_not_found', ZALO_APPROVAL_TEXTS.notFound);
  if (approval.status !== 'pending') {
    return reply('zalo_command_decided', APPROVAL_TEXTS.alreadyDecided);
  }
  if (!(await memberCanDecide(tx, approval, input.memberId))) {
    await recordAudit(tx, {
      actorMemberId: input.memberId,
      action: 'access.denied',
      targetType: 'approval',
      targetId: approval.id,
      fields: ['via:zalo'],
    });
    // No confirm code for someone who may not decide (D7).
    return reply('zalo_command_denied', APPROVAL_TEXTS.noRight);
  }
  const what = whatOf(approval, facts.workerName);
  const atMs = deps.now?.() ?? Date.now();

  if (command.kind === 'ask_approve') {
    const confirm = zaloConfirmCode(deps.confirmKey, {
      approvalId: approval.id,
      memberId: input.memberId,
      atMs,
    });
    return reply('zalo_command_confirm', ZALO_APPROVAL_TEXTS.confirm(approval.code, confirm));
  }

  if (command.kind === 'approve') {
    // Counted before comparing: past the limit the code is not even compared (D7).
    const failures = await zaloConfirmFailuresLastHour(tx, channel.id, input.memberId);
    if (failures >= ZALO_CONFIRM_FAILURES_PER_HOUR) {
      return reply('zalo_command_locked', ZALO_APPROVAL_TEXTS.tooManyWrong);
    }
    const valid = zaloConfirmCodeValid(deps.confirmKey, {
      approvalId: approval.id,
      memberId: input.memberId,
      confirm: command.confirm,
      atMs,
    });
    if (!valid) {
      // Kept: the webhook answers 200, so this transaction commits.
      await recordZaloConfirmFailure(tx, channel.id, input.memberId);
      return reply('zalo_command_wrong_confirm', ZALO_APPROVAL_TEXTS.wrongConfirm(approval.code));
    }
  }

  // The same decision as the web and Telegram: rights and "first decision wins" (change 7).
  const outcome = await decideApproval(
    tx,
    {
      approvalId: approval.id,
      memberId: input.memberId,
      decision: command.kind === 'reject' ? 'reject' : 'approve',
      via: 'zalo',
    },
    { queue: deps.approvals },
  );
  if (outcome.kind === 'recorded') {
    const text =
      command.kind === 'reject'
        ? ZALO_APPROVAL_TEXTS.rejected(approval.code, what)
        : outcome.approval.status === 'pending'
          ? ZALO_APPROVAL_TEXTS.partial(approval.code, what)
          : ZALO_APPROVAL_TEXTS.approved(approval.code, what);
    return reply(`zalo_command_${outcome.status}`, text);
  }
  if (outcome.kind === 'already_decided') {
    return reply('zalo_command_decided', APPROVAL_TEXTS.alreadyDecided);
  }
  return reply('zalo_command_denied', APPROVAL_TEXTS.noRight);
}

/** "<worker> muốn <loại hành động>: <tóm tắt>" — as in the request (no full content). */
function whatOf(approval: ApprovalRow, workerName: string): string {
  return ZALO_APPROVAL_TEXTS.what(
    workerName,
    actionByKey(approval.actionKey)?.label ?? approval.actionKey,
    summarizePayload(approval.actionKey, approval.approvedPayload ?? approval.proposedPayload),
  );
}
