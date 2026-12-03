import { z } from 'zod';
import type { ActionDefinition } from './actions.ts';
import { type Condition, conditionSchema } from './conditions.ts';

/**
 * Approval rules (change add-approval-inbox D2): one action + one condition + one approver
 * group, read as one sentence (0.2 #174). The mandatory rule of a high-risk action is virtual
 * ("luôn luôn → người quản lý") until someone edits it (0.2 #184).
 */

export const APPROVER_KINDS = ['manager', 'department_head', 'owner_admin', 'member'] as const;
export type ApproverKind = (typeof APPROVER_KINDS)[number];

export const approverSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('manager') }),
  z.strictObject({ kind: z.literal('department_head') }),
  z.strictObject({ kind: z.literal('owner_admin') }),
  z.strictObject({ kind: z.literal('member'), memberId: z.uuid() }),
]);
export type Approver = z.infer<typeof approverSchema>;

export const MAX_RULES_PER_WORKER = 20;

export const ruleInputSchema = z.strictObject({
  actionKey: z.string().min(1).max(64),
  condition: conditionSchema,
  approver: approverSchema,
});
export type RuleInput = z.infer<typeof ruleInputSchema>;

/** A rule in effect. `id` is null for the virtual mandatory rule (never stored yet). */
export interface ApprovalRule {
  readonly id: string | null;
  readonly actionKey: string;
  readonly condition: Condition;
  readonly approver: Approver;
  readonly mandatory: boolean;
}

/** Id the API uses for a mandatory rule that is still virtual: "mandatory:demo.send". */
export const virtualRuleId = (actionKey: string): string => `mandatory:${actionKey}`;

export function virtualMandatoryRule(action: ActionDefinition): ApprovalRule {
  return {
    id: null,
    actionKey: action.key,
    condition: { kind: 'always' },
    approver: { kind: 'manager' },
    mandatory: true,
  };
}

/**
 * Rules of a worker in effect for `actions`: stored rules of those actions, plus the virtual
 * mandatory rule of each high-risk action without a stored one. Mandatory rules first.
 */
export function rulesInEffect(
  actions: readonly ActionDefinition[],
  stored: readonly ApprovalRule[],
): ApprovalRule[] {
  const keys = new Set(actions.map((action) => action.key));
  const kept = stored.filter((rule) => keys.has(rule.actionKey));
  const virtual = actions
    .filter(
      (action) =>
        action.risk === 'high' &&
        !kept.some((rule) => rule.mandatory && rule.actionKey === action.key),
    )
    .map(virtualMandatoryRule);
  return [...virtual, ...kept].sort((a, b) => Number(b.mandatory) - Number(a.mandatory));
}

export const RULE_ERRORS = {
  unknownAction: 'UNKNOWN_ACTION',
  conditionNotAllowed: 'CONDITION_NOT_ALLOWED',
  mandatoryConditionNotAllowed: 'MANDATORY_CONDITION_NOT_ALLOWED',
  mandatoryNotDeletable: 'MANDATORY_RULE_NOT_DELETABLE',
  mandatoryActionChange: 'MANDATORY_ACTION_FIXED',
  tooManyRules: 'TOO_MANY_RULES',
} as const;
export type RuleError = (typeof RULE_ERRORS)[keyof typeof RULE_ERRORS];

/**
 * Checks a rule against the catalog: the action exists and the worker has it, and the
 * condition belongs to the action — narrower list for the mandatory rule (0.2 #184).
 */
export function checkRule(
  input: RuleInput,
  workerActions: readonly ActionDefinition[],
  options: { readonly mandatory: boolean },
): RuleError | null {
  const action = workerActions.find((candidate) => candidate.key === input.actionKey);
  if (!action) return RULE_ERRORS.unknownAction;
  const allowed = options.mandatory ? action.mandatoryConditions : action.conditions;
  if (!allowed.includes(input.condition.kind)) {
    return options.mandatory
      ? RULE_ERRORS.mandatoryConditionNotAllowed
      : RULE_ERRORS.conditionNotAllowed;
  }
  return null;
}

/** May a new (non-mandatory) rule be added when the worker already stores `count` rules? */
export function canAddRule(count: number): boolean {
  return count < MAX_RULES_PER_WORKER;
}

/** Same approver group? Two rules for "người quản lý" make one group (D3). */
export function sameApprover(a: Approver, b: Approver): boolean {
  if (a.kind !== b.kind) return false;
  return a.kind !== 'member' || (b.kind === 'member' && a.memberId === b.memberId);
}
