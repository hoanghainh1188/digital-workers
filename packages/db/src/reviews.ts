import type { Finding, ReviewKind, ReviewStatus } from '@dw/core/review';
import { and, desc, eq, inArray, type SQL, sql } from 'drizzle-orm';
import { connectorResources } from './schema/connectors.ts';
import { reviews, reviewViews } from './schema/reviews.ts';
import { skills, skillVersions } from './schema/skills.ts';
import { auditEvents, memberProfiles } from './schema/tenancy.ts';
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

/** `decided` = approved, rejected or superseded (change add-review-ui D3). */
export type ReviewListStatus = ReviewStatus | 'decided';

export const DECIDED_STATUSES: readonly ReviewStatus[] = ['approved', 'rejected', 'superseded'];

export interface ReviewListFilter {
  readonly status?: ReviewListStatus;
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
  readonly resourceTitle: string | null;
  readonly requestedByName: string | null;
  readonly decidedByName: string | null;
  /** The version reviewed (or in use, for an assignment) has `scripts/` (add-skill-scripts). */
  readonly hasScripts: boolean;
}

/** Highest risk first, then oldest (pending); latest decision first (decided); else newest. */
function listOrder(status: ReviewListStatus | undefined): SQL[] {
  if (status === 'pending') {
    return [
      sql`case ${reviews.risk} when 'high' then 0 when 'medium' then 1 else 2 end`,
      sql`${reviews.createdAt} asc`,
      sql`${reviews.id} asc`,
    ];
  }
  if (status === 'decided') {
    return [
      sql`coalesce(${reviews.decidedAt}, ${reviews.updatedAt}) desc`,
      sql`${reviews.id} desc`,
    ];
  }
  return [desc(reviews.createdAt), desc(reviews.id)];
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

/** Reviews the viewer may see, in `listOrder`, with names for the list. */
export async function listReviews(
  tx: CompanyTx,
  viewer: ReviewListViewer,
  filter: ReviewListFilter,
): Promise<{ readonly items: readonly ReviewListItem[]; readonly total: number }> {
  const parts: (SQL | undefined)[] = [visibleTo(viewer)];
  if (filter.status === 'decided') parts.push(inArray(reviews.status, [...DECIDED_STATUSES]));
  else if (filter.status) parts.push(eq(reviews.status, filter.status));
  if (filter.kind) parts.push(eq(reviews.kind, filter.kind));
  if (filter.workerId) parts.push(eq(reviews.workerId, filter.workerId));
  const where = and(...parts);
  const rows = await tx
    .select({
      review: reviews,
      workerName: workers.name,
      workerDepartmentId: workers.departmentId,
      skillTitle: skills.title,
      resourceTitle: connectorResources.title,
      requestedByName: memberProfiles.name,
      // A second join of the view would need an alias; one name per row is cheap as a subquery.
      decidedByName: sql<string | null>`(
        select ${memberProfiles.name} from ${memberProfiles}
        where ${memberProfiles.id} = ${reviews.decidedByMemberId}
      )`,
      hasScripts: sql<boolean>`exists (
        select 1 from ${skillVersions}
        where ${skillVersions.id} = coalesce(${reviews.skillVersionId}, ${skills.currentVersionId})
          and ${skillVersions.hasScripts}
      )`,
      total: sql<number>`count(*) over ()`.mapWith(Number),
    })
    .from(reviews)
    .leftJoin(workers, eq(workers.id, reviews.workerId))
    .leftJoin(skills, eq(skills.id, reviews.skillId))
    .leftJoin(connectorResources, eq(connectorResources.id, reviews.resourceId))
    .leftJoin(memberProfiles, eq(memberProfiles.id, reviews.requestedByMemberId))
    .where(where)
    .orderBy(...listOrder(filter.status))
    .limit(filter.limit)
    .offset(filter.offset);
  return {
    items: rows.map((row) => ({
      review: toRow(row.review),
      workerName: row.workerName,
      workerDepartmentId: row.workerDepartmentId,
      skillTitle: row.skillTitle,
      resourceTitle: row.resourceTitle,
      requestedByName: row.requestedByName,
      decidedByName: row.decidedByName,
      hasScripts: row.hasScripts,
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

export const REVIEW_HISTORY_ACTIONS = [
  'review.created',
  'review.approved',
  'review.rejected',
  'review.rescanned',
  'review.superseded',
] as const;
export type ReviewHistoryAction = (typeof REVIEW_HISTORY_ACTIONS)[number];

export interface ReviewHistoryEntry {
  readonly action: ReviewHistoryAction;
  readonly mode: 'quick' | 'full' | null;
  readonly actor: { readonly id: string; readonly name: string | null } | null;
  readonly at: Date;
}

export const REVIEW_HISTORY_MAX = 50;

/** A review's AuditEvents, oldest first, with the actor's name (change add-review-ui D3). */
export async function reviewHistory(
  tx: CompanyTx,
  reviewId: string,
): Promise<readonly ReviewHistoryEntry[]> {
  const rows = await tx
    .select({
      action: auditEvents.action,
      fields: auditEvents.fields,
      actorId: auditEvents.actorMemberId,
      actorName: memberProfiles.name,
      at: auditEvents.createdAt,
    })
    .from(auditEvents)
    .leftJoin(memberProfiles, eq(memberProfiles.id, auditEvents.actorMemberId))
    .where(
      and(
        eq(auditEvents.targetType, 'review'),
        eq(auditEvents.targetId, reviewId),
        inArray(auditEvents.action, [...REVIEW_HISTORY_ACTIONS]),
      ),
    )
    .orderBy(auditEvents.createdAt, auditEvents.id)
    .limit(REVIEW_HISTORY_MAX);
  return rows.map((row) => {
    const mode = row.fields?.find((field) => field.startsWith('mode:'))?.slice(5);
    return {
      action: row.action as ReviewHistoryAction,
      mode: mode === 'quick' || mode === 'full' ? mode : null,
      actor: row.actorId ? { id: row.actorId, name: row.actorName } : null,
      at: row.at,
    };
  });
}

export interface ReviewNames {
  readonly worker: {
    readonly id: string;
    readonly name: string;
    readonly avatarColor: number;
  } | null;
  readonly skillTitle: string | null;
  readonly resourceTitle: string | null;
  readonly requestedByName: string | null;
  readonly decidedByName: string | null;
}

/** Names shown with one review (change add-review-ui D3); company-scoped by RLS. */
export async function reviewNames(tx: CompanyTx, review: ReviewRow): Promise<ReviewNames> {
  const name = async (memberId: string | null) => {
    if (!memberId) return null;
    const [row] = await tx
      .select({ name: memberProfiles.name })
      .from(memberProfiles)
      .where(eq(memberProfiles.id, memberId));
    return row?.name ?? null;
  };
  const [worker] = review.workerId
    ? await tx
        .select({ id: workers.id, name: workers.name, avatarColor: workers.avatarColor })
        .from(workers)
        .where(eq(workers.id, review.workerId))
    : [];
  const [skill] = review.skillId
    ? await tx.select({ title: skills.title }).from(skills).where(eq(skills.id, review.skillId))
    : [];
  const [resource] = review.resourceId
    ? await tx
        .select({ title: connectorResources.title })
        .from(connectorResources)
        .where(eq(connectorResources.id, review.resourceId))
    : [];
  return {
    worker: worker ?? null,
    skillTitle: skill?.title ?? null,
    resourceTitle: resource?.title ?? null,
    requestedByName: await name(review.requestedByMemberId),
    decidedByName: await name(review.decidedByMemberId),
  };
}
