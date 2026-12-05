import {
  activationBudget,
  addDays,
  decideTransition,
  newProbation,
  type ProbationExtension,
  type TransitionRequest,
  WORKER_ERROR_HTTP,
  WORKER_ERRORS,
  type WorkerEvent,
  type WorkerStatus,
  type WorkerTransitionError,
} from '@dw/core';
import {
  type CompanyTx,
  cancelWorkerApprovals,
  onWorkerActivated,
  onWorkerOffboarded,
  type ReviewTarget,
  recordAudit,
  workers,
} from '@dw/db';
import { eq } from '@dw/db/drizzle';
import type { ApprovalQueue, ChannelQueue } from '@dw/db/queue';
import { denied, notFound, type Outcome, ok, rejected } from '../org/outcome.ts';
import { scanContext, scanPromotionReview } from '../reviews/scope.ts';
import {
  decideDirect,
  openReview,
  type ReviewGate,
  rejectLocked,
  supersede,
} from '../reviews/service.ts';
import { type FreshActor, workerActor } from './people.ts';
import {
  lifecycleState,
  loadWorker,
  type PendingProposal,
  pendingProposal,
  recordWorkerEvent,
  type WorkerRow,
} from './store.ts';

function failure(error: WorkerTransitionError): Outcome<never> {
  if (error === WORKER_ERRORS.forbidden) return denied('FORBIDDEN');
  return rejected(WORKER_ERROR_HTTP[error] as 400 | 409, error);
}

type Locked = { actor: FreshActor; worker: WorkerRow; pending: PendingProposal | null };

/**
 * Actor (members row FOR SHARE), then worker and pending proposal FOR UPDATE, then the
 * state machine (design D3). A second concurrent request waits on the row lock and then
 * sees the new status, so `expectedStatus` turns it into 409 STATUS_CHANGED.
 */
async function decide(
  tx: CompanyTx,
  member: { readonly memberId: string },
  id: string,
  event: WorkerEvent,
  input: Parameters<typeof decideTransition>[3],
): Promise<Outcome<Locked>> {
  const actor = await workerActor(tx, member);
  if (!actor) return denied('FORBIDDEN');
  const worker = await loadWorker(tx, id, 'update');
  if (!worker) return notFound;
  const pending = await pendingProposal(tx, id, 'update');
  const decision = decideTransition(actor, lifecycleState(worker, pending), event, input);
  return decision.ok ? ok({ actor, worker, pending }) : failure(decision.error);
}

interface Queues {
  /** Chat-app jobs: the worker's bots leave their groups on offboarding (add-channel-telegram). */
  readonly channels: ChannelQueue | undefined;
  /**
   * Approval jobs: pending approvals are cancelled with the worker and the assigner is told
   * by the sync job (add-approval-inbox D10). Needed for suspend / offboard.
   */
  readonly approvals: ApprovalQueue | undefined;
}

const TARGET = {
  startProbation: 'probation',
  activate: 'active',
  suspend: 'suspended',
  resume: 'active',
  offboard: 'offboarded',
} as const;

/** The status change itself, once allowed (design D3). `requestId` names the review. */
async function applyTransition(
  tx: CompanyTx,
  actor: FreshActor,
  worker: WorkerRow,
  input: TransitionRequest,
  now: Date,
  queues: Queues,
  requestId: string | null,
): Promise<WorkerStatus> {
  const id = worker.id;
  const to = TARGET[input.event];
  const set: Partial<typeof workers.$inferInsert> = {
    status: to,
    statusChangedAt: now,
    revision: worker.revision + 1,
    updatedAt: now,
  };
  const fields = ['status'];
  if (input.event === 'startProbation') {
    const period = newProbation(now);
    set.probationStartedOn = period.startedOn;
    set.probationEndsOn = period.endsOn;
  }
  if (input.event === 'activate') {
    const budget = activationBudget(worker.monthlyBudgetVnd);
    if (budget !== worker.monthlyBudgetVnd) {
      set.monthlyBudgetVnd = budget;
      fields.push('monthly_budget_vnd');
    }
  }
  if (input.event === 'offboard') set.offboardedAt = now;

  await tx.update(workers).set(set).where(eq(workers.id, id));
  await recordWorkerEvent(
    tx,
    id,
    {
      kind: 'status_changed',
      fromStatus: worker.status,
      toStatus: to,
      actorMemberId: actor.memberId,
      reason: input.reason,
      requestId,
    },
    { action: 'worker.status_changed', fields },
  );
  // D8: the subject of a pending review changed. Leaving probation ends the promotion review
  // (an approval of it is decided by the caller first); leaving for good ends every review.
  const targets: ReviewTarget[] = [];
  if (worker.status === 'probation' && to !== 'probation') {
    targets.push({ kind: 'promotion', workerId: id });
  }
  if (to === 'offboarded') {
    targets.push({ kind: 'skill_assignment', workerId: id }, { kind: 'grant_raise', workerId: id });
  }
  await supersede(tx, actor.memberId, targets);
  if (to === 'active' && input.event === 'activate')
    await onWorkerActivated(tx, id, actor.memberId);
  if (to === 'offboarded') await onWorkerOffboarded(tx, id, queues.channels, actor.memberId);
  if (to === 'suspended' || to === 'offboarded') {
    if (!queues.approvals) throw new Error('approval queue required to suspend / offboard');
    // In this transaction (0.2 #188): a click after it sees "Việc này đã được xử lý".
    const cancelled = await cancelWorkerApprovals(
      tx,
      id,
      to === 'suspended' ? 'worker_suspended' : 'worker_offboarded',
    );
    for (const approval of cancelled) {
      await recordAudit(tx, {
        actorMemberId: actor.memberId,
        action: 'approval.cancelled',
        targetType: 'approval',
        targetId: approval.id,
      });
      await queues.approvals.send(
        { kind: 'sync', companyId: approval.companyId, approvalId: approval.id },
        { tx },
      );
    }
  }
  return to;
}

/** A new promotion review of `worker`, scanned now (D5, D10). */
async function openPromotion(
  tx: CompanyTx,
  actor: FreshActor,
  worker: WorkerRow,
  note: string | null,
) {
  const scan = await scanPromotionReview(tx, worker, await scanContext(tx));
  return openReview(tx, actor, {
    kind: 'promotion',
    workerId: worker.id,
    subject: note ? { note } : {},
    scan,
  });
}

/** POST /api/workers/:id/transitions (design D3; `activate` through a review, D7). */
export async function transitionWorker(
  tx: CompanyTx,
  member: { readonly memberId: string },
  id: string,
  input: TransitionRequest,
  now: Date,
  channels: ChannelQueue | undefined,
  approvals: ApprovalQueue,
): Promise<Outcome<{ id: string; status: WorkerStatus } | ReviewGate>> {
  const decided = await decide(tx, member, id, input.event, input);
  if (!decided.ok) return decided;
  const { actor, worker, pending } = decided.value;
  if (input.event === 'activate') {
    // Owner / Admin: find or open the promotion review; quick approval applies it (D7).
    const review = pending ?? (await openPromotion(tx, actor, worker, null));
    const outcome = await decideDirect(tx, actor, review);
    if (!outcome.ok) return outcome;
    if (outcome.value !== 'approved') return ok(outcome.value);
    return ok({ id, status: 'active' });
  }
  const to = await applyTransition(tx, actor, worker, input, now, { channels, approvals }, null);
  return ok({ id, status: to });
}

/**
 * The approval of a promotion review (D6): the worker must still be on probation, then the
 * change 2 activation runs (budget, script skills paused, history names the review).
 */
export async function activateFromReview(
  tx: CompanyTx,
  actor: FreshActor,
  workerId: string,
  reviewId: string,
): Promise<Outcome<null>> {
  const worker = await loadWorker(tx, workerId, 'update');
  if (!worker) return notFound;
  if (worker.status !== 'probation') return rejected(409, 'review_superseded');
  await applyTransition(
    tx,
    actor,
    worker,
    { event: 'activate' } as TransitionRequest,
    new Date(),
    { channels: undefined, approvals: undefined },
    reviewId,
  );
  return ok(null);
}

/** History of a rejected promotion review ("Trả lại", spec worker-lifecycle). */
export async function recordProposalReturned(
  tx: CompanyTx,
  actor: FreshActor,
  workerId: string,
  reviewId: string,
  reason: string,
): Promise<Outcome<null>> {
  const worker = await loadWorker(tx, workerId);
  if (!worker) return notFound;
  await recordWorkerEvent(
    tx,
    workerId,
    {
      kind: 'proposal_returned',
      fromStatus: worker.status,
      toStatus: worker.status,
      actorMemberId: actor.memberId,
      reason,
      requestId: reviewId,
    },
    { action: 'worker.promotion_returned' },
  );
  return ok(null);
}

/** POST /api/workers/:id/promotion-request — a Manager proposes (FR-02-04, #054, D7). */
export async function proposePromotion(
  tx: CompanyTx,
  member: { readonly memberId: string },
  id: string,
  note: string | null,
): Promise<Outcome<{ id: string; requestId: string; reviewId: string }>> {
  const decided = await decide(tx, member, id, 'propose', {});
  if (!decided.ok) return decided;
  const { actor, worker } = decided.value;
  const review = await openPromotion(tx, actor, worker, note);
  await recordWorkerEvent(
    tx,
    id,
    {
      kind: 'proposed',
      fromStatus: worker.status,
      toStatus: worker.status,
      actorMemberId: actor.memberId,
      requestId: review.id,
    },
    { action: 'worker.promotion_requested' },
  );
  return ok({ id, requestId: review.id, reviewId: review.id });
}

/** POST /api/workers/:id/promotion-request/return — rejects the review, reason required. */
export async function returnPromotion(
  tx: CompanyTx,
  member: { readonly memberId: string },
  id: string,
  reason: string,
): Promise<Outcome<{ id: string }>> {
  const decided = await decide(tx, member, id, 'returnProposal', { reason });
  if (!decided.ok) return decided;
  const { actor, pending } = decided.value;
  if (!pending) return rejected(409, WORKER_ERRORS.noPendingProposal);
  const outcome = await rejectLocked(tx, actor, pending, reason);
  return outcome.ok ? ok({ id }) : outcome;
}

/** POST /api/workers/:id/probation/extend — 7 or 14 more days (0.2 #107). */
export async function extendProbation(
  tx: CompanyTx,
  member: { readonly memberId: string },
  id: string,
  days: ProbationExtension,
): Promise<Outcome<{ id: string; endsOn: string }>> {
  const decided = await decide(tx, member, id, 'extendProbation', {});
  if (!decided.ok) return decided;
  const { actor, worker } = decided.value;
  const endsOn = addDays(worker.probationEndsOn ?? newProbation(new Date()).endsOn, days);
  await tx
    .update(workers)
    .set({ probationEndsOn: endsOn, revision: worker.revision + 1, updatedAt: new Date() })
    .where(eq(workers.id, id));
  await recordWorkerEvent(
    tx,
    id,
    {
      kind: 'probation_extended',
      fromStatus: worker.status,
      toStatus: worker.status,
      actorMemberId: actor.memberId,
      days,
    },
    { action: 'worker.probation_extended', fields: ['probation_ends_on'] },
  );
  return ok({ id, endsOn });
}
