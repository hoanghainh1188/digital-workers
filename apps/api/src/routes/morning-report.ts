import {
  buildMorningReport,
  deliverMorningReport,
  isEmptyReport,
  type MorningReportDeps,
  reportUrl,
  telegramReportText,
} from '@dw/channels';
import { actionByKey, summarizePayload } from '@dw/connectors';
import {
  type CompanyTx,
  claimTestSend,
  currentPeriod,
  finishReportSend,
  isReportMinute,
  MORNING_REPORT_DAYS,
  morningReportRecipients,
  readMorningReportSettings,
  reportBots,
  reportMember,
  reportScope,
  saveMorningReportSettings,
  telegramUserOf,
  withCompany,
} from '@dw/db';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  companyOutcome,
  denied,
  fieldError,
  type Outcome,
  ok,
  sendFailure,
} from '../org/outcome.ts';
import type { ZodTypeProvider } from '../plugins/zod.ts';
import { companyContext, sendError } from '../tenancy/index.ts';
import { type FreshActor, workerActor } from '../workers/people.ts';
import type { OrgRouteDeps } from './departments.ts';

/**
 * Morning report settings (change add-payroll-and-morning-report D5, D7; spec morning-report).
 * Each person sets only their own: there is no route to change someone else's.
 */

export type MorningReportRouteDeps = OrgRouteDeps & {
  /** The test send (D9): the same channel and email fallback as the runner's report. */
  readonly morningReport: Omit<MorningReportDeps, 'database' | 'describe'>;
  readonly now?: () => Date;
};

const settingsBody = z.strictObject({
  enabled: z.boolean(),
  sendMinute: z.number().int(),
  days: z.enum(MORNING_REPORT_DAYS),
  telegramWorkerChannelId: z.uuid().nullable(),
});

export function registerMorningReportRoutes(
  app: FastifyInstance,
  deps: MorningReportRouteDeps,
): void {
  const routes = app.withTypeProvider<ZodTypeProvider>();
  const { guards, database } = deps;

  async function run<T>(
    request: FastifyRequest,
    reply: FastifyReply,
    target: { type: string; id: string },
    fn: (tx: CompanyTx, actor: FreshActor) => Promise<Outcome<T>>,
  ) {
    const { member } = companyContext(request);
    const outcome = await companyOutcome(database, member.companyId, async (tx) => {
      const actor = await workerActor(tx, member);
      return actor ? fn(tx, actor) : denied('FORBIDDEN');
    });
    if (!outcome.ok) return sendFailure(request, reply, deps, outcome, target);
    return reply.status(200).send(outcome.value);
  }

  /** The member's settings, the bots they may pick and whether Telegram is linked. */
  async function view(tx: CompanyTx, actor: FreshActor) {
    const scope = reportScope(actor);
    if (!scope) return denied('FORBIDDEN');
    const settings = await readMorningReportSettings(tx, { id: actor.memberId, role: actor.role });
    return ok({
      settings,
      bots: await reportBots(tx, scope),
      telegramLinked: (await telegramUserOf(tx, actor.memberId)) !== null,
    });
  }

  const receive = { preHandler: guards.requirePermission('morning_report.receive') };

  routes.get('/api/me/morning-report', receive, async (request, reply) =>
    run(request, reply, { type: 'action', id: 'morning_report.receive' }, view),
  );

  routes.put(
    '/api/me/morning-report',
    { ...receive, schema: { body: settingsBody } },
    async (request, reply) =>
      run(request, reply, { type: 'action', id: 'morning_report.receive' }, async (tx, actor) => {
        if (!isReportMinute(request.body.sendMinute)) {
          return fieldError('sendMinute', 'invalid_send_minute');
        }
        const saved = await saveMorningReportSettings(
          tx,
          { id: actor.memberId, role: actor.role, departmentId: actor.departmentId },
          request.body,
        );
        if (saved.kind === 'bot_not_allowed') {
          return fieldError('telegramWorkerChannelId', 'bot_not_allowed');
        }
        return view(tx, actor);
      }),
  );

  // Preview (change add-payroll-ui D6): this period's report text as the Telegram message reads,
  // read only — nothing sent, no morning_report_sends row, no test-send quota, no model call.
  routes.get('/api/me/morning-report/preview', receive, async (request, reply) =>
    run(request, reply, { type: 'action', id: 'morning_report.preview' }, async (tx, actor) => {
      const recipient = await reportMember(tx, actor.memberId);
      if (!recipient) return denied('FORBIDDEN');
      const now = deps.now?.() ?? new Date();
      const period = currentPeriod(now, recipient.settings.days);
      const report = await buildMorningReport(tx, {
        member: recipient,
        period,
        now,
        describe: describeApproval,
      });
      const empty = !report || isEmptyReport(report);
      return ok({
        period: { from: period.firstDay, to: period.lastDay },
        empty,
        text:
          report && !empty
            ? telegramReportText(report, reportUrl(deps.morningReport.webOrigin))
            : null,
        approvals: report && !empty ? report.approvals.map((row) => ({ code: row.code })) : [],
      });
    }),
  );

  // Test send (D9): this period's real data, "(gửi thử)", no buttons; 3 per hour per member.
  routes.post('/api/me/morning-report/test', receive, async (request, reply) => {
    const { member } = companyContext(request);
    const now = deps.now?.() ?? new Date();
    const claimed = await withCompany(database, member.companyId, async (tx) => {
      const actor = await workerActor(tx, member);
      const recipient = actor ? await reportMember(tx, actor.memberId) : null;
      if (!recipient) return { kind: 'forbidden' as const };
      const period = currentPeriod(now, recipient.settings.days);
      const sendId = await claimTestSend(tx, {
        memberId: recipient.id,
        reportDate: period.reportDate,
        at: now,
      });
      return sendId
        ? { kind: 'claimed' as const, sendId, member: recipient, period }
        : { kind: 'limited' as const };
    });
    if (claimed.kind === 'forbidden') {
      const refused = denied('FORBIDDEN');
      if (refused.ok) throw new Error('unreachable');
      return sendFailure(request, reply, deps, refused, {
        type: 'action',
        id: 'morning_report.test',
      });
    }
    if (claimed.kind === 'limited') {
      return sendError(reply, 429, 'TOO_MANY_REQUESTS', 'Too many test sends');
    }
    try {
      const delivery = await deliverMorningReport(
        { ...deps.morningReport, database, describe: describeApproval },
        { companyId: member.companyId, ...claimed, now, test: true },
      );
      return reply.status(200).send({ delivery });
    } catch (error) {
      deps.morningReport.logger.warn(
        { companyId: member.companyId, error: error instanceof Error ? error.name : 'unknown' },
        'morning report test send failed',
      );
      // A failed row does not count against the 3 per hour (claimTestSend).
      await withCompany(database, member.companyId, (tx) =>
        finishReportSend(tx, claimed.sendId, { status: 'failed' }),
      ).catch(() => undefined);
      return sendError(reply, 500, 'SEND_FAILED', 'Test send failed');
    }
  });

  routes.get('/api/morning-report/recipients', receive, async (request, reply) =>
    run(request, reply, { type: 'action', id: 'morning_report.recipients' }, async (tx, actor) => {
      // The whole company's list: Owner / Admin only (spec "Ai nhận báo cáo sáng").
      if (actor.role !== 'owner' && actor.role !== 'admin') return denied('FORBIDDEN');
      return ok({ recipients: await morningReportRecipients(tx) });
    }),
  );
}

/** The action's label and summary, as the approval inbox shows them. */
const describeApproval: MorningReportDeps['describe'] = (approval) => ({
  actionLabel: actionByKey(approval.actionKey)?.label ?? approval.actionKey,
  summary: summarizePayload(
    approval.actionKey,
    approval.approvedPayload ?? approval.proposedPayload,
  ),
});
