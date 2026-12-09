import {
  canViewReview,
  checkApproval,
  countBySeverity,
  maxRisk,
  quickApprove,
  type RiskLevel,
} from '@dw/core';
import {
  addReviewNotice,
  type CompanyTx,
  decideReview,
  hasViewedReview,
  insertReview,
  type NewReview,
  pendingReviewFor,
  purgeReviewTrialData,
  type ReviewRow,
  type ReviewTarget,
  recordAudit,
  recordReviewView,
  rescanReview,
  reviewById,
  reviewHistory,
  reviewNames,
  reviewWorkerDepartment,
  supersedeReviews,
  workerPromotionRequests,
} from '@dw/db';
import { eq, sql } from '@dw/db/drizzle';
import { notFound, type Outcome, ok, rejected } from '../org/outcome.ts';
import type { FreshActor } from '../workers/people.ts';
import { applyReview, lockSubject, rejectSubject, rescanSubject } from './apply.ts';
import type { Scan } from './scope.ts';
import { onScriptApproved, type ScriptSection, scriptFacts, scriptSection } from './scripts.ts';

/**
 * The `Review` service (change add-review-and-scanner D6–D9). Callers run it inside
 * `companyOutcome`: a failed outcome rolls everything back.
 */

/**
 * What a route that may need a review answers instead of its usual body (D7, D6): it waits
 * (202), it needs a full review (409 `review_required`), or the subject changed since the scan
 * the approver saw (409 `review_changed`). An ok value, so the new scan is kept.
 */
export interface ReviewGate {
  readonly reviewGate: 'pending' | 'review_required' | 'review_changed';
  readonly reviewId: string;
  readonly risk: RiskLevel;
  readonly scanRevision: number;
}

export const isReviewGate = (value: unknown): value is ReviewGate =>
  typeof value === 'object' && value !== null && 'reviewGate' in value;

const gate = (reviewGate: ReviewGate['reviewGate'], review: ReviewRow): ReviewGate => ({
  reviewGate,
  reviewId: review.id,
  risk: review.risk,
  scanRevision: review.scanRevision,
});

export const pendingGate = (review: ReviewRow): ReviewGate => gate('pending', review);

export const isDecider = (actor: { readonly role: string }): boolean =>
  actor.role === 'owner' || actor.role === 'admin';

/** Only id, kind, levels and counts: never an excerpt (task 4.6). */
async function auditReview(
  tx: CompanyTx,
  actorMemberId: string | null,
  action: string,
  review: ReviewRow,
  extra: readonly string[] = [],
  details?: Readonly<Record<string, string>>,
): Promise<void> {
  await recordAudit(tx, {
    ...(details ? { details } : {}),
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
  // Owners / Admins hear of a review a manager or member asked for (D13); sent after commit.
  if (!isDecider(actor)) await addReviewNotice(tx, review.id, 'requested');
  return review;
}

/** The requester hears of a decision someone else made (D13); sent after commit. */
async function noticeDecided(tx: CompanyTx, actor: FreshActor, decided: ReviewRow) {
  if (decided.requestedByMemberId !== actor.memberId) {
    await addReviewNotice(tx, decided.id, 'decided');
  }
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
    await purgeReviewTrialData(tx, row.id);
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

/** Same findings and level: the subject is still what was scanned. */
function sameScan(review: ReviewRow, scan: Scan): boolean {
  if (review.risk !== scan.risk || !review.findings) return false;
  const ids = (findings: readonly { readonly id: string }[]) =>
    findings
      .map((finding) => finding.id)
      .sort()
      .join(',');
  return ids(review.findings) === ids(scan.findings);
}

/**
 * The subject as it is at the decision (review #86): a worker on probation may have gained a
 * grant, a skill or new instructions since the review was scanned (D5). A different scan is
 * saved (`scan_revision` + 1, acknowledgements cleared) and reported as changed.
 */
async function currentScan(
  tx: CompanyTx,
  actor: FreshActor,
  review: ReviewRow,
): Promise<{ readonly review: ReviewRow; readonly changed: boolean }> {
  if (review.findings === null) return { review: await scanNow(tx, actor, review), changed: false };
  const scan = await rescanSubject(tx, review);
  if (!scan || sameScan(review, scan)) return { review, changed: false };
  const row = await rescanReview(tx, review.id, {
    findings: scan.findings,
    risk: scan.risk,
    scannerVersion: scan.scannerVersion,
  });
  if (!row) return { review, changed: false };
  await auditReview(tx, actor.memberId, 'review.rescanned', row);
  return { review: row, changed: true };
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
  const script = await scriptFacts(tx, review, actor.memberId);
  const check = checkApproval({
    script: script?.conditions,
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
      ...(check.unviewedScripts ? { unviewedScripts: check.unviewedScripts } : {}),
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
  if (script) await onScriptApproved(tx, decided, script);
  await auditReview(
    tx,
    actor.memberId,
    'review.approved',
    decided,
    [`mode:${check.mode}`, ...(script ? ['script_reviewed'] : [])],
    script?.trialRunId ? { trialRunId: script.trialRunId } : undefined,
  );
  await closeLegacy(tx, decided, 'approved', actor.memberId);
  await noticeDecided(tx, actor, decided);
  return ok(decided);
}

export async function visibleReview(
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
  options: ReviewDetailOptions,
): Promise<Outcome<ReviewView | ReviewGate>> {
  const found = await reviewById(tx, id);
  if (!found) return notFound;
  await lockSubject(tx, found);
  const review = await reviewById(tx, id, { lock: true });
  if (!review) return notFound;
  if (review.status !== 'pending') return notPending();
  // An unscanned review is refused by `approveChecked` (`scan_required`).
  if (review.findings !== null) {
    const current = await currentScan(tx, actor, review);
    if (current.changed) return ok(gate('review_changed', current.review));
  }
  const viewed = await hasViewedReview(tx, id, actor.memberId);
  const decided = await approveChecked(tx, actor, review, input, viewed);
  return decided.ok ? ok(await reviewView(tx, actor, decided.value, options)) : decided;
}

/**
 * Owner / Admin acting directly on a subject (D7): the subject is scanned as it is now; a
 * review that is not high is approved quickly in the same transaction; a high one stays
 * pending, with that scan, and the caller answers 409.
 */
export async function decideDirect(
  tx: CompanyTx,
  actor: FreshActor,
  review: ReviewRow,
  sentRisk?: RiskLevel,
): Promise<Outcome<'approved' | ReviewGate>> {
  const { review: scanned } = await currentScan(tx, actor, review);
  if (scanned.risk === 'high' || sentRisk === 'high') return ok(gate('review_required', scanned));
  // Script conditions are never approved quickly (add-skill-scripts D7).
  if (await scriptFacts(tx, scanned, actor.memberId)) return ok(gate('review_required', scanned));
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
  await purgeReviewTrialData(tx, decided.id);
  await auditReview(tx, actor.memberId, 'review.rejected', decided);
  await closeLegacy(tx, decided, 'returned', actor.memberId, reason);
  await noticeDecided(tx, actor, decided);
  return ok(decided);
}

export async function rejectReview(
  tx: CompanyTx,
  actor: FreshActor,
  id: string,
  reason: string,
  options: ReviewDetailOptions,
): Promise<Outcome<ReviewView>> {
  const found = await reviewById(tx, id);
  if (!found) return notFound;
  await lockSubject(tx, found);
  const review = await reviewById(tx, id, { lock: true });
  if (!review) return notFound;
  const decided = await rejectLocked(tx, actor, review, reason);
  return decided.ok ? ok(await reviewView(tx, actor, decided.value, options)) : decided;
}

/** POST /api/reviews/:id/rescan — same content, current scanner; acknowledgements reset. */
export async function rescan(
  tx: CompanyTx,
  actor: FreshActor,
  id: string,
  options: ReviewDetailOptions,
): Promise<Outcome<ReviewView>> {
  const found = await reviewById(tx, id);
  if (!found) return notFound;
  await lockSubject(tx, found);
  const review = await reviewById(tx, id, { lock: true });
  if (!review) return notFound;
  if (review.status !== 'pending') return notPending();
  return ok(await reviewView(tx, actor, await scanNow(tx, actor, review), options));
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
  /** Names and history for the screen (change add-review-ui D3). */
  readonly worker: {
    readonly id: string;
    readonly name: string;
    readonly avatarColor: number;
  } | null;
  readonly skill: { readonly id: string; readonly title: string | null } | null;
  readonly resource: {
    readonly id: string;
    readonly title: string | null;
    readonly connector: string | null;
  } | null;
  readonly requestedBy: { readonly id: string; readonly name: string | null };
  readonly decidedBy: { readonly id: string; readonly name: string | null } | null;
  readonly history: readonly {
    readonly action: string;
    readonly mode: 'quick' | 'full' | null;
    readonly actor: { readonly id: string; readonly name: string | null } | null;
    readonly at: string;
  }[];
  /** Scripts, trial runs and fake files (add-skill-scripts); null without scripts. */
  readonly script: ScriptSection | null;
}

/** Detail options: whether the trial model can run the sandbox (add-skill-scripts-ui D5). */
export interface ReviewDetailOptions {
  readonly trialAvailable: boolean;
}

async function reviewView(
  tx: CompanyTx,
  actor: FreshActor,
  review: ReviewRow,
  options: ReviewDetailOptions,
): Promise<ReviewView> {
  const names = await reviewNames(tx, review);
  const history = await reviewHistory(tx, review.id);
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
    worker: names.worker,
    skill: review.skillId ? { id: review.skillId, title: names.skillTitle } : null,
    resource: review.resourceId
      ? {
          id: review.resourceId,
          title: names.resourceTitle,
          connector: review.subject.connector ?? null,
        }
      : null,
    requestedBy: { id: review.requestedByMemberId, name: names.requestedByName },
    decidedBy: review.decidedByMemberId
      ? { id: review.decidedByMemberId, name: names.decidedByName }
      : null,
    history: history.map((entry) => ({ ...entry, at: entry.at.toISOString() })),
    script: await scriptSection(tx, review, actor.memberId, options.trialAvailable),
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
  options: ReviewDetailOptions,
): Promise<Outcome<ReviewView>> {
  const visible = await visibleReview(tx, actor, id);
  if (!visible) return notFound;
  if (!isDecider(actor)) return ok(await reviewView(tx, actor, visible, options));
  let review = visible;
  if (review.findings === null && review.status === 'pending') {
    await lockSubject(tx, review);
    const locked = await reviewById(tx, id, { lock: true });
    if (locked?.status === 'pending' && locked.findings === null) {
      review = await scanNow(tx, actor, locked);
    }
  }
  await recordReviewView(tx, review.id, actor.memberId);
  return ok(await reviewView(tx, actor, review, options));
}
