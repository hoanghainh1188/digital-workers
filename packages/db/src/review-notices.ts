import { and, eq, inArray, sql } from 'drizzle-orm';
import type { Database } from './client.ts';
import { reviewNotices } from './schema/reviews.ts';
import { memberProfiles } from './schema/tenancy.ts';
import type { CompanyTx } from './tenancy.ts';

/**
 * The emails a review owes (change add-review-and-scanner D13): written with the review's
 * own change, claimed by the runner after commit, sent once.
 */

export type ReviewNoticeKind = 'requested' | 'decided';

export async function addReviewNotice(
  tx: CompanyTx,
  reviewId: string,
  kind: ReviewNoticeKind,
): Promise<void> {
  await tx
    .insert(reviewNotices)
    .values({ companyId: sql`app.current_company_id()`, reviewId, kind });
}

/** Companies with an unsent notice, ids only (SECURITY DEFINER). */
export async function reviewNoticeCompanies(app: Pick<Database, 'pool'>): Promise<string[]> {
  const { rows } = await app.pool.query<{ company_id: string }>(
    'select company_id from app.review_notice_companies()',
  );
  return rows.map((row) => row.company_id);
}

export interface ClaimedNotice {
  readonly id: string;
  readonly reviewId: string;
  readonly kind: ReviewNoticeKind;
}

/**
 * Marks up to `limit` unsent notices of the company as sent and returns them, oldest first.
 * Claimed before sending: a send that fails is not tried again (like 0.2 #129).
 */
export async function claimReviewNotices(tx: CompanyTx, limit: number): Promise<ClaimedNotice[]> {
  const result = await tx.execute<{ id: string; review_id: string; kind: ReviewNoticeKind }>(
    sql`update review_notices set sent_at = now()
         where id in (
           select id from review_notices
            where sent_at is null
            order by created_at
            limit ${limit}
            for update skip locked)
        returning id, review_id, kind`,
  );
  return result.rows.map((row) => ({ id: row.id, reviewId: row.review_id, kind: row.kind }));
}

export interface NoticePerson {
  readonly id: string;
  readonly name: string;
  readonly email: string;
}

/** Active members with one of `roles`, plus `alsoMemberId` when active; each once. */
export async function activePeople(
  tx: CompanyTx,
  roles: readonly ('owner' | 'admin' | 'manager' | 'member')[],
  alsoMemberId: string | null = null,
): Promise<NoticePerson[]> {
  const byRole = inArray(memberProfiles.role, [...roles]);
  return tx
    .select({ id: memberProfiles.id, name: memberProfiles.name, email: memberProfiles.email })
    .from(memberProfiles)
    .where(
      and(
        eq(memberProfiles.status, 'active'),
        alsoMemberId ? sql`(${byRole} OR ${memberProfiles.id} = ${alsoMemberId})` : byRole,
      ),
    )
    .orderBy(memberProfiles.id);
}
