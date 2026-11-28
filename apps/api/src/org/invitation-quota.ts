import { type CompanyTx, companies, invitationSends } from '@dw/db';
import { gt, type SQL, sql } from '@dw/db/drizzle';
import { type Outcome, ok, rejected } from './outcome.ts';

/**
 * Invitation quota (spec invitations, 0.2 #082 #143). Changing a number here
 * changes the spec: update both.
 */
export const INVITE_QUOTA = {
  /** Recipients per company in the last 24 hours, company younger than NEW_COMPANY_DAYS. */
  newCompanyPerDay: 20,
  /** Recipients per company in the last 24 hours, afterwards. */
  perDay: 200,
  newCompanyDays: 7,
  windowHours: 24,
  /** Resends of one invitation (the first send not counted). */
  maxResends: 3,
  /** Minimum gap between two sends of one invitation. */
  minResendGapMinutes: 10,
} as const;

export const INVITE_QUOTA_ERRORS = {
  quotaExceeded: 'INVITATION_QUOTA_EXCEEDED',
  resendLimited: 'INVITATION_RESEND_LIMITED',
} as const;

/** Sent with a 429: when the company / invitation may send again (null: never with this request). */
export type QuotaDetails = { retryAfter: string | null };

/**
 * Serialises quota checks of one company until the transaction ends, so two
 * concurrent invite requests cannot both pass the same remaining quota.
 */
export async function lockInviteQuota(tx: CompanyTx): Promise<void> {
  await tx.execute(
    sql`SELECT pg_advisory_xact_lock(hashtextextended('invite-quota:' || app.current_company_id()::text, 0))`,
  );
}

export function dailyLimit(isNewCompany: boolean): number {
  return isNewCompany ? INVITE_QUOTA.newCompanyPerDay : INVITE_QUOTA.perDay;
}

/**
 * Daily recipients check for `count` more sends. Call after `lockInviteQuota`.
 * `retryAfter` is when enough of the window's oldest sends have aged out.
 */
export async function checkDailyQuota(tx: CompanyTx, count: number): Promise<Outcome<null>> {
  if (count === 0) return ok(null);
  const [company] = await tx
    .select({
      isNew: sql<boolean>`${companies.createdAt} > now() - make_interval(days => ${INVITE_QUOTA.newCompanyDays})`,
    })
    .from(companies)
    .where(sql`${companies.id} = app.current_company_id()`);
  const limit = dailyLimit(company?.isNew ?? true);
  const [used] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(invitationSends)
    .where(gt(invitationSends.sentAt, windowStart()));
  const sent = used?.n ?? 0;
  if (sent + count <= limit) return ok(null);
  return rejected(429, INVITE_QUOTA_ERRORS.quotaExceeded, {
    retryAfter: count > limit ? null : await windowSlotFreedAt(tx, sent + count - limit),
  } satisfies QuotaDetails);
}

/** A timestamptz expression as an ISO-8601 UTC string. */
const isoUtc = (expr: SQL) =>
  sql<string>`to_char((${expr}) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;

const windowStart = () => sql`now() - make_interval(hours => ${INVITE_QUOTA.windowHours})`;

/** When the `k`-th oldest send of the window leaves it (ISO string). */
async function windowSlotFreedAt(tx: CompanyTx, k: number): Promise<string | null> {
  const rows = await tx
    .select({
      at: isoUtc(
        sql`${invitationSends.sentAt} + make_interval(hours => ${INVITE_QUOTA.windowHours})`,
      ),
    })
    .from(invitationSends)
    .where(gt(invitationSends.sentAt, windowStart()))
    .orderBy(invitationSends.sentAt)
    .limit(1)
    .offset(k - 1);
  return rows[0]?.at ?? null;
}

/**
 * Resend limit of one invitation: at most `maxResends`, `minResendGapMinutes`
 * apart from the previous send. Invitations from before `invitation_sends`
 * existed count `updated_at` as their last send.
 */
export async function checkResend(tx: CompanyTx, invitationId: string): Promise<Outcome<null>> {
  const lastSend = sql`coalesce(
    (SELECT max(s.sent_at) FROM invitation_sends s WHERE s.invitation_id = i.id),
    i.updated_at
  )`;
  const gap = sql`make_interval(mins => ${INVITE_QUOTA.minResendGapMinutes})`;
  const { rows } = await tx.execute<{ resends: number; too_soon: boolean; next_allowed: string }>(
    sql`SELECT
        (SELECT count(*)::int FROM invitation_sends s
          WHERE s.invitation_id = i.id AND s.kind = 'resend') AS resends,
        ${lastSend} > now() - ${gap} AS too_soon,
        ${isoUtc(sql`${lastSend} + ${gap}`)} AS next_allowed
      FROM invitations i
      WHERE i.id = ${invitationId}`,
  );
  const row = rows[0];
  if (!row) return ok(null);
  if (row.resends >= INVITE_QUOTA.maxResends) {
    return rejected(429, INVITE_QUOTA_ERRORS.resendLimited, {
      retryAfter: null,
    } satisfies QuotaDetails);
  }
  if (row.too_soon) {
    return rejected(429, INVITE_QUOTA_ERRORS.resendLimited, {
      retryAfter: row.next_allowed,
    } satisfies QuotaDetails);
  }
  return ok(null);
}

export async function recordInviteSends(
  tx: CompanyTx,
  invitationIds: readonly string[],
  kind: 'initial' | 'resend',
): Promise<void> {
  if (invitationIds.length === 0) return;
  await tx.insert(invitationSends).values(
    invitationIds.map((invitationId) => ({
      companyId: sql`app.current_company_id()`,
      invitationId,
      kind,
    })),
  );
}
