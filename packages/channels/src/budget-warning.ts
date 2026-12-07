import { workerMonthSpend } from '@dw/billing';
import {
  type CompanyTx,
  costEntries,
  memberProfiles,
  tasks,
  workerBudgetWarnings,
  workers,
} from '@dw/db';
import { eq, sql } from '@dw/db/drizzle';
import { type Mailer, workerBudgetWarningTemplate } from '@dw/mail';
import type { AlertLogger } from './budget-alert.ts';
import { vnMonthKey } from './intake.ts';

/** Share of the monthly budget that triggers the warning (0.2 #267, design D4). */
export const BUDGET_WARNING_PERCENT = 80;

/** A new "80% ngân sách" warning, recorded in the Task's final transaction. */
export interface BudgetWarning {
  readonly companyId: string;
  readonly workerId: string;
  readonly workerName: string;
  readonly spendVnd: number;
  readonly budgetVnd: number;
  readonly percent: number;
  /** The worker's active manager; null when there is none (log only). */
  readonly manager: { readonly name: string; readonly email: string } | null;
}

/**
 * Called in the transaction that ended a Task (design D4): when the Task cost something and
 * the worker's month now reaches 80% of a non-zero budget, records the warning for the
 * Vietnam month. The primary key makes it once per (worker, month), also when two Tasks end
 * at the same time or the budget is raised later. Null when nothing new is to be sent.
 */
export async function noteBudgetWarning(
  tx: CompanyTx,
  companyId: string,
  taskId: string,
  at: Date,
): Promise<BudgetWarning | null> {
  const [row] = await tx
    .select({
      workerId: workers.id,
      workerName: workers.name,
      budgetVnd: workers.monthlyBudgetVnd,
      managerMemberId: workers.managerMemberId,
      charged: sql<boolean>`exists (
        select 1 from ${costEntries}
         where ${costEntries.taskId} = ${tasks.id} and ${costEntries.chargeMicroVnd} > 0)`,
    })
    .from(tasks)
    .innerJoin(workers, eq(workers.id, tasks.workerId))
    .where(eq(tasks.id, taskId));
  if (!row?.charged || row.budgetVnd <= 0) return null;
  const spendVnd = await workerMonthSpend(tx, row.workerId, at);
  if (spendVnd * 100 < row.budgetVnd * BUDGET_WARNING_PERCENT) return null;
  const inserted = await tx
    .insert(workerBudgetWarnings)
    .values({ companyId, workerId: row.workerId, month: vnMonthKey(at) })
    .onConflictDoNothing()
    .returning({ month: workerBudgetWarnings.month });
  if (inserted.length === 0) return null;
  const [manager] = row.managerMemberId
    ? await tx
        .select({
          name: memberProfiles.name,
          email: memberProfiles.email,
          status: memberProfiles.status,
        })
        .from(memberProfiles)
        .where(eq(memberProfiles.id, row.managerMemberId))
    : [];
  return {
    companyId,
    workerId: row.workerId,
    workerName: row.workerName,
    spendVnd,
    budgetVnd: row.budgetVnd,
    percent: Math.floor((spendVnd * 100) / row.budgetVnd),
    manager: manager?.status === 'active' ? { name: manager.name, email: manager.email } : null,
  };
}

/** Sends a recorded warning after commit (design D4); a failure is logged without addresses. */
export function createBudgetWarner(deps: {
  readonly mailer: Pick<Mailer, 'send'>;
  readonly webOrigin: string;
  readonly logger: AlertLogger;
}): (warning: BudgetWarning) => Promise<void> {
  return async (warning) => {
    const where = { companyId: warning.companyId, workerId: warning.workerId };
    if (!warning.manager) {
      deps.logger.warn(where, 'budget warning skipped: no manager');
      return;
    }
    await deps.mailer
      .send({
        to: warning.manager.email,
        ...workerBudgetWarningTemplate({
          name: warning.manager.name,
          workerName: warning.workerName,
          spendVnd: warning.spendVnd,
          budgetVnd: warning.budgetVnd,
          percent: warning.percent,
          url: `${deps.webOrigin}/workers/${warning.workerId}`,
        }),
      })
      .catch((error: unknown) =>
        deps.logger.error(
          { ...where, error: error instanceof Error ? error.name : 'unknown' },
          'budget warning email failed',
        ),
      );
  };
}
