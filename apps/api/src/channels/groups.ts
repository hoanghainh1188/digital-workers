import {
  chatGroups,
  type Database,
  recordAudit,
  withCompany,
  workerChannels,
  workers,
} from '@dw/db';
import { and, desc, eq, ne, sql } from '@dw/db/drizzle';
import type { ChannelQueue } from '@dw/db/queue';

/**
 * Groups a worker's bot was added to (change add-channel-telegram design D6). Only Owner /
 * Admin decide (route guard `channel.connect`); rejecting or unregistering makes the bot leave,
 * through a job enqueued in the same transaction.
 */

export interface GroupDeps {
  readonly database: Pick<Database, 'db'>;
  readonly channels: ChannelQueue;
}

export interface GroupView {
  readonly id: string;
  readonly title: string;
  readonly status: 'pending' | 'registered' | 'rejected' | 'left';
  readonly leftReason: string | null;
  readonly createdAt: string;
  readonly decidedAt: string | null;
}

export type GroupAction = 'register' | 'reject' | 'unregister';

export type GroupResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly status: 404; readonly code: 'NOT_FOUND' }
  | { readonly ok: false; readonly status: 409; readonly code: 'GROUP_STATE' };

interface Actor {
  readonly companyId: string;
  readonly memberId: string;
}

const toView = (row: typeof chatGroups.$inferSelect): GroupView => ({
  id: row.id,
  title: row.title,
  status: row.status,
  leftReason: row.leftReason,
  createdAt: row.createdAt.toISOString(),
  decidedAt: row.decidedAt?.toISOString() ?? null,
});

export async function listGroups(
  deps: Pick<GroupDeps, 'database'>,
  actor: Actor,
  workerId: string,
): Promise<GroupResult<GroupView[]>> {
  return withCompany(deps.database, actor.companyId, async (tx) => {
    const [worker] = await tx
      .select({ id: workers.id })
      .from(workers)
      .where(eq(workers.id, workerId));
    if (!worker) return { ok: false, status: 404, code: 'NOT_FOUND' };
    const rows = await tx
      .select({ group: chatGroups })
      .from(chatGroups)
      .innerJoin(workerChannels, eq(workerChannels.id, chatGroups.workerChannelId))
      .where(
        and(
          eq(workerChannels.workerId, workerId),
          eq(workerChannels.kind, 'telegram'),
          ne(workerChannels.status, 'disconnected'),
        ),
      )
      .orderBy(desc(chatGroups.createdAt));
    return { ok: true, value: rows.map((row) => toView(row.group)) };
  });
}

const NEXT: Readonly<Record<GroupAction, { from: GroupView['status']; to: GroupView['status'] }>> =
  {
    register: { from: 'pending', to: 'registered' },
    reject: { from: 'pending', to: 'rejected' },
    unregister: { from: 'registered', to: 'left' },
  };

export async function decideGroup(
  deps: GroupDeps,
  actor: Actor,
  input: { readonly workerId: string; readonly groupId: string; readonly action: GroupAction },
): Promise<GroupResult<GroupView>> {
  return withCompany(deps.database, actor.companyId, async (tx) => {
    const [found] = await tx
      .select({ group: chatGroups })
      .from(chatGroups)
      .innerJoin(workerChannels, eq(workerChannels.id, chatGroups.workerChannelId))
      .where(
        and(
          eq(chatGroups.id, input.groupId),
          eq(workerChannels.workerId, input.workerId),
          ne(workerChannels.status, 'disconnected'),
        ),
      );
    if (!found) return { ok: false, status: 404, code: 'NOT_FOUND' };
    const step = NEXT[input.action];
    const [row] = await tx
      .update(chatGroups)
      .set({
        status: step.to,
        leftReason: step.to === 'left' ? 'unregistered' : null,
        decidedByMemberId: actor.memberId,
        decidedAt: sql`now()`,
        updatedAt: sql`now()`,
      })
      // Conditional: two Admins deciding at once cannot both win.
      .where(and(eq(chatGroups.id, input.groupId), eq(chatGroups.status, step.from)))
      .returning();
    if (!row) return { ok: false, status: 409, code: 'GROUP_STATE' };
    if (input.action !== 'register') {
      await deps.channels.send(
        { kind: 'leave_group', companyId: actor.companyId, groupId: row.id },
        { tx },
      );
    }
    await recordAudit(tx, {
      actorMemberId: actor.memberId,
      action: `chat_group.${input.action === 'register' ? 'registered' : input.action === 'reject' ? 'rejected' : 'unregistered'}`,
      targetType: 'chat_group',
      targetId: row.id,
    });
    return { ok: true, value: toView(row) };
  });
}
