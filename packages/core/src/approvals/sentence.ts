import type { ActionDefinition } from './actions.ts';
import type { Condition } from './conditions.ts';
import { formatVnd } from './money.ts';
import { RULE_TEXT } from './notices.vi.ts';
import type { Approver } from './rules.ts';

/** Names shown for approver groups; missing names fall back to the role alone. */
export interface ApproverNames {
  readonly manager?: string | null;
  readonly departmentHead?: string | null;
  /** Member id → name. */
  readonly members?: Readonly<Record<string, string>>;
}

export function conditionText(condition: Condition): string {
  switch (condition.kind) {
    case 'always':
      return RULE_TEXT.always;
    case 'external_recipient':
      return RULE_TEXT.externalRecipient;
    case 'table':
      return RULE_TEXT.table(condition.table);
    case 'amount_gt':
      return RULE_TEXT.amountGt(formatVnd(condition.gtVnd));
  }
}

/** "người quản lý (Nguyễn Thị Lan)", "Owner hoặc Admin", or a member's name. */
export function approverText(approver: Approver, names: ApproverNames = {}): string {
  switch (approver.kind) {
    case 'manager':
      return names.manager ? RULE_TEXT.named(RULE_TEXT.manager, names.manager) : RULE_TEXT.manager;
    case 'department_head':
      return names.departmentHead
        ? RULE_TEXT.named(RULE_TEXT.departmentHead, names.departmentHead)
        : RULE_TEXT.departmentHead;
    case 'owner_admin':
      return RULE_TEXT.ownerAdmin;
    case 'member':
      return names.members?.[approver.memberId] ?? RULE_TEXT.ownerAdmin;
  }
}

/** "Khi An gửi tin thử ra ngoài cho người ngoài công ty thì cần người quản lý duyệt." (#174) */
export function ruleSentence(
  workerName: string,
  action: Pick<ActionDefinition, 'label'>,
  condition: Condition,
  approver: Approver,
  names: ApproverNames = {},
): string {
  return [
    RULE_TEXT.when,
    workerName,
    action.label,
    conditionText(condition),
    RULE_TEXT.needs,
    approverText(approver, names),
    RULE_TEXT.approve,
  ].join(' ');
}

/** Approver groups as one phrase: "Nguyễn Thị Lan và Owner hoặc Admin". */
export function approversPhrase(parts: readonly string[]): string {
  return parts.join(RULE_TEXT.and);
}
