import { actionByKey } from '@dw/connectors';
import {
  type ActionDefinition,
  evaluate,
  isEligible,
  type RequiredGroup,
  sameApprover,
} from '@dw/core';
import { and, eq, inArray, sql } from 'drizzle-orm';
import {
  type ApprovalRow,
  type ApprovalVia,
  approvalActor,
  conditionContext,
  finishWaitingTask,
  insertRequirements,
  listApprovalRules,
  lockApproval,
  type RequirementRow,
  requirementApprover,
  requirementsOf,
  type WorkerApprovalFacts,
  workerApprovalFacts,
} from './approvals.ts';
import type { ApprovalQueue } from './queue.ts';
import { approvalRequirements, approvals } from './schema/approvals.ts';
import { databaseNow } from './tasks.ts';
import { type CompanyTx, recordAudit } from './tenancy.ts';

/**
 * The one decision function (change add-approval-inbox D6): web, Telegram and the web chat
 * card all call it. The Approval row is locked first, so the first click wins whatever the
 * clients' clocks; eligibility is read from the data as it is now (D4).
 */

export interface DecideInput {
  readonly approvalId: string;
  readonly memberId: string;
  readonly decision: 'approve' | 'reject';
  readonly via: ApprovalVia;
  /** Web only (0.2 #179): new values of fields the action marks editable. */
  readonly edited?: Readonly<Record<string, unknown>> | null;
  /** Reject only, at most 500 characters (0.2 #180). */
  readonly reason?: string | null;
}

export type DecideOutcome =
  | { readonly kind: 'not_found' }
  /** Not pending any more, or past its 72 hours: "Việc này đã được xử lý". */
  | { readonly kind: 'already_decided' }
  /** Not in an undecided group: 403 / "Bạn không có quyền duyệt việc này." + AuditEvent. */
  | { readonly kind: 'forbidden' }
  /** A group already approved the current version (0.2 #193). */
  | { readonly kind: 'edit_locked' }
  | { readonly kind: 'edit_invalid'; readonly fields: readonly string[] }
  /** The edited version needs a group the editor is not in (spec "Bản sửa vượt ngưỡng"). */
  | { readonly kind: 'edit_needs_other' }
  | {
      readonly kind: 'recorded';
      readonly status: 'pending' | 'approved' | 'rejected';
      readonly approval: ApprovalRow;
    };

export interface DecideDeps {
  readonly queue: ApprovalQueue;
}

const MAX_REASON = 500;

export async function decideApproval(
  tx: CompanyTx,
  input: DecideInput,
  deps: DecideDeps,
): Promise<DecideOutcome> {
  const approval = await lockApproval(tx, input.approvalId);
  if (!approval) return { kind: 'not_found' };
  const now = await databaseNow(tx);
  if (approval.status !== 'pending' || approval.expiresAt.getTime() <= now.getTime()) {
    return { kind: 'already_decided' };
  }
  const actor = await approvalActor(tx, input.memberId);
  const facts = await workerApprovalFacts(tx, approval.workerId);
  if (!actor || !facts) return { kind: 'not_found' };
  const requirements = await requirementsOf(tx, [approval.id]);
  const mine = requirements.filter(
    (row) => row.decision === null && isEligible(actor, requirementApprover(row), facts),
  );
  if (mine.length === 0) {
    await recordAudit(tx, {
      actorMemberId: input.memberId,
      action: 'access.denied',
      targetType: 'approval',
      targetId: approval.id,
      fields: [`via:${input.via}`],
    });
    return { kind: 'forbidden' };
  }

  if (input.decision === 'reject') return reject(tx, approval, mine, input, deps);

  let current = requirements;
  let approved = approval;
  if (input.edited && Object.keys(input.edited).length > 0) {
    const edit = await applyEdit(tx, approval, requirements, facts, actor, input);
    if (edit.kind !== 'ok') return edit;
    current = edit.requirements;
    approved = edit.approval;
  }
  const decidable = current.filter(
    (row) => row.decision === null && isEligible(actor, requirementApprover(row), facts),
  );
  await markDecided(tx, decidable, 'approved', input);
  const left = current.filter(
    (row) => row.decision === null && !decidable.some((done) => done.id === row.id),
  );
  if (left.length > 0) {
    await audit(tx, input, approval.id, 'approval.approved');
    await deps.queue.send(
      { kind: 'sync', companyId: approval.companyId, approvalId: approval.id },
      { tx },
    );
    return { kind: 'recorded', status: 'pending', approval: approved };
  }
  const [done] = await tx
    .update(approvals)
    .set({
      status: 'approved',
      decidedAt: sql`now()`,
      approvedPayload: sql`coalesce(${approvals.approvedPayload}, ${approvals.proposedPayload})`,
    })
    .where(and(eq(approvals.id, approval.id), eq(approvals.status, 'pending')))
    .returning();
  if (!done) return { kind: 'already_decided' };
  await audit(tx, input, approval.id, 'approval.approved');
  // In the same transaction: committed together with the decision, never without it.
  await deps.queue.send(
    { kind: 'execute', companyId: done.companyId, approvalId: done.id },
    { tx },
  );
  await deps.queue.send({ kind: 'sync', companyId: done.companyId, approvalId: done.id }, { tx });
  return { kind: 'recorded', status: 'approved', approval: done };
}

async function reject(
  tx: CompanyTx,
  approval: ApprovalRow,
  mine: readonly RequirementRow[],
  input: DecideInput,
  deps: DecideDeps,
): Promise<DecideOutcome> {
  const reason = input.reason?.trim().slice(0, MAX_REASON) || null;
  await markDecided(tx, mine, 'rejected', input);
  const [done] = await tx
    .update(approvals)
    .set({ status: 'rejected', decidedAt: sql`now()`, rejectReason: reason })
    .where(and(eq(approvals.id, approval.id), eq(approvals.status, 'pending')))
    .returning();
  if (!done) return { kind: 'already_decided' };
  await finishWaitingTask(tx, approval.taskId, 'cancelled', 'approval_rejected');
  // The reason never goes into the log (FR-08-04).
  await audit(tx, input, approval.id, 'approval.rejected');
  await deps.queue.send({ kind: 'sync', companyId: done.companyId, approvalId: done.id }, { tx });
  return { kind: 'recorded', status: 'rejected', approval: done };
}

type EditResult =
  | { readonly kind: 'ok'; readonly approval: ApprovalRow; readonly requirements: RequirementRow[] }
  | Extract<DecideOutcome, { kind: 'edit_locked' | 'edit_invalid' | 'edit_needs_other' }>;

/**
 * Edit before approving (0.2 #179, #193): only while no group has approved; only editable
 * fields, through the action's schema; the rules are evaluated again on the edited version
 * and the requirement rows replaced — groups may be added (the editor must be in each new
 * one) or dropped. Nothing is written unless every check passes.
 */
async function applyEdit(
  tx: CompanyTx,
  approval: ApprovalRow,
  requirements: readonly RequirementRow[],
  facts: WorkerApprovalFacts,
  actor: NonNullable<Awaited<ReturnType<typeof approvalActor>>>,
  input: DecideInput,
): Promise<EditResult> {
  if (requirements.some((row) => row.decision === 'approved')) return { kind: 'edit_locked' };
  const action = actionByKey(approval.actionKey);
  if (!action || !approval.proposedPayload) return { kind: 'edit_invalid', fields: [] };
  const edited = input.edited ?? {};
  const outside = Object.keys(edited).filter((key) => !action.editable.includes(key));
  if (outside.length > 0) return { kind: 'edit_invalid', fields: outside };
  const parsed = action.params.safeParse({
    ...(approval.proposedPayload as Record<string, unknown>),
    ...edited,
  });
  if (!parsed.success) {
    return {
      kind: 'edit_invalid',
      fields: [...new Set(parsed.error.issues.map((issue) => String(issue.path[0] ?? '')))],
    };
  }
  const groups = await evaluateAgain(tx, action, parsed.data, approval, requirements, facts);
  const added = groups.filter(
    (group) => !requirements.some((row) => sameApprover(requirementApprover(row), group.approver)),
  );
  if (added.some((group) => !isEligible(actor, group.approver, facts))) {
    return { kind: 'edit_needs_other' };
  }
  await tx.delete(approvalRequirements).where(
    and(
      eq(approvalRequirements.approvalId, approval.id),
      inArray(
        approvalRequirements.id,
        requirements.map((row) => row.id),
      ),
    ),
  );
  // An edit that needs no group any more still needs this approver's click (#178).
  const kept: RequiredGroup[] =
    groups.length > 0
      ? groups
      : requirements
          .filter((row) => isEligible(actor, requirementApprover(row), facts))
          .slice(0, 1)
          .map((row) => ({ approver: requirementApprover(row), reasons: [] }));
  await insertRequirements(tx, approval.id, kept);
  const [updated] = await tx
    .update(approvals)
    .set({ approvedPayload: parsed.data, editedByMemberId: input.memberId })
    .where(eq(approvals.id, approval.id))
    .returning();
  if (!updated) throw new Error('approval vanished while locked');
  await audit(tx, input, approval.id, 'approval.edited');
  return { kind: 'ok', approval: updated, requirements: await requirementsOf(tx, [approval.id]) };
}

/**
 * Rules again on the edited version. A worker that was on probation when the Approval was
 * made keeps the probation rule (spec: promotion does not change the groups of a pending one).
 */
async function evaluateAgain(
  tx: CompanyTx,
  action: ActionDefinition,
  params: Record<string, unknown>,
  approval: ApprovalRow,
  requirements: readonly RequirementRow[],
  facts: WorkerApprovalFacts,
): Promise<RequiredGroup[]> {
  const probation = requirements.some((row) =>
    (row.reasons as ReadonlyArray<{ kind?: string }>).some((reason) => reason.kind === 'probation'),
  );
  const rules = await listApprovalRules(tx, approval.workerId);
  return evaluate(
    action,
    params,
    { status: probation ? 'probation' : facts.workerStatus },
    rules,
    await conditionContext(tx),
  );
}

async function markDecided(
  tx: CompanyTx,
  rows: readonly RequirementRow[],
  decision: 'approved' | 'rejected',
  input: DecideInput,
): Promise<void> {
  if (rows.length === 0) return;
  await tx
    .update(approvalRequirements)
    .set({
      decision,
      decidedByMemberId: input.memberId,
      decidedAt: sql`now()`,
      via: input.via,
    })
    .where(
      and(
        inArray(
          approvalRequirements.id,
          rows.map((row) => row.id),
        ),
        sql`${approvalRequirements.decision} IS NULL`,
      ),
    );
}

function audit(tx: CompanyTx, input: DecideInput, approvalId: string, action: string) {
  return recordAudit(tx, {
    actorMemberId: input.memberId,
    action,
    targetType: 'approval',
    targetId: approvalId,
    fields: [`via:${input.via}`],
  });
}
