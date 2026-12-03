import { canChatWith } from '@dw/core';
import {
  type CompanyTx,
  chatConversations,
  departments,
  memberProfiles,
  members,
  taskMessages,
  workers,
  workerTesters,
} from '@dw/db';
import { and, asc, eq, inArray, ne, sql } from '@dw/db/drizzle';
import { z } from 'zod';

const lastMessage = z.strictObject({
  content: z.string(),
  role: z.enum(['user', 'worker', 'notice', 'approval']),
  createdAt: z.string(),
});

export const chatWorkersResponse = z.strictObject({
  workers: z.array(
    z.strictObject({
      id: z.uuid(),
      name: z.string(),
      avatarColor: z.number().int(),
      status: z.enum(['probation', 'active', 'suspended']),
      departmentId: z.uuid(),
      departmentName: z.string(),
      managerName: z.string().nullable(),
      lastMessage: lastMessage.nullable(),
    }),
  ),
  /** Owner / Admin only: probation workers they are not testing yet (0.2 #121). */
  probationHints: z.array(z.strictObject({ id: z.uuid(), name: z.string() })),
});

export type ChatWorkersResponse = z.infer<typeof chatWorkersResponse>;
type RosterWorker = ChatWorkersResponse['workers'][number];

/**
 * GET /api/chat/workers (change 5b, design D1): the workers the caller may chat with, with
 * what the roster shows. `lastMessage` comes only from the caller's own open web
 * conversation — never another person's (RLS keeps other companies out).
 */
export async function chatWorkers(tx: CompanyTx, memberId: string): Promise<ChatWorkersResponse> {
  const [me] = await tx
    .select({ role: members.role, departmentId: members.departmentId })
    .from(members)
    .where(eq(members.id, memberId));
  if (!me) return { workers: [], probationHints: [] };
  const rows = await tx
    .select({
      id: workers.id,
      name: workers.name,
      avatarColor: workers.avatarColor,
      status: workers.status,
      departmentId: workers.departmentId,
      departmentName: departments.name,
      managerName: memberProfiles.name,
    })
    .from(workers)
    .innerJoin(departments, eq(departments.id, workers.departmentId))
    .leftJoin(memberProfiles, eq(memberProfiles.id, workers.managerMemberId))
    .where(and(ne(workers.status, 'draft'), ne(workers.status, 'offboarded')))
    .orderBy(asc(workers.name));
  const ids = rows.map((row) => row.id);
  const testers = ids.length
    ? await tx
        .select({ workerId: workerTesters.workerId, memberId: workerTesters.memberId })
        .from(workerTesters)
        .where(inArray(workerTesters.workerId, ids))
    : [];
  const testersOf = (workerId: string) =>
    testers.filter((t) => t.workerId === workerId).map((t) => t.memberId);
  const actor = { memberId, role: me.role, departmentId: me.departmentId };
  const allowed = rows.filter((row) => canChatWith(actor, row, testersOf(row.id)) === 'ok');
  const last = await lastMessages(
    tx,
    memberId,
    allowed.map((row) => row.id),
  );

  const list: RosterWorker[] = allowed.map((row) => ({
    id: row.id,
    name: row.name,
    avatarColor: row.avatarColor,
    status: row.status as RosterWorker['status'],
    departmentId: row.departmentId,
    departmentName: row.departmentName,
    managerName: row.managerName ?? null,
    lastMessage: last.get(row.id) ?? null,
  }));
  const ownerAdmin = me.role === 'owner' || me.role === 'admin';
  const probationHints = ownerAdmin
    ? rows
        .filter((row) => row.status === 'probation' && !testersOf(row.id).includes(memberId))
        .map((row) => ({ id: row.id, name: row.name }))
    : [];
  return { workers: sortRoster(list), probationHints };
}

/** Newest message of the caller's open web conversation with each worker. */
async function lastMessages(
  tx: CompanyTx,
  memberId: string,
  workerIds: readonly string[],
): Promise<Map<string, NonNullable<RosterWorker['lastMessage']>>> {
  if (workerIds.length === 0) return new Map();
  const rows = await tx
    .selectDistinctOn([chatConversations.workerId], {
      workerId: chatConversations.workerId,
      content: taskMessages.content,
      role: taskMessages.role,
      createdAt: taskMessages.createdAt,
    })
    .from(chatConversations)
    .innerJoin(taskMessages, eq(taskMessages.conversationId, chatConversations.id))
    .where(
      and(
        eq(chatConversations.memberId, memberId),
        eq(chatConversations.kind, 'web'),
        eq(chatConversations.status, 'open'),
        inArray(chatConversations.workerId, [...workerIds]),
      ),
    )
    .orderBy(chatConversations.workerId, sql`${taskMessages.seq} desc`);
  return new Map(
    rows.map((row) => [
      row.workerId,
      { content: row.content, role: row.role, createdAt: row.createdAt.toISOString() },
    ]),
  );
}

/** `lastMessage.createdAt DESC NULLS LAST, name ASC` (design D1). */
export function sortRoster<T extends Pick<RosterWorker, 'name' | 'lastMessage'>>(
  list: readonly T[],
): T[] {
  return [...list].sort((a, b) => {
    const at = a.lastMessage?.createdAt ?? '';
    const bt = b.lastMessage?.createdAt ?? '';
    if (at !== bt) return at === '' ? 1 : bt === '' ? -1 : bt.localeCompare(at);
    return a.name.localeCompare(b.name, 'vi');
  });
}
