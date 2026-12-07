import {
  type DescribeApproval,
  deliverMorningReport,
  type MorningReportDeps,
  type ReportDelivery,
} from '@dw/channels';
import { describeError } from '@dw/core';
import {
  type CompanyTx,
  claimReportSend,
  cleanupMorningReportSends,
  type Database,
  dueReport,
  enabledReportMembers,
  morningReportCompanies,
  type ReportMember,
  type ReportPeriod,
  withCompany,
} from '@dw/db';
import { approvalAction, summaryOf } from './approval-view.ts';
import type { LoopLogger } from './runtime/loop.ts';

/**
 * Morning reports in the runner (change add-payroll-and-morning-report D5, D7, D11): the
 * half-hourly tick that claims and sends due reports, and the daily cleanup. Clocks come from
 * the caller so tests set the time. Nothing here calls a model or touches credit.
 */

export interface MorningReportJobDeps extends Omit<MorningReportDeps, 'describe' | 'logger'> {
  readonly database: Pick<Database, 'db' | 'pool'>;
  readonly logger: LoopLogger;
}

export interface MorningReportJobs {
  /** Sends every due report once; returns how each claimed report ended (for tests and logs). */
  readonly tick: (now: Date) => Promise<readonly ReportDelivery[]>;
  readonly cleanup: () => Promise<void>;
}

/** The action's label and summary, as the approval inbox shows them. */
export const describeApproval: DescribeApproval = (approval) => ({
  actionLabel: approvalAction(approval)?.label ?? approval.actionKey,
  summary: summaryOf(approval),
});

export function createMorningReportJobs(deps: MorningReportJobDeps): MorningReportJobs {
  const sender: MorningReportDeps = { ...deps, describe: describeApproval };

  async function tick(now: Date): Promise<readonly ReportDelivery[]> {
    const results: ReportDelivery[] = [];
    for (const companyId of await morningReportCompanies(deps.database)) {
      try {
        const claimed = await withCompany(deps.database, companyId, (tx) => claimDue(tx, now));
        for (const item of claimed) {
          results.push(await sendOne(companyId, item, now));
        }
      } catch (error) {
        // One company's failure must not stop the others.
        deps.logger.error({ companyId, error: describeError(error) }, 'morning report tick failed');
      }
    }
    return results;
  }

  /** Due recipients of the transaction's company, each claimed once per day (D5). */
  async function claimDue(
    tx: CompanyTx,
    now: Date,
  ): Promise<Array<{ sendId: string; member: ReportMember; period: ReportPeriod }>> {
    const claimed = [];
    for (const member of await enabledReportMembers(tx)) {
      const period = dueReport(now, member.settings);
      if (!period) continue;
      const sendId = await claimReportSend(tx, {
        memberId: member.id,
        kind: 'daily',
        reportDate: period.reportDate,
        at: now,
      });
      if (sendId) claimed.push({ sendId, member, period });
    }
    return claimed;
  }

  async function sendOne(
    companyId: string,
    item: { sendId: string; member: ReportMember; period: ReportPeriod },
    now: Date,
  ): Promise<ReportDelivery> {
    try {
      return await deliverMorningReport(sender, { companyId, ...item, now, test: false });
    } catch (error) {
      // The row stays `claimed`: the report is not sent again that day (exactly once, D5).
      deps.logger.error(
        { companyId, memberId: item.member.id, error: describeError(error) },
        'morning report send failed',
      );
      return 'failed';
    }
  }

  async function cleanup(): Promise<void> {
    let deleted = 0;
    for (const companyId of await morningReportCompanies(deps.database)) {
      deleted += await withCompany(deps.database, companyId, cleanupMorningReportSends);
    }
    deps.logger.info({ deleted }, 'morning report cleanup done');
  }

  return Object.freeze({ tick, cleanup });
}
