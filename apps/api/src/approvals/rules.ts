import { catalogActions } from '@dw/connectors';
import {
  type ActionDefinition,
  type ApprovalRule,
  type Approver,
  actorMay,
  canAddRule,
  checkRule,
  RULE_ERRORS,
  type RuleInput,
  ruleInputSchema,
  ruleSentence,
  rulesInEffect,
  virtualRuleId,
} from '@dw/core';
import {
  approvalRuleById,
  type CompanyTx,
  countApprovalRules,
  deleteApprovalRule,
  insertApprovalRule,
  listApprovalRules,
  mandatoryRuleFor,
  memberNames,
  members,
  recordAudit,
  updateApprovalRule,
  workerApprovalFacts,
} from '@dw/db';
import { and, eq } from '@dw/db/drizzle';
import { z } from 'zod';
import { denied, notFound, type Outcome, ok, rejected } from '../org/outcome.ts';
import { workerActor } from '../workers/people.ts';
import { viewableWorker } from '../workers/views.ts';

/**
 * Approval rules of a worker (change add-approval-inbox D2, spec approval-rules). Who may see
 * them = who may see the worker; who may change them = `approvalRule.manage` (0.2 #185). The
 * AuditEvent names the fields only: never a threshold or a table name.
 */

export const rulePatchSchema = ruleInputSchema.pick({ condition: true, approver: true });
export type RulePatch = z.infer<typeof rulePatchSchema>;

export interface RuleView {
  readonly id: string;
  readonly actionKey: string;
  readonly condition: RuleInput['condition'];
  readonly approver: Approver;
  readonly mandatory: boolean;
  /** A mandatory rule nobody saved yet ("luôn luôn → người quản lý"). */
  readonly virtual: boolean;
  readonly sentence: string;
}

export interface ActionView {
  readonly key: string;
  readonly label: string;
  readonly risk: 'high' | 'normal';
  readonly conditions: readonly string[];
  readonly mandatoryConditions: readonly string[];
}

export function actionView(action: ActionDefinition): ActionView {
  return {
    key: action.key,
    label: action.label,
    risk: action.risk,
    conditions: action.conditions,
    mandatoryConditions: action.mandatoryConditions,
  };
}

type Member = { readonly memberId: string };

async function ruleContext(tx: CompanyTx, member: Member, workerId: string, write: boolean) {
  const actor = await workerActor(tx, member);
  if (!actor) return denied('FORBIDDEN');
  const viewable = await viewableWorker(tx, actor, workerId);
  if (!viewable.ok) return viewable;
  if (write && !actorMay(actor, 'approvalRule.manage', viewable.value.departmentId)) {
    return denied('FORBIDDEN');
  }
  return ok({ actor, worker: viewable.value });
}

export async function listRules(
  tx: CompanyTx,
  member: Member,
  workerId: string,
  demo: boolean,
): Promise<
  Outcome<{ rules: RuleView[]; actions: ActionView[]; canManage: boolean; workerStatus: string }>
> {
  const context = await ruleContext(tx, member, workerId, false);
  if (!context.ok) return context;
  const actions = catalogActions({ demo });
  const rules = rulesInEffect(actions, await listApprovalRules(tx, workerId));
  return ok({
    rules: await views(tx, workerId, context.value.worker.name, actions, rules),
    actions: actions.map(actionView),
    canManage: actorMay(
      context.value.actor,
      'approvalRule.manage',
      context.value.worker.departmentId,
    ),
    workerStatus: context.value.worker.status,
  });
}

async function views(
  tx: CompanyTx,
  workerId: string,
  workerName: string,
  actions: readonly ActionDefinition[],
  rules: readonly ApprovalRule[],
): Promise<RuleView[]> {
  const facts = await workerApprovalFacts(tx, workerId);
  const ids = [
    facts?.managerMemberId,
    facts?.departmentHeadId,
    ...rules.map((rule) => (rule.approver.kind === 'member' ? rule.approver.memberId : null)),
  ].filter((id): id is string => typeof id === 'string');
  const names = await memberNames(tx, ids);
  return rules.map((rule) => {
    const action = actions.find((candidate) => candidate.key === rule.actionKey);
    return {
      id: rule.id ?? virtualRuleId(rule.actionKey),
      actionKey: rule.actionKey,
      condition: rule.condition,
      approver: rule.approver,
      mandatory: rule.mandatory,
      virtual: rule.id === null,
      sentence: ruleSentence(
        workerName,
        action ?? { label: rule.actionKey },
        rule.condition,
        rule.approver,
        {
          manager: names[facts?.managerMemberId ?? ''] ?? null,
          departmentHead: names[facts?.departmentHeadId ?? ''] ?? null,
          members: names,
        },
      ),
    };
  });
}

/** A chosen approver must be an active member of the company (spec "thành viên đã khoá"). */
async function approverError(tx: CompanyTx, approver: Approver): Promise<Outcome<never> | null> {
  if (approver.kind !== 'member') return null;
  const [row] = await tx
    .select({ id: members.id })
    .from(members)
    .where(and(eq(members.id, approver.memberId), eq(members.status, 'active')));
  return row ? null : rejected(400, 'APPROVER_NOT_ACTIVE');
}

function ruleError(error: string): Outcome<never> {
  if (error === RULE_ERRORS.tooManyRules) return rejected(409, error);
  return rejected(400, error);
}

function audit(tx: CompanyTx, member: Member, action: string, ruleId: string) {
  return recordAudit(tx, {
    actorMemberId: member.memberId,
    action,
    targetType: 'approval_rule',
    targetId: ruleId,
    // Field names only (spec approval-rules "Ai sửa quy tắc duyệt").
    fields: ['action_key', 'condition', 'approver'],
  });
}

export async function createRule(
  tx: CompanyTx,
  member: Member,
  workerId: string,
  input: RuleInput,
  demo: boolean,
): Promise<Outcome<{ id: string }>> {
  const context = await ruleContext(tx, member, workerId, true);
  if (!context.ok) return context;
  const error = checkRule(input, catalogActions({ demo }), { mandatory: false });
  if (error) return ruleError(error);
  const approver = await approverError(tx, input.approver);
  if (approver) return approver;
  if (!canAddRule(await countApprovalRules(tx, workerId)))
    return ruleError(RULE_ERRORS.tooManyRules);
  const rule = await insertApprovalRule(tx, {
    workerId,
    input,
    mandatory: false,
    createdByMemberId: member.memberId,
  });
  await audit(tx, member, 'approval_rule.created', rule.id);
  return ok({ id: rule.id });
}

const VIRTUAL = /^mandatory:([a-z0-9._-]{1,64})$/;

export async function patchRule(
  tx: CompanyTx,
  member: Member,
  workerId: string,
  ruleId: string,
  patch: RulePatch,
  demo: boolean,
): Promise<Outcome<{ id: string }>> {
  const context = await ruleContext(tx, member, workerId, true);
  if (!context.ok) return context;
  const actions = catalogActions({ demo });
  const virtualKey = VIRTUAL.exec(ruleId)?.[1];
  const stored = virtualKey
    ? await mandatoryRuleFor(tx, workerId, virtualKey)
    : z.uuid().safeParse(ruleId).success
      ? await approvalRuleById(tx, workerId, ruleId)
      : null;
  if (!stored && !virtualKey) return notFound;
  const actionKey = stored?.actionKey ?? virtualKey ?? '';
  const mandatory = stored?.mandatory ?? true;
  const error = checkRule({ actionKey, ...patch }, actions, { mandatory });
  if (error) return ruleError(error);
  const approver = await approverError(tx, patch.approver);
  if (approver) return approver;
  if (!stored) {
    // The first edit of a virtual mandatory rule stores it (design D2).
    const created = await insertApprovalRule(tx, {
      workerId,
      input: { actionKey, ...patch },
      mandatory: true,
      createdByMemberId: member.memberId,
    });
    await audit(tx, member, 'approval_rule.updated', created.id);
    return ok({ id: created.id });
  }
  const updated = await updateApprovalRule(tx, stored.id, patch);
  if (!updated) return notFound;
  await audit(tx, member, 'approval_rule.updated', updated.id);
  return ok({ id: updated.id });
}

export async function removeRule(
  tx: CompanyTx,
  member: Member,
  workerId: string,
  ruleId: string,
): Promise<Outcome<{ id: string }>> {
  const context = await ruleContext(tx, member, workerId, true);
  if (!context.ok) return context;
  if (VIRTUAL.test(ruleId)) return rejected(409, RULE_ERRORS.mandatoryNotDeletable);
  const stored = z.uuid().safeParse(ruleId).success
    ? await approvalRuleById(tx, workerId, ruleId)
    : null;
  if (!stored) return notFound;
  if (stored.mandatory) return rejected(409, RULE_ERRORS.mandatoryNotDeletable);
  await deleteApprovalRule(tx, stored.id);
  await audit(tx, member, 'approval_rule.deleted', stored.id);
  return ok({ id: stored.id });
}

export async function listActions(
  tx: CompanyTx,
  member: Member,
  workerId: string,
  demo: boolean,
): Promise<Outcome<{ actions: ActionView[] }>> {
  const context = await ruleContext(tx, member, workerId, false);
  if (!context.ok) return context;
  return ok({ actions: catalogActions({ demo }).map(actionView) });
}
