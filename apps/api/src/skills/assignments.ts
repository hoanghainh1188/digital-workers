import {
  ASSIGNMENT_ERROR_HTTP,
  ASSIGNMENT_ERRORS,
  actorMay,
  canAssignSkills,
  decideAssignment,
  REVIEW_API_TEXTS,
  type RiskLevel,
  type WorkerSkillStatus,
} from '@dw/core';
import {
  type CompanyTx,
  recordAudit,
  skills,
  skillVersions,
  workerSkills,
  workerSkillTarget,
} from '@dw/db';
import { and, asc, eq, sql } from '@dw/db/drizzle';
import { denied, notFound, type Outcome, ok, rejected } from '../org/outcome.ts';
import { scanAssignmentReview, scanContext } from '../reviews/scope.ts';
import {
  decideDirect,
  isDecider,
  openReview,
  pendingGate,
  pendingReview,
  type ReviewGate,
  rejectLocked,
  supersede,
} from '../reviews/service.ts';
import { type FreshActor, peopleById } from '../workers/people.ts';
import { loadWorker, type WorkerRow } from '../workers/store.ts';
import { loadSkill, type VersionRow, versionById } from './store.ts';

/** Giving skills to workers (spec worker-skills, design D8). Rules: `decideAssignment`. */

const assignmentError = (code: keyof typeof ASSIGNMENT_ERROR_HTTP): Outcome<never> => {
  const status = ASSIGNMENT_ERROR_HTTP[code];
  return status === 403 ? denied(code) : rejected(status, code);
};

async function assignmentRow(tx: CompanyTx, workerId: string, skillId: string, lock = false) {
  const query = tx
    .select()
    .from(workerSkills)
    .where(and(eq(workerSkills.workerId, workerId), eq(workerSkills.skillId, skillId)));
  const [row] = lock ? await query.for('update') : await query;
  return row ?? null;
}

async function audit(
  tx: CompanyTx,
  actor: FreshActor,
  action: string,
  workerId: string,
  skillId: string,
) {
  await recordAudit(tx, {
    actorMemberId: actor.memberId,
    action,
    ...workerSkillTarget(workerId, skillId),
    fields: action === 'worker_skill.removed' ? null : ['status'],
  });
}

/** The worker (locked) when it exists in this company. */
async function workerFor(tx: CompanyTx, workerId: string): Promise<WorkerRow | null> {
  return loadWorker(tx, workerId, 'update');
}

export type AssignmentView = {
  readonly skillId: string;
  readonly name: string;
  readonly title: string;
  readonly status: WorkerSkillStatus;
  readonly currentNumber: number | null;
  readonly pendingNumber: number | null;
  readonly risk: RiskLevel | null;
  readonly hasScripts: boolean;
  readonly assignedBy: { id: string; name: string } | null;
  readonly decidedBy: { id: string; name: string } | null;
  readonly requestedAt: string;
};

/** GET /api/workers/:id/skills — who may view the worker sees its skills (#047). */
export async function workerSkillList(
  tx: CompanyTx,
  actor: FreshActor,
  workerId: string,
): Promise<Outcome<{ skills: AssignmentView[]; canAssign: boolean; canApprove: boolean }>> {
  const worker = await loadWorker(tx, workerId);
  if (!worker) return notFound;
  if (!actorMay(actor, 'worker.view', worker.departmentId)) return denied('FORBIDDEN');
  const rows = await tx
    .select({
      skillId: skills.id,
      name: skills.name,
      title: skills.title,
      status: workerSkills.status,
      currentVersionId: skills.currentVersionId,
      assignedByMemberId: workerSkills.assignedByMemberId,
      decidedByMemberId: workerSkills.decidedByMemberId,
      requestedAt: workerSkills.requestedAt,
    })
    .from(workerSkills)
    .innerJoin(skills, eq(skills.id, workerSkills.skillId))
    .where(eq(workerSkills.workerId, workerId))
    .orderBy(asc(skills.title));
  const pending = await tx
    .select({ skillId: skillVersions.skillId, number: skillVersions.number })
    .from(skillVersions)
    .where(eq(skillVersions.status, 'pending'));
  const pendingBySkill = new Map(pending.map((row) => [row.skillId, row.number]));
  const people = await peopleById(
    tx,
    rows.flatMap((row) => [row.assignedByMemberId, row.decidedByMemberId]),
  );
  const views: AssignmentView[] = [];
  for (const row of rows) {
    const current = row.currentVersionId ? await versionById(tx, row.currentVersionId) : null;
    views.push({
      skillId: row.skillId,
      name: row.name,
      title: row.title,
      status: row.status,
      currentNumber: current?.number ?? null,
      pendingNumber: pendingBySkill.get(row.skillId) ?? null,
      risk: current?.risk ?? null,
      hasScripts: current?.hasScripts ?? false,
      assignedBy: people.get(row.assignedByMemberId) ?? null,
      decidedBy: row.decidedByMemberId ? (people.get(row.decidedByMemberId) ?? null) : null,
      requestedAt: row.requestedAt.toISOString(),
    });
  }
  return ok({
    skills: views,
    canAssign: canAssignSkills(actor, worker) && worker.status !== 'offboarded',
    canApprove: actor.role === 'owner' || actor.role === 'admin',
  });
}

const ACTIVE_LIKE: ReadonlySet<string> = new Set(['active', 'suspended']);

/** A `skill_assignment` review of the version in use (D5). */
async function openAssignmentReview(
  tx: CompanyTx,
  actor: FreshActor,
  workerId: string,
  skillId: string,
  version: VersionRow,
) {
  const scan = await scanAssignmentReview(tx, version, await scanContext(tx));
  return openReview(tx, actor, { kind: 'skill_assignment', workerId, skillId, scan });
}

/**
 * POST /api/workers/:id/skills — the one route both screens use (design D8). For an active /
 * suspended worker every assignment is a review (FR-09-01): Owner / Admin get a quick approval
 * when it is not high, anyone else (or a high one) gets 202 and a pending request (D7).
 */
export async function assignSkill(
  tx: CompanyTx,
  actor: FreshActor,
  workerId: string,
  skillId: string,
): Promise<Outcome<{ status: WorkerSkillStatus } | ReviewGate>> {
  const worker = await workerFor(tx, workerId);
  if (!worker) return notFound;
  const skill = await loadSkill(tx, skillId, 'update');
  if (!skill) return notFound;
  const current = skill.currentVersionId ? await versionById(tx, skill.currentVersionId) : null;
  const decision = decideAssignment(actor, worker, {
    archived: skill.archivedAt !== null,
    approved: current !== null,
    hasScripts: current?.hasScripts ?? false,
    alreadyAssigned: (await assignmentRow(tx, workerId, skillId)) !== null,
  });
  if (typeof decision === 'object') return assignmentError(decision.error);
  const reviewed = ACTIVE_LIKE.has(worker.status) && current !== null;
  const status = decision === 'grant' && !reviewed ? 'active' : 'pending';
  await tx.insert(workerSkills).values({
    companyId: sql`app.current_company_id()`,
    workerId,
    skillId,
    status,
    assignedByMemberId: actor.memberId,
    ...(status === 'active' ? { decidedByMemberId: actor.memberId, decidedAt: sql`now()` } : {}),
  });
  await audit(
    tx,
    actor,
    status === 'active' ? 'worker_skill.assigned' : 'worker_skill.requested',
    workerId,
    skillId,
  );
  if (!reviewed) return ok({ status });
  const review = await openAssignmentReview(tx, actor, workerId, skillId, current);
  // A script skill is never approved quickly, not even when Owner gives it (D12): 202.
  if (!isDecider(actor) || current.hasScripts) return ok(pendingGate(review));
  const outcome = await decideDirect(tx, actor, review);
  if (!outcome.ok) return outcome;
  return outcome.value === 'approved' ? ok({ status: 'active' }) : ok(pendingGate(review));
}

/** DELETE /api/workers/:id/skills/:skillId — also cancels a pending request. */
export async function removeSkill(
  tx: CompanyTx,
  actor: FreshActor,
  workerId: string,
  skillId: string,
): Promise<Outcome<{ removed: true }>> {
  const worker = await workerFor(tx, workerId);
  if (!worker) return notFound;
  if (!canAssignSkills(actor, worker)) return denied(ASSIGNMENT_ERRORS.forbidden);
  const row = await assignmentRow(tx, workerId, skillId, true);
  if (!row) return notFound;
  await tx.delete(workerSkills).where(eq(workerSkills.id, row.id));
  await supersede(tx, actor.memberId, [{ kind: 'skill_assignment', workerId, skillId }]);
  await audit(tx, actor, 'worker_skill.removed', workerId, skillId);
  return ok({ removed: true });
}

/**
 * The approval of a `skill_assignment` review (D6): the request is still pending and the
 * rules still allow it (worker not offboarded, skill not archived).
 */
export async function activateAssignment(
  tx: CompanyTx,
  actor: FreshActor,
  workerId: string,
  skillId: string,
): Promise<Outcome<null>> {
  const worker = await workerFor(tx, workerId);
  if (!worker) return notFound;
  const row = await assignmentRow(tx, workerId, skillId, true);
  if (!row) return notFound;
  if (row.status !== 'pending') return rejected(409, 'NOT_PENDING');
  const skill = await loadSkill(tx, skillId, 'update');
  if (!skill) return notFound;
  const current = skill.currentVersionId ? await versionById(tx, skill.currentVersionId) : null;
  // The rules may have changed since the request (worker activated, skill archived …).
  const recheck = decideAssignment(actor, worker, {
    archived: skill.archivedAt !== null,
    approved: current !== null,
    hasScripts: current?.hasScripts ?? false,
    alreadyAssigned: false,
  });
  if (typeof recheck === 'object') return assignmentError(recheck.error);
  await tx
    .update(workerSkills)
    .set({ status: 'active', decidedByMemberId: actor.memberId, decidedAt: sql`now()` })
    .where(eq(workerSkills.id, row.id));
  await audit(tx, actor, 'worker_skill.approved', workerId, skillId);
  return ok(null);
}

/** The rejection of a `skill_assignment` review: the pending request goes. */
export async function dropAssignmentRequest(
  tx: CompanyTx,
  actor: FreshActor,
  workerId: string,
  skillId: string,
): Promise<Outcome<null>> {
  const row = await assignmentRow(tx, workerId, skillId, true);
  if (row?.status !== 'pending') return ok(null);
  await tx.delete(workerSkills).where(eq(workerSkills.id, row.id));
  await audit(tx, actor, 'worker_skill.rejected', workerId, skillId);
  return ok(null);
}

/**
 * POST /api/workers/:id/skills/:skillId/approve|reject — Owner / Admin only. For an active /
 * suspended worker the decision is on the request's review (D7); a request of a probation
 * worker (script skills) is decided directly as before.
 */
export async function decideRequest(
  tx: CompanyTx,
  actor: FreshActor,
  workerId: string,
  skillId: string,
  decision: 'approve' | 'reject',
): Promise<Outcome<{ status: WorkerSkillStatus | 'rejected' } | ReviewGate>> {
  const worker = await workerFor(tx, workerId);
  if (!worker) return notFound;
  const row = await assignmentRow(tx, workerId, skillId, true);
  if (!row) return notFound;
  if (!isDecider(actor)) return denied(ASSIGNMENT_ERRORS.forbidden);
  if (row.status !== 'pending') return rejected(409, 'NOT_PENDING');
  const skill = await loadSkill(tx, skillId, 'update');
  if (!skill) return notFound;
  const current = skill.currentVersionId ? await versionById(tx, skill.currentVersionId) : null;
  const review =
    ACTIVE_LIKE.has(worker.status) && current
      ? ((await pendingReview(tx, { kind: 'skill_assignment', workerId, skillId })) ??
        (await openAssignmentReview(tx, actor, workerId, skillId, current)))
      : null;
  if (decision === 'reject') {
    if (review) {
      const outcome = await rejectLocked(tx, actor, review, REVIEW_API_TEXTS.assignmentRejected);
      return outcome.ok ? ok({ status: 'rejected' }) : outcome;
    }
    const dropped = await dropAssignmentRequest(tx, actor, workerId, skillId);
    return dropped.ok ? ok({ status: 'rejected' }) : dropped;
  }
  if (!review) {
    const activated = await activateAssignment(tx, actor, workerId, skillId);
    return activated.ok ? ok({ status: 'active' }) : activated;
  }
  const outcome = await decideDirect(tx, actor, review);
  if (!outcome.ok) return outcome;
  return outcome.value === 'approved' ? ok({ status: 'active' }) : ok(outcome.value);
}
