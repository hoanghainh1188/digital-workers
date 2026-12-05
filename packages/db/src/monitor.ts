import { sql } from 'drizzle-orm';
import type { Database } from './client.ts';
import { workerActivityDaily } from './schema/reviews.ts';
import type { CompanyTx } from './tenancy.ts';

/**
 * Activity counters and the company list of the monitor job (change add-review-and-scanner
 * D12). Days are Vietnam days, computed by PostgreSQL.
 */

export const VN_TODAY = sql`(now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date`;

export type ActivityCounter = 'connectorCalls' | 'strangerMessages';

/** `+1` on today's counter of a worker, in the caller's transaction. */
export async function bumpActivity(
  tx: CompanyTx,
  workerId: string,
  counter: ActivityCounter,
): Promise<void> {
  const column =
    counter === 'connectorCalls'
      ? workerActivityDaily.connectorCalls
      : workerActivityDaily.strangerMessages;
  await tx
    .insert(workerActivityDaily)
    .values({
      companyId: sql`app.current_company_id()`,
      workerId,
      day: sql`${VN_TODAY}`,
      [counter]: 1,
    })
    .onConflictDoUpdate({
      target: [
        workerActivityDaily.companyId,
        workerActivityDaily.workerId,
        workerActivityDaily.day,
      ],
      set: { [counter]: sql`${column} + 1` },
    });
}

/** Companies with at least one official worker, ids only (SECURITY DEFINER, D12). */
export async function monitorCompanies(app: Database): Promise<string[]> {
  const { rows } = await app.pool.query<{ company_id: string }>(
    'select company_id from app.monitor_companies()',
  );
  return rows.map((row) => row.company_id);
}
