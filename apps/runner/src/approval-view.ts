import { actionByKey, summarizePayload } from '@dw/connectors';
import {
  type ActionDefinition,
  type Approver,
  approvalRequestMessage,
  approversPhrase,
  approverText,
  type GroupFacts,
  RULE_TEXT,
  resolveGroup,
  TELEGRAM_APPROVAL_TEXTS,
} from '@dw/core';
import { type ApprovalRow, type CompanyTx, memberNames } from '@dw/db';

/**
 * Texts built from an Approval (change add-approval-inbox D8): who must approve, the Telegram
 * request. All sentences come from @dw/core i18n; the summary comes from the action itself.
 */

/** "Nguyễn Thị Lan và Owner hoặc Admin": the groups as they resolve now, by name. */
export async function approversNamed(
  tx: CompanyTx,
  approvers: readonly Approver[],
  facts: GroupFacts,
): Promise<string> {
  const resolved = approvers.map((approver) => resolveGroup(approver, facts));
  const ids = resolved.flatMap((group) =>
    group.kind === 'manager'
      ? [facts.managerMemberId ?? '']
      : group.kind === 'department_head'
        ? [facts.departmentHeadId ?? '']
        : group.kind === 'member'
          ? [group.memberId]
          : [],
  );
  const names = await memberNames(
    tx,
    ids.filter((id) => id !== ''),
  );
  const parts = resolved.map((group) => {
    if (group.kind === 'manager') return names[facts.managerMemberId ?? ''] ?? RULE_TEXT.manager;
    if (group.kind === 'department_head') {
      return names[facts.departmentHeadId ?? ''] ?? RULE_TEXT.departmentHead;
    }
    return approverText(group, { members: names });
  });
  return approversPhrase([...new Set(parts)]);
}

export function approvalAction(approval: ApprovalRow): ActionDefinition | null {
  return actionByKey(approval.actionKey);
}

/** The payload that is (or will be) executed: the edited version when there is one. */
export function effectivePayload(approval: ApprovalRow): Record<string, unknown> | null {
  return (approval.approvedPayload ?? approval.proposedPayload ?? null) as Record<
    string,
    unknown
  > | null;
}

export function summaryOf(approval: ApprovalRow): string {
  return summarizePayload(approval.actionKey, effectivePayload(approval));
}

/** The private Telegram request: code, worker, what, deadline (≤ 600-character summary). */
export function telegramRequestText(approval: ApprovalRow, workerName: string): string {
  return approvalRequestMessage({
    code: approval.code,
    workerName,
    actionLabel: approvalAction(approval)?.label ?? approval.actionKey,
    summary: summaryOf(approval),
    expiresAt: approval.expiresAt,
  });
}

/** What a Telegram request becomes once decided (buttons removed). */
export function telegramDecidedText(approval: ApprovalRow): string | null {
  const decided = TELEGRAM_APPROVAL_TEXTS.decided;
  switch (approval.status) {
    case 'pending':
      return null;
    case 'approved':
    case 'executing':
      return decided.approved(approval.code);
    case 'done':
      return decided.done(approval.code);
    case 'failed':
      return decided.failed(approval.code);
    case 'rejected':
      return decided.rejected(approval.code);
    case 'expired':
      return decided.expired(approval.code);
    case 'cancelled':
      return decided.cancelled(approval.code);
  }
}

export function approvalUrl(webOrigin: string, approvalId: string): string {
  return `${webOrigin.replace(/\/$/, '')}/approvals/${approvalId}`;
}
