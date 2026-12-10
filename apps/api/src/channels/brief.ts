import { actorMay } from '@dw/core';
import { type Database, withCompany, workerChannels } from '@dw/db';
import { and, eq, ne } from '@dw/db/drizzle';
import { workerActor } from '../workers/people.ts';
import { loadWorker } from '../workers/store.ts';

/**
 * The read-only view of a worker's chat bots for anyone who may see the worker (change
 * add-channel-telegram-ui D1, 0.2 #324): status, name and username only. The key list is
 * fixed so nothing else (token, connected time, groups, error codes) can leak through it.
 */

export interface ChannelBrief {
  readonly status: 'pending' | 'active' | 'error';
  readonly botName: string;
  readonly botUsername: string;
}

export interface ChannelBriefs {
  readonly telegram: ChannelBrief | null;
  readonly zalo: ChannelBrief | null;
}

export async function viewChannelBriefs(
  database: Pick<Database, 'db'>,
  member: { readonly companyId: string; readonly memberId: string },
  workerId: string,
): Promise<ChannelBriefs | null> {
  return withCompany(database, member.companyId, async (tx) => {
    const actor = await workerActor(tx, member);
    const worker = await loadWorker(tx, workerId);
    if (!actor || !worker || !actorMay(actor, 'worker.view', worker.departmentId)) return null;
    const rows = await tx
      .select({
        kind: workerChannels.kind,
        status: workerChannels.status,
        botName: workerChannels.botName,
        botUsername: workerChannels.botUsername,
      })
      .from(workerChannels)
      .where(and(eq(workerChannels.workerId, workerId), ne(workerChannels.status, 'disconnected')));
    const brief = (kind: 'telegram' | 'zalo'): ChannelBrief | null => {
      const row = rows.find((r) => r.kind === kind);
      if (!row || row.status === 'disconnected') return null;
      return { status: row.status, botName: row.botName, botUsername: row.botUsername };
    };
    return { telegram: brief('telegram'), zalo: brief('zalo') };
  });
}
