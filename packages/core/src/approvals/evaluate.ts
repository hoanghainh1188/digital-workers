import type { WorkerStatus } from '../workers/lifecycle.ts';
import type { ActionDefinition } from './actions.ts';
import { type Condition, type ConditionContext, conditionMatches } from './conditions.ts';
import { type ApprovalRule, type Approver, rulesInEffect, sameApprover } from './rules.ts';

/**
 * Does an action need approval, and from which groups? (change add-approval-inbox D3). A
 * pure function of the action, its parameters, the worker and its rules: the model has no
 * say (0.2 #174). An empty result = run now.
 */

/** Why a group must approve, kept with the Approval ("Vì sao cần duyệt"). */
export type ApprovalReason =
  | { readonly kind: 'probation' }
  | {
      readonly kind: 'rule';
      readonly ruleId: string | null;
      readonly condition: Condition;
      readonly mandatory: boolean;
    };

export interface RequiredGroup {
  readonly approver: Approver;
  readonly reasons: readonly ApprovalReason[];
}

export function evaluate(
  action: ActionDefinition,
  params: Record<string, unknown>,
  worker: { readonly status: WorkerStatus },
  stored: readonly ApprovalRule[],
  ctx: ConditionContext,
): RequiredGroup[] {
  // Draft / probation: every action needs the manager, whatever the rules say (0.2 #183).
  if (worker.status === 'draft' || worker.status === 'probation') {
    return [{ approver: { kind: 'manager' }, reasons: [{ kind: 'probation' }] }];
  }
  const facts = action.facts(params);
  const groups: Array<{ approver: Approver; reasons: ApprovalReason[] }> = [];
  for (const rule of rulesInEffect([action], stored)) {
    if (!conditionMatches(rule.condition, facts, ctx)) continue;
    const reason: ApprovalReason = {
      kind: 'rule',
      ruleId: rule.id,
      condition: rule.condition,
      mandatory: rule.mandatory,
    };
    const existing = groups.find((group) => sameApprover(group.approver, rule.approver));
    if (existing) existing.reasons.push(reason);
    else groups.push({ approver: rule.approver, reasons: [reason] });
  }
  return groups;
}
