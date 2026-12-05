import type { Finding, ReviewKind, ReviewStatus } from '@dw/core/review';
import { and, desc, eq, inArray, type SQL, sql } from 'drizzle-orm';
import { reviews, reviewViews } from './schema/reviews.ts';
import { skills } from './schema/skills.ts';
import { memberProfiles } from './schema/tenancy.ts';
import { workers } from './schema/workers.ts';
import type { CompanyTx } from './tenancy.ts';

/**
 * Reviews (change add-review-and-scanner D2, D6, D8). Every function runs inside
 * `withCompany`: RLS keeps a company to its own reviews.
 */

export type RiskValue = 'low' | 'medium' | 'high';
export type DecisionModeValue = 'quick' | 'full';

export interface ReviewSubject {
  readonly note?: string;
  readonly assignmentId?: string;
  readonly fromLevel?: 'read' | 'draft' | 'write' | null;
  readonly toLevel?: 'read' | 'draft' | 'write';
  readonly connector?: string;
}

export interface ReviewRow {
  readonly id: string;
  readonly kind: ReviewKind;
  readonly status: ReviewStatus;
  readonly workerId: string | null;
  readonly skillId: string | null;
  readonly skillVersionId: string | null;
  readonly resourceId: string | null;
  readonly subject: ReviewSubject;
  readonly scannerVersion: number | null;
  readonly scanRevision: number;
  readonly findings: readonly Finding[] | null;
  readonly risk: RiskValue;
  readonly finalRisk: RiskValue | null;
  readonly decisionMode: DecisionModeValue | null;
  readonly note: string | null;
  readonly rejectReason: string | null;
  readonly acknowledged: readonly string[] | null;
  readonly requestedByMemberId: string;
  readonly decidedByMemberId: string | null;
  readonly decidedAt: Date | null;
  readonly legacyPromotionRequestId: string | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

const toRow = (row: typeof reviews.$inferSelect): ReviewRow => ({
  ...row,
  subject: (row.subject ?? {}) as ReviewSubject,
  findings: (row.findings as Finding[] | null) ?? null,
  acknowledged: (row.acknowledged as string[] | null) ?? null,
});

export interface NewReview {
  readonly kind: ReviewKind;
  readonly workerId?: string | null;
  readonly skillId?: string | null;
  readonly skillVersionId?: string | null;
  readonly resourceId?: string | null;
  readonly subject?: ReviewSubject;
  readonly scannerVersion: number;
  readonly findings: readonly Finding[];
  readonly risk: RiskValue;
  readonly requestedByMemberId: string;
}

/** A new pending review, scanned (revision 1). The partial unique indexes refuse a second one. */
export async function insertReview(tx: CompanyTx, input: NewReview): Promise<ReviewRow> {
  const [row] = await tx
    .insert(reviews)
    .values({
      companyId: sql`app.current_company_id()`,
      kind: input.kind,
      workerId: input.workerId ?? null,
      skillId: input.skillId ?? null,
      skillVersionId: input.skillVersionId ?? null,
      resourceId: input.resourceId ?? null,
      subject: input.subject ?? {},
      scannerVersion: input.scannerVersion,
      scanRevision: 1,
      findings: [...input.findings],
      risk: input.risk,
      requestedByMemberId: input.requestedByMemberId,
    })
    .returning();
  if (!row) throw new Error('review insert returned nothing');
  return toRow(row);
}

export async function reviewById(
  tx: CompanyTx,
  id: string,
  options: { readonly lock?: boolean } = {},
): Promise<ReviewRow | null> {
  const query = tx.select().from(reviews).where(eq(reviews.id, id));
  const [row] = options.lock ? await query.for('update') : await query;
  return row ? toRow(row) : null;
}

export interface ReviewTarget {
  readonly kind: ReviewKind;
  readonly workerId?: string;
  readonly skillId?: string;
  readonly skillVersionId?: string;
  readonly resourceId?: string;
}

function targetWhere(target: ReviewTarget): SQL {
  const parts: SQL[] = [eq(reviews.kind, target.kind)];
  if (target.workerId) parts.push(eq(reviews.workerId, target.workerId));
  if (target.skillId) parts.push(eq(reviews.skillId, target.skillId));
  if (target.skillVersionId) parts.push(eq(reviews.skillVersionId, target.skillVersionId));
  if (target.resourceId) parts.push(eq(reviews.resourceId, target.resourceId));
  return and(...parts) as SQL;
}

/** The pending review of one subject, or null. */
export async function pendingReviewFor(
  tx: CompanyTx,
  target: ReviewTarget,
  options: { readonly lock?: boolean } = {},
): Promise<ReviewRow | null> {
  const query = tx
    .select()
    .from(reviews)
    .where(and(eq(reviews.status, 'pending'), targetWhere(target)));
  const [row] = options.lock ? await query.for('update') : await query;
  return row ? toRow(row) : null;
}

/**
 * Pending reviews of a subject become "Đã thay" (D8), in the caller's transaction. Returns
 * the ids so the caller can write one AuditEvent each.
 */
export async function supersedeReviews(
  tx: CompanyTx,
  targets: readonly ReviewTarget[],
): Promise<readonly ReviewRow[]> {
  if (targets.length === 0) return [];
  const rows = await tx
    .update(reviews)
    .set({ status: 'superseded', updatedAt: sql`now()` })
    .where(
      and(
        eq(reviews.status, 'pending'),
        sql`(${sql.join(
          targets.map((target) => sql`(${targetWhere(target)})`),
          sql` OR `,
        )})`,
      ),
    )
    .returning();
  return rows.map(toRow);
}

export interface Decision {
  readonly status: 'approved' | 'rejected';
  readonly decidedByMemberId: string;
  readonly decisionMode?: DecisionModeValue;
  readonly finalRisk?: RiskValue;
  readonly note?: string | null;
  readonly rejectReason?: string;
  readonly acknowledged?: readonly string[];
}

/** Decides a pending review; null when it is no longer pending. */
export async function decideReview(
  tx: CompanyTx,
  id: string,
  decision: Decision,
): Promise<ReviewRow | null> {
  const [row] = await tx
    .update(reviews)
    .set({
      status: decision.status,
      decidedByMemberId: decision.decidedByMemberId,
      decidedAt: sql`now()`,
      decisionMode: decision.decisionMode ?? null,
      finalRisk: decision.finalRisk ?? null,
      note: decision.note ?? null,
      rejectReason: decision.rejectReason ?? null,
      acknowledged: decision.acknowledged ? [...decision.acknowledged] : null,
      updatedAt: sql`now()`,
    })
    .where(and(eq(reviews.id, id), eq(reviews.status, 'pending')))
    .returning();
  return row ? toRow(row) : null;
}

/** A new scan of a pending review: new findings and risk, revision + 1 (D6, D10). */
export async function rescanReview(
  tx: CompanyTx,
  id: string,
  scan: {
    readonly findings: readonly Finding[];
    readonly risk: RiskValue;
    readonly scannerVersion: number;
  },
): Promise<ReviewRow | null> {
  const [row] = await tx
    .update(reviews)
    .set({
      findings: [...scan.findings],
      risk: scan.risk,
      scannerVersion: scan.scannerVersion,
      scanRevision: sql`${reviews.scanRevision} + 1`,
      acknowledged: null,
      updatedAt: sql`now()`,
    })
    .where(and(eq(reviews.id, id), eq(reviews.status, 'pending')))
    .returning();
  return row ? toRow(row) : null;
}

/** The member opened the detail (D6). Idempotent. */
export async function recordReviewView(
  tx: CompanyTx,
  reviewId: string,
  memberId: string,
): Promise<void> {
  await tx
    .insert(reviewViews)
    .values({ companyId: sql`app.current_company_id()`, reviewId, memberId })
    .onConflictDoNothing();
}

export async function hasViewedReview(
  tx: CompanyTx,
  reviewId: string,
  memberId: string,
): Promise<boolean> {
  const [row] = await tx
    .select({ one: sql<number>`1` })
    .from(reviewViews)
    .where(and(eq(reviewViews.reviewId, reviewId), eq(reviewViews.memberId, memberId)));
  return row !== undefined;
}

/** Who looks at the list (spec reviews "Ai xem Review"). */
export interface ReviewListViewer {
  readonly role: 'owner' | 'admin' | 'manager' | 'member';
  readonly memberId: string;
  readonly departmentId: string | null;
}

export interface ReviewListFilter {
  readonly status?: ReviewStatus;
  readonly kind?: ReviewKind;
  readonly workerId?: string;
  readonly limit: number;
  readonly offset: number;
}

export interface ReviewListItem {
  readonly review: ReviewRow;
  readonly workerName: string | null;
  readonly workerDepartmentId: string | null;
  readonly skillTitle: string | null;
  readonly requestedByName: string | null;
}

function visibleTo(viewer: ReviewListViewer): SQL | undefined {
  if (viewer.role === 'owner' || viewer.role === 'admin') return undefined;
  const ownVersion = and(
    eq(reviews.kind, 'skill_version'),
    eq(reviews.requestedByMemberId, viewer.memberId),
  ) as SQL;
  if (viewer.role === 'member' || viewer.departmentId === null) return ownVersion;
  return sql`(${ownVersion} OR (${reviews.kind} <> 'skill_version' AND ${workers.departmentId} = ${viewer.departmentId}))`;
}

/** Reviews the viewer may see, newest first, with names for the list. */
export async function listReviews(
  tx: CompanyTx,
  viewer: ReviewListViewer,
  filter: ReviewListFilter,
): Promise<{ readonly items: readonly ReviewListItem[]; readonly total: number }> {
  const parts: (SQL | undefined)[] = [visibleTo(viewer)];
  if (filter.status) parts.push(eq(reviews.status, filter.status));
  if (filter.kind) parts.push(eq(reviews.kind, filter.kind));
  if (filter.workerId) parts.push(eq(reviews.workerId, filter.workerId));
  const where = and(...parts);
  const rows = await tx
    .select({
      review: reviews,
      workerName: workers.name,
      workerDepartmentId: workers.departmentId,
      skillTitle: skills.title,
      requestedByName: memberProfiles.name,
      total: sql<number>`count(*) over ()`.mapWith(Number),
    })
    .from(reviews)
    .leftJoin(workers, eq(workers.id, reviews.workerId))
    .leftJoin(skills, eq(skills.id, reviews.skillId))
    .leftJoin(memberProfiles, eq(memberProfiles.id, reviews.requestedByMemberId))
    .where(where)
    .orderBy(desc(reviews.createdAt), desc(reviews.id))
    .limit(filter.limit)
    .offset(filter.offset);
  return {
    items: rows.map((row) => ({
      review: toRow(row.review),
      workerName: row.workerName,
      workerDepartmentId: row.workerDepartmentId,
      skillTitle: row.skillTitle,
      requestedByName: row.requestedByName,
    })),
    total: rows[0]?.total ?? 0,
  };
}

/** The worker department of each review's worker (visibility checks of a single review). */
export async function reviewWorkerDepartment(
  tx: CompanyTx,
  workerId: string | null,
): Promise<string | null> {
  if (!workerId) return null;
  const [row] = await tx
    .select({ departmentId: workers.departmentId })
    .from(workers)
    .where(eq(workers.id, workerId));
  return row?.departmentId ?? null;
}

/** Ids of reviews among `ids` that are still pending (tests and bulk checks). */
export async function pendingReviewIds(tx: CompanyTx, ids: readonly string[]): Promise<string[]> {
  if (ids.length === 0) return [];
  const rows = await tx
    .select({ id: reviews.id })
    .from(reviews)
    .where(and(inArray(reviews.id, [...ids]), eq(reviews.status, 'pending')));
  return rows.map((row) => row.id);
}
