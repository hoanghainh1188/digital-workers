import { and, eq, gte, ne, sql } from 'drizzle-orm';
import type { Database } from './client.ts';
import { morningReportSends } from './schema/payroll.ts';
import type { CompanyTx } from './tenancy.ts';

/**
 * Morning report sends (change add-payroll-and-morning-report D5, D8, D9, D11): ids and status
 * only, never content. The partial unique index on daily rows makes the report go out once.
 */

/** Test sends allowed per member in the last 60 minutes (D9). */
export const REPORT_TEST_SENDS_PER_HOUR = 3;

export type ReportSendKind = 'daily' | 'test';
export type ReportSendStatus = 'sent_telegram' | 'sent_email' | 'empty' | 'failed';

/** Companies with at least one active recipient role (`app.morning_report_companies`). */
export async function morningReportCompanies(database: Pick<Database, 'pool'>): Promise<string[]> {
  const { rows } = await database.pool.query<{ company_id: string }>(
    'select company_id from app.morning_report_companies()',
  );
  return rows.map((row) => row.company_id);
}

/**
 * Claims the send of one report. Daily: `ON CONFLICT DO NOTHING`, so only the first caller
 * per member and day gets an id (D5). Test: always a new row.
 */
export async function claimReportSend(
  tx: CompanyTx,
  input: {
    readonly memberId: string;
    readonly kind: ReportSendKind;
    readonly reportDate: string;
    readonly at: Date;
  },
): Promise<string | null> {
  const [row] = await tx
    .insert(morningReportSends)
    .values({
      companyId: sql`app.current_company_id()`,
      memberId: input.memberId,
      kind: input.kind,
      reportDate: input.reportDate,
      createdAt: input.at,
    })
    .onConflictDoNothing()
    .returning({ id: morningReportSends.id });
  return row?.id ?? null;
}

/** Records how a claimed send ended; Telegram sends keep where their buttons live (D8). */
export async function finishReportSend(
  tx: CompanyTx,
  sendId: string,
  outcome: {
    readonly status: ReportSendStatus;
    readonly telegram?: {
      readonly workerChannelId: string;
      readonly chatId: string;
      readonly messageId: string;
      readonly approvalIds: readonly string[];
    };
  },
): Promise<void> {
  await tx
    .update(morningReportSends)
    .set({
      status: outcome.status,
      attempts: sql`${morningReportSends.attempts} + 1`,
      ...(outcome.telegram
        ? {
            workerChannelId: outcome.telegram.workerChannelId,
            chatId: outcome.telegram.chatId,
            messageId: outcome.telegram.messageId,
            approvalIds: [...outcome.telegram.approvalIds],
          }
        : {}),
    })
    .where(eq(morningReportSends.id, sendId));
}

/**
 * Claims a test send unless the member already made `REPORT_TEST_SENDS_PER_HOUR` in the last
 * 60 minutes (D9). The advisory lock makes two concurrent requests count one after the other.
 */
export async function claimTestSend(
  tx: CompanyTx,
  input: { readonly memberId: string; readonly reportDate: string; readonly at: Date },
): Promise<string | null> {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtext(${`morning_report_test:${input.memberId}`}))`,
  );
  const since = new Date(input.at.getTime() - 60 * 60_000);
  const [row] = await tx
    .select({ count: sql<number>`count(*)::int` })
    .from(morningReportSends)
    .where(
      and(
        eq(morningReportSends.memberId, input.memberId),
        eq(morningReportSends.kind, 'test'),
        // A test send that failed sent nothing: it does not use up the hour.
        ne(morningReportSends.status, 'failed'),
        gte(morningReportSends.createdAt, since),
      ),
    );
  if ((row?.count ?? 0) >= REPORT_TEST_SENDS_PER_HOUR) return null;
  return claimReportSend(tx, { ...input, kind: 'test' });
}

/**
 * The daily report message that carries a button for `approvalId` on this bot, chat and
 * message (D8): its approval ids, or null when no such report exists.
 */
export async function reportWithApproval(
  tx: CompanyTx,
  where: {
    readonly workerChannelId: string;
    readonly chatId: string;
    readonly messageId: string;
    readonly approvalId: string;
  },
): Promise<{ readonly memberId: string; readonly approvalIds: readonly string[] } | null> {
  const [row] = await tx
    .select({ memberId: morningReportSends.memberId, approvalIds: morningReportSends.approvalIds })
    .from(morningReportSends)
    .where(
      and(
        eq(morningReportSends.kind, 'daily'),
        eq(morningReportSends.workerChannelId, where.workerChannelId),
        eq(morningReportSends.chatId, where.chatId),
        eq(morningReportSends.messageId, where.messageId),
        sql`${where.approvalId}::uuid = any(${morningReportSends.approvalIds})`,
      ),
    );
  return row ?? null;
}

/** Deletes the transaction's company sends older than 400 days (D11); returns the count. */
export async function cleanupMorningReportSends(tx: CompanyTx): Promise<number> {
  const result = await tx.execute<{ deleted: string }>(
    sql`select app.morning_report_cleanup() as deleted`,
  );
  return Number(result.rows[0]?.deleted ?? 0);
}
