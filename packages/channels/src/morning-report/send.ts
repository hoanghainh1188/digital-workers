import {
  type CompanyTx,
  type Database,
  finishReportSend,
  type ReportMember,
  type ReportPeriod,
  reportBots,
  reportScope,
  telegramUserOf,
  withCompany,
} from '@dw/db';
import type { Mailer } from '@dw/mail';
import { reportKeyboard } from '../approval-buttons.ts';
import type { TelegramChannel } from '../telegram.ts';
import { buildMorningReport, type DescribeApproval, isEmptyReport } from './build.ts';
import { emailReport, telegramReportText } from './render.ts';

/**
 * Builds and delivers one claimed morning report (change add-payroll-and-morning-report D6–D9):
 * a private message through the bot the recipient picked, or email when Telegram cannot be
 * used. The runner's tick and the api's test send share it. No model is called.
 */

export interface ReportLogger {
  readonly warn: (fields: Record<string, unknown>, message: string) => void;
}

export interface MorningReportDeps {
  readonly database: Pick<Database, 'db'>;
  readonly telegram?: Pick<TelegramChannel, 'sendNotice'>;
  readonly mailer: Pick<Mailer, 'send'>;
  readonly webOrigin: string;
  readonly describe: DescribeApproval;
  readonly logger: ReportLogger;
}

export type ReportDelivery = 'sent_telegram' | 'sent_email' | 'empty' | 'failed';

export interface ClaimedReport {
  readonly companyId: string;
  readonly sendId: string;
  readonly member: ReportMember;
  readonly period: ReportPeriod;
  readonly now: Date;
  /** A test send (D9): "(gửi thử)", no buttons, sent even when there is nothing to report. */
  readonly test: boolean;
}

/** The web page the report links to. */
export const reportUrl = (webOrigin: string): string => `${webOrigin}/payroll`;

export async function deliverMorningReport(
  deps: MorningReportDeps,
  claimed: ClaimedReport,
): Promise<ReportDelivery> {
  const { companyId, sendId, member } = claimed;
  const inCompany = <T>(fn: (tx: CompanyTx) => Promise<T>) =>
    withCompany(deps.database, companyId, fn);
  const plan = await inCompany(async (tx) => {
    const report = await buildMorningReport(tx, {
      member,
      period: claimed.period,
      now: claimed.now,
      describe: deps.describe,
      test: claimed.test,
    });
    if (!report || (!claimed.test && isEmptyReport(report))) {
      await finishReportSend(tx, sendId, { status: 'empty' });
      return null;
    }
    return { report, telegram: await telegramTarget(tx, member) };
  });
  if (!plan) return 'empty';
  const url = reportUrl(deps.webOrigin);

  if (plan.telegram && deps.telegram) {
    const approvalIds = claimed.test ? [] : plan.report.approvals.map((row) => row.id);
    const outcome = await deps.telegram.sendNotice({
      companyId,
      workerChannelId: plan.telegram.workerChannelId,
      chatId: plan.telegram.chatId,
      text: telegramReportText(plan.report, url),
      ...(approvalIds.length > 0
        ? {
            keyboard: reportKeyboard(
              plan.report.approvals.map((row) => ({
                approvalId: row.id,
                code: row.code,
                state: 'decide' as const,
              })),
            ),
          }
        : {}),
    });
    if (outcome.kind === 'delivered') {
      const target = plan.telegram;
      const finish = () =>
        inCompany((tx) =>
          finishReportSend(tx, sendId, {
            status: 'sent_telegram',
            telegram: { ...target, messageId: outcome.messageId, approvalIds },
          }),
        );
      // The message is out: without this row its buttons decide nothing (D8), so try twice.
      await finish().catch(async (error: unknown) => {
        deps.logger.warn(
          {
            companyId,
            memberId: member.id,
            error: error instanceof Error ? error.name : 'unknown',
          },
          'morning report send not recorded, retrying',
        );
        await finish();
      });
      return 'sent_telegram';
    }
    // 403 (never messaged the bot), revoked token, network: email this time (D7).
    deps.logger.warn(
      { companyId, memberId: member.id, error: outcome.error },
      'morning report telegram failed, sending email',
    );
  }

  try {
    await deps.mailer.send({ to: member.email, ...emailReport(plan.report, url) });
  } catch (error) {
    deps.logger.warn(
      { companyId, memberId: member.id, error: error instanceof Error ? error.name : 'unknown' },
      'morning report email failed',
    );
    await inCompany((tx) => finishReportSend(tx, sendId, { status: 'failed' }));
    return 'failed';
  }
  await inCompany((tx) => finishReportSend(tx, sendId, { status: 'sent_email' }));
  return 'sent_email';
}

/**
 * The bot and private chat of the report, or null for email: the picked bot must still be an
 * active bot of a Chính thức worker in the scope, and the member must have linked Telegram.
 */
async function telegramTarget(
  tx: CompanyTx,
  member: ReportMember,
): Promise<{ readonly workerChannelId: string; readonly chatId: string } | null> {
  const picked = member.settings.telegramWorkerChannelId;
  const scope = reportScope(member);
  if (!picked || !scope) return null;
  const bots = await reportBots(tx, scope);
  if (!bots.some((bot) => bot.workerChannelId === picked)) return null;
  const chatId = await telegramUserOf(tx, member.id);
  return chatId ? { workerChannelId: picked, chatId } : null;
}
