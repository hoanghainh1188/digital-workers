import {
  canViewReview,
  checkApproval,
  countBySeverity,
  maxRisk,
  quickApprove,
  type RiskLevel,
} from '@dw/core';
import {
  type CompanyTx,
  decideReview,
  hasViewedReview,
  insertReview,
  type NewReview,
  pendingReviewFor,
  type ReviewRow,
  type ReviewTarget,
  recordAudit,
  recordReviewView,
  rescanReview,
  reviewById,
  reviewWorkerDepartment,
  supersedeReviews,
  workerPromotionRequests,
} from '@dw/db';
import { eq, sql } from '@dw/db/drizzle';
import { notFound, type Outcome, ok, rejected } from '../org/outcome.ts';
import type { FreshActor } from '../workers/people.ts';
import { applyReview, lockSubject, rejectSubject, rescanSubject } from './apply.ts';
import type { Scan } from './scope.ts';

/**
 * The `Review` service (change add-review-and-scanner D6–D9). Callers run it inside
 * `companyOutcome`: a failed outcome rolls everything back.
 */

/** What a route that may need a review answers instead of its usual body (D7). */
export interface ReviewGate {
  readonly reviewGate: 'pending' | 'review_required';
  readonly reviewId: string;
  readonly risk: RiskLevel;
}

export const isReviewGate = (value: unknown): value is ReviewGate =>
  typeof value === 'object' && value !== null && 'reviewGate' in value;

export const pendingGate = (review: ReviewRow): ReviewGate => ({
  reviewGate: 'pending',
  reviewId: review.id,
  risk: review.risk,
});

const requiredGate = (review: ReviewRow): ReviewGate => ({
  reviewGate: 'review_required',
  reviewId: review.id,
  risk: review.risk,
});

export const isDecider = (actor: { readonly role: string }): boolean =>
  actor.role === 'owner' || actor.role === 'admin';

/** Only id, kind, levels and counts: never an excerpt (task 4.6). */
async function auditReview(
  tx: CompanyTx,
  actorMemberId: string | null,
  action: string,
  review: ReviewRow,
  extra: readonly string[] = [],
): Promise<void> {
  await recordAudit(tx, {
    actorMemberId,
    action,
    targetType: 'review',
    targetId: review.id,
    fields: [
      `kind:${review.kind}`,
      `risk:${review.finalRisk ?? review.risk}`,
      ...(review.findings ? [`findings:${review.findings.length}`] : []),
      ...extra,
    ],
  });
}

/** A new pending review with its scan (D2, D10). `floor` raises the risk (author's pick). */
export async function openReview(
  tx: CompanyTx,
  actor: FreshActor,
  input: Omit<NewReview, 'findings' | 'risk' | 'scannerVersion' | 'requestedByMemberId'> & {
    readonly scan: Scan;
    readonly floor?: RiskLevel;
  },
): Promise<ReviewRow> {
  const { scan, floor, ...rest } = input;
  const review = await insertReview(tx, {
    ...rest,
    findings: scan.findings,
    scannerVersion: scan.scannerVersion,
    risk: maxRisk(scan.risk, floor),
    requestedByMemberId: actor.memberId,
  });
  await auditReview(tx, actor.memberId, 'review.created', review);
  return review;
}

/** The subject changed (D8): pending reviews become "Đã thay", each audited. */
export async function supersede(
  tx: CompanyTx,
  actorMemberId: string | null,
  targets: readonly ReviewTarget[],
): Promise<void> {
  const rows = await supersedeReviews(tx, targets);
  for (const row of rows) {
    await auditReview(tx, actorMemberId, 'review.superseded', row);
    await closeLegacy(tx, row, 'closed', actorMemberId);
  }
}

/** D9: a review copied from `worker_promotion_requests` closes the old row when decided. */
async function closeLegacy(
  tx: CompanyTx,
  review: ReviewRow,
  status: 'approved' | 'returned' | 'closed',
  actorMemberId: string | null,
  returnReason: string | null = null,
): Promise<void> {
  if (!review.legacyPromotionRequestId) return;
  await tx
    .update(workerPromotionRequests)
    .set({ status, decidedByMemberId: actorMemberId, decidedAt: sql`now()`, returnReason })
    .where(eq(workerPromotionRequests.id, review.legacyPromotionRequestId));
}

/** Scans a review copied before change 11 (D10); only a decider calls this. */
async function scanNow(tx: CompanyTx, actor: FreshActor, review: ReviewRow): Promise<ReviewRow> {
  const scan = await rescanSubject(tx, review);
  if (!scan) return review;
  const row = await rescanReview(tx, review.id, {
    findings: scan.findings,
    risk: scan.risk,
    scannerVersion: scan.scannerVersion,
  });
  if (!row) return review;
  await auditReview(tx, actor.memberId, 'review.rescanned', row);
  return row;
}

export interface ApproveInput {
  readonly scanRevision: number;
  readonly risk?: RiskLevel | undefined;
  readonly note?: string | undefined;
  readonly acknowledged?: readonly string[] | undefined;
}

const notPending = () => rejected(409, 'not_pending');

/**
 * Checks D6 and applies the decision with the subject's own change 2 / 3 / 9 code. The
 * review row is locked after its subject (worker → skill → review, the order of the routes).
 */
async function approveChecked(
  tx: CompanyTx,
  actor: FreshActor,
  review: ReviewRow,
  input: ApproveInput,
  viewed: boolean,
): Promise<Outcome<ReviewRow>> {
  const check = checkApproval({
    risk: review.risk,
    findings: review.findings,
    scanRevision: review.scanRevision,
    sentScanRevision: input.scanRevision,
    sentRisk: input.risk,
    note: input.note,
    acknowledged: input.acknowledged,
    viewed,
  });
  if (!check.ok) {
    if (check.code === 'scan_required' || check.code === 'review_changed') {
      return rejected(409, check.code);
    }
    if (check.code !== 'full_review_required') return rejected(400, check.code);
    return rejected(400, check.code, {
      missing: check.missing,
      unacknowledged: check.unacknowledged,
    });
  }
  // Decided first, so the subject's own change (which supersedes pending reviews of it, D8)
  // leaves this one alone; a failed apply rolls both back.
  const decided = await decideReview(tx, review.id, {
    status: 'approved',
    decidedByMemberId: actor.memberId,
    decisionMode: check.mode,
    finalRisk: check.finalRisk,
    note: input.note?.trim() || null,
    acknowledged: check.acknowledged,
  });
  if (!decided) return notPending();
  const applied = await applyReview(tx, actor, decided, check.finalRisk);
  if (!applied.ok) return applied;
  await auditReview(tx, actor.memberId, 'review.approved', decided, [`mode:${check.mode}`]);
  await closeLegacy(tx, decided, 'approved', actor.memberId);
  return ok(decided);
}

async function visibleReview(
  tx: CompanyTx,
  actor: FreshActor,
  id: string,
): Promise<ReviewRow | null> {
  const review = await reviewById(tx, id);
  if (!review) return null;
  const visible = canViewReview(actor, {
    kind: review.kind,
    workerDepartmentId: await reviewWorkerDepartment(tx, review.workerId),
    requestedByMemberId: review.requestedByMemberId,
  });
  return visible ? review : null;
}

/** POST /api/reviews/:id/approve (D6). The route already checked `review.decide`. */
export async function approveReview(
  tx: CompanyTx,
  actor: FreshActor,
  id: string,
  input: ApproveInput,
): Promise<Outcome<ReviewView>> {
  const found = await reviewById(tx, id);
  if (!found) return notFound;
  await lockSubject(tx, found);
  const review = await reviewById(tx, id, { lock: true });
  if (!review) return notFound;
  if (review.status !== 'pending') return notPending();
  const viewed = await hasViewedReview(tx, id, actor.memberId);
  const decided = await approveChecked(tx, actor, review, input, viewed);
  return decided.ok ? ok(await reviewView(tx, actor, decided.value)) : decided;
}

/**
 * Owner / Admin acting directly on a subject (D7): a review that is not high is approved
 * quickly in the same transaction; a high one stays pending and the caller answers 409.
 */
export async function decideDirect(
  tx: CompanyTx,
  actor: FreshActor,
  review: ReviewRow,
  sentRisk?: RiskLevel,
): Promise<Outcome<'approved' | ReviewGate>> {
  const scanned = review.findings === null ? await scanNow(tx, actor, review) : review;
  if (scanned.risk === 'high' || sentRisk === 'high') return ok(requiredGate(scanned));
  const decided = await approveChecked(
    tx,
    actor,
    scanned,
    { scanRevision: scanned.scanRevision, risk: sentRisk },
    false,
  );
  return decided.ok ? ok('approved') : decided;
}

/** POST /api/reviews/:id/reject and the old "Trả lại" / "Từ chối" routes. */
export async function rejectLocked(
  tx: CompanyTx,
  actor: FreshActor,
  review: ReviewRow,
  reason: string,
): Promise<Outcome<ReviewRow>> {
  if (review.status !== 'pending') return notPending();
  const decided = await decideReview(tx, review.id, {
    status: 'rejected',
    decidedByMemberId: actor.memberId,
    rejectReason: reason,
  });
  if (!decided) return notPending();
  const undone = await rejectSubject(tx, actor, decided, reason);
  if (!undone.ok) return undone;
  await auditReview(tx, actor.memberId, 'review.rejected', decided);
  await closeLegacy(tx, decided, 'returned', actor.memberId, reason);
  return ok(decided);
}

export async function rejectReview(
  tx: CompanyTx,
  actor: FreshActor,
  id: string,
  reason: string,
): Promise<Outcome<ReviewView>> {
  const found = await reviewById(tx, id);
  if (!found) return notFound;
  await lockSubject(tx, found);
  const review = await reviewById(tx, id, { lock: true });
  if (!review) return notFound;
  const decided = await rejectLocked(tx, actor, review, reason);
  return decided.ok ? ok(await reviewView(tx, actor, decided.value)) : decided;
}

/** POST /api/reviews/:id/rescan — same content, current scanner; acknowledgements reset. */
export async function rescan(
  tx: CompanyTx,
  actor: FreshActor,
  id: string,
): Promise<Outcome<ReviewView>> {
  const found = await reviewById(tx, id);
  if (!found) return notFound;
  await lockSubject(tx, found);
  const review = await reviewById(tx, id, { lock: true });
  if (!review) return notFound;
  if (review.status !== 'pending') return notPending();
  return ok(await reviewView(tx, actor, await scanNow(tx, actor, review)));
}

/** The pending review of a subject, for the old routes. */
export const pendingReview = pendingReviewFor;

export interface ReviewView {
  readonly id: string;
  readonly kind: ReviewRow['kind'];
  readonly status: ReviewRow['status'];
  readonly workerId: string | null;
  readonly skillId: string | null;
  readonly skillVersionId: string | null;
  readonly resourceId: string | null;
  readonly subject: ReviewRow['subject'];
  readonly scanned: boolean;
  readonly scannerVersion: number | null;
  readonly scanRevision: number;
  readonly findings: ReviewRow['findings'];
  readonly counts: ReturnType<typeof countBySeverity> | null;
  readonly risk: RiskLevel;
  readonly finalRisk: RiskLevel | null;
  readonly quickApprove: boolean;
  readonly canDecide: boolean;
  readonly viewedByMe: boolean;
  readonly decisionMode: ReviewRow['decisionMode'];
  readonly note: string | null;
  readonly rejectReason: string | null;
  readonly acknowledged: readonly string[] | null;
  readonly requestedByMemberId: string;
  readonly decidedByMemberId: string | null;
  readonly createdAt: string;
  readonly decidedAt: string | null;
}

async function reviewView(
  tx: CompanyTx,
  actor: FreshActor,
  review: ReviewRow,
): Promise<ReviewView> {
  return {
    id: review.id,
    kind: review.kind,
    status: review.status,
    workerId: review.workerId,
    skillId: review.skillId,
    skillVersionId: review.skillVersionId,
    resourceId: review.resourceId,
    subject: review.subject,
    scanned: review.findings !== null,
    scannerVersion: review.scannerVersion,
    scanRevision: review.scanRevision,
    findings: review.findings,
    counts: review.findings ? countBySeverity(review.findings) : null,
    risk: review.risk,
    finalRisk: review.finalRisk,
    quickApprove: quickApprove(review.risk),
    canDecide: isDecider(actor),
    viewedByMe: await hasViewedReview(tx, review.id, actor.memberId),
    decisionMode: review.decisionMode,
    note: review.note,
    rejectReason: review.rejectReason,
    acknowledged: review.acknowledged,
    requestedByMemberId: review.requestedByMemberId,
    decidedByMemberId: review.decidedByMemberId,
    createdAt: review.createdAt.toISOString(),
    decidedAt: review.decidedAt?.toISOString() ?? null,
  };
}

/**
 * GET /api/reviews/:id. A decider's open is recorded (D6) and scans a review copied before
 * change 11 (D10); anyone else only reads.
 */
export async function reviewDetail(
  tx: CompanyTx,
  actor: FreshActor,
  id: string,
): Promise<Outcome<ReviewView>> {
  const visible = await visibleReview(tx, actor, id);
  if (!visible) return notFound;
  if (!isDecider(actor)) return ok(await reviewView(tx, actor, visible));
  let review = visible;
  if (review.findings === null && review.status === 'pending') {
    await lockSubject(tx, review);
    const locked = await reviewById(tx, id, { lock: true });
    if (locked?.status === 'pending' && locked.findings === null) {
      review = await scanNow(tx, actor, locked);
    }
  }
  await recordReviewView(tx, review.id, actor.memberId);
  return ok(await reviewView(tx, actor, review));
}
