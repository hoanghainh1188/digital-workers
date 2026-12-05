import { and, eq, inArray, sql } from 'drizzle-orm';
import { revokeAllWorkerGrants } from './connectors.ts';
import type { ChannelQueue } from './queue.ts';
import { disableWorkerSchedules } from './schedules.ts';
import { chatGroups, workerChannels } from './schema/channels.ts';
import { workers, workerTesters } from './schema/workers.ts';
import { suspendScriptSkillsOnActivation } from './skills.ts';
import type { CompanyTx } from './tenancy.ts';

export type WorkerStatusValue = (typeof workers.$inferSelect)['status'];

/**
 * What the worker runtime may do with a worker right now (design D8). Changes 5, 6 and 8
 * call this instead of reading columns, so the "only `active` takes real work" rule lives
 * in one place (CLAUDE.md).
 */
export type WorkerRuntimeState = {
  readonly status: WorkerStatusValue;
  /** Telegram / Zalo / schedules: only an active worker takes work from real channels. */
  readonly acceptsRealChannels: boolean;
  /**
   * Who may give it work in web chat: the testers on probation, whoever is assigned
   * (decided by later changes) when active, nobody otherwise.
   */
  readonly acceptsWebChatFrom: readonly string[] | 'assigned';
  /** Fixed reply instead of work, for suspended and offboarded workers. */
  readonly autoReply: 'suspended' | 'offboarded' | null;
  readonly monthlyBudgetVnd: number;
};

/** Runtime state of `workerId` in the transaction's company, or null when not found. */
export async function workerRuntimeState(
  tx: CompanyTx,
  workerId: string,
): Promise<WorkerRuntimeState | null> {
  const [row] = await tx
    .select({ status: workers.status, monthlyBudgetVnd: workers.monthlyBudgetVnd })
    .from(workers)
    .where(eq(workers.id, workerId));
  if (!row) return null;
  const testers =
    row.status === 'probation'
      ? await tx
          .select({ memberId: workerTesters.memberId })
          .from(workerTesters)
          .where(eq(workerTesters.workerId, workerId))
      : [];
  return {
    status: row.status,
    acceptsRealChannels: row.status === 'active',
    acceptsWebChatFrom:
      row.status === 'active' ? 'assigned' : testers.map((tester) => tester.memberId).sort(),
    autoReply: row.status === 'suspended' || row.status === 'offboarded' ? row.status : null,
    monthlyBudgetVnd: row.monthlyBudgetVnd,
  };
}

/**
 * Runs inside the transaction that makes a worker active (design D3): script skills
 * are suspended until review exists (change add-skill-library, D8).
 */
export async function onWorkerActivated(
  tx: CompanyTx,
  workerId: string,
  actorMemberId: string | null,
): Promise<void> {
  await suspendScriptSkillsOnActivation(tx, workerId, actorMemberId);
}

/**
 * Runs inside the transaction that offboards a worker. Change 6: its bots leave every group
 * (design D11): the groups are `left` at once, so nothing more is handled there, and a
 * leave job per group is enqueued in this transaction (retried if Telegram fails). The bot
 * keeps answering "… đã nghỉ việc." 1:1 until it is disconnected. Change 8 stops its
 * schedules; change 9 revokes every connector grant (FR-02-06, 0.2 #213).
 */
export async function onWorkerOffboarded(
  tx: CompanyTx,
  workerId: string,
  channels?: ChannelQueue,
  actorMemberId: string | null = null,
): Promise<void> {
  await revokeAllWorkerGrants(tx, workerId, actorMemberId);
  // Offboarding stops the worker's schedules for good (change add-schedules, FR-02-06).
  await disableWorkerSchedules(tx, workerId);
  const left = await tx
    .update(chatGroups)
    .set({ status: 'left', leftReason: 'offboarded', updatedAt: sql`now()` })
    .where(
      and(
        inArray(chatGroups.status, ['pending', 'registered']),
        inArray(
          chatGroups.workerChannelId,
          tx
            .select({ id: workerChannels.id })
            .from(workerChannels)
            .where(eq(workerChannels.workerId, workerId)),
        ),
      ),
    )
    .returning({ id: chatGroups.id, companyId: chatGroups.companyId });
  for (const group of left) {
    await channels?.send(
      { kind: 'leave_group', companyId: group.companyId, groupId: group.id },
      { tx },
    );
  }
}
