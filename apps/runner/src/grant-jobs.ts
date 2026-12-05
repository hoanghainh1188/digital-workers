import type { ChannelAdapter } from '@dw/channels';
import { connectorTool } from '@dw/connectors';
import { GRANT_LEVEL_TEXTS, GRANT_NOTICE } from '@dw/core/connectors';
import {
  activeTelegramChannel,
  type CompanyTx,
  claimGrantDenialNotice,
  type Database,
  directConversationFor,
  memberProfiles,
  taskById,
  withCompany,
  workers,
} from '@dw/db';
import { eq } from '@dw/db/drizzle';
import type { GrantNotifyJob } from '@dw/db/queue';
import { type Mailer, permissionDeniedTemplate } from '@dw/mail';
import type { LoopLogger } from './runtime/loop.ts';

/**
 * `grant.notify` (change add-connector-google-sheets D8): the worker's manager hears once that
 * a Task stopped for lack of a data grant — on Telegram privately when the worker can (same
 * rule as the schedule notice), by email otherwise. Never the file name, never a value.
 */

export interface GrantJobDeps {
  readonly database: Pick<Database, 'db'>;
  readonly channels?: { readonly telegram?: ChannelAdapter };
  readonly mailer: Pick<Mailer, 'send'>;
  readonly webOrigin: string;
  readonly logger: LoopLogger;
}

export function createGrantJobs(deps: GrantJobDeps) {
  const inCompany = <T>(companyId: string, fn: (tx: CompanyTx) => Promise<T>) =>
    withCompany(deps.database, companyId, fn);

  async function notify(job: GrantNotifyJob): Promise<void> {
    const plan = await inCompany(job.companyId, async (tx) => {
      const task = await taskById(tx, job.taskId);
      if (!task) return null;
      const [worker] = await tx
        .select({ name: workers.name, status: workers.status, manager: workers.managerMemberId })
        .from(workers)
        .where(eq(workers.id, task.workerId));
      if (!worker?.manager) {
        deps.logger.warn({ taskId: job.taskId }, 'grant notice: worker has no manager');
        return null;
      }
      const [manager] = await tx
        .select({ name: memberProfiles.name, email: memberProfiles.email })
        .from(memberProfiles)
        .where(eq(memberProfiles.id, worker.manager));
      // Claimed before sending: a retried job never tells the manager twice (D8).
      const denial = manager ? await claimGrantDenialNotice(tx, job.taskId) : null;
      if (!manager || !denial) return null;
      const channel =
        worker.status === 'active' ? await activeTelegramChannel(tx, task.workerId) : null;
      const direct = channel
        ? await directConversationFor(tx, {
            companyId: job.companyId,
            workerId: task.workerId,
            memberId: worker.manager,
            workerChannelId: channel.id,
          })
        : null;
      return { workerId: task.workerId, worker, manager, denial, direct };
    });
    if (!plan) return;

    const found = connectorTool(plan.denial.tool);
    const lead = GRANT_NOTICE.denied(
      plan.worker.name,
      found?.connector.label ?? '',
      GRANT_LEVEL_TEXTS[found?.tool.level ?? 'read'],
    );
    const url = `${deps.webOrigin}/workers/${plan.workerId}?tab=grants`;
    if (plan.direct && deps.channels?.telegram) {
      const sent = await deps.channels.telegram.send(
        {
          kind: 'telegram',
          companyId: job.companyId,
          workerId: plan.workerId,
          chatExternalId: plan.direct,
        },
        { text: GRANT_NOTICE.telegram(lead, url), role: 'notice', taskId: null },
      );
      if (sent.delivered !== false) return;
    }
    await deps.mailer.send({
      to: plan.manager.email,
      ...permissionDeniedTemplate({
        name: plan.manager.name,
        workerName: plan.worker.name,
        lead,
        url,
      }),
    });
  }

  return { notify };
}
