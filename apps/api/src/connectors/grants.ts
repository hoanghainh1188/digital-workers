import { actorMay, can } from '@dw/core';
import {
  type CompanyTx,
  type GrantLevelValue,
  listWorkerGrants,
  resourceById,
  revokeWorkerGrant,
  setWorkerGrant,
} from '@dw/db';
import { denied, notFound, type Outcome, ok, rejected } from '../org/outcome.ts';
import { workerActor } from '../workers/people.ts';
import { loadWorker } from '../workers/store.ts';

/**
 * A worker's data grants (spec worker-grants, design D5). Everyone who may view the worker
 * sees them; only Owner / Admin (`grant.manage`) change them. A worker outside the actor's
 * scope is a 404, like a worker of another company.
 */

export interface GrantView {
  readonly resourceId: string;
  readonly connectorKey: string;
  readonly title: string;
  readonly level: GrantLevelValue;
  readonly grantedByName: string | null;
  readonly updatedAt: string;
}

export interface GrantList {
  readonly grants: readonly GrantView[];
  readonly canManage: boolean;
}

interface Member {
  readonly memberId: string;
}

export async function workerGrantList(
  tx: CompanyTx,
  member: Member,
  workerId: string,
): Promise<Outcome<GrantList>> {
  const actor = await workerActor(tx, member);
  if (!actor) return denied('FORBIDDEN');
  const worker = await loadWorker(tx, workerId);
  if (!worker || !actorMay(actor, 'worker.view', worker.departmentId)) return notFound;
  const rows = await listWorkerGrants(tx, workerId);
  return ok({
    grants: rows.map((row) => ({
      resourceId: row.resourceId,
      connectorKey: row.connectorKey,
      title: row.title,
      level: row.level,
      grantedByName: row.grantedByName,
      updatedAt: row.updatedAt.toISOString(),
    })),
    canManage: can(actor.role, 'grant.manage') !== false,
  });
}

export async function putWorkerGrant(
  tx: CompanyTx,
  member: Member,
  input: {
    readonly workerId: string;
    readonly resourceId: string;
    readonly level: GrantLevelValue;
  },
): Promise<
  Outcome<{ readonly level: GrantLevelValue; readonly previous: GrantLevelValue | null }>
> {
  const worker = await loadWorker(tx, input.workerId);
  if (!worker) return notFound;
  if (worker.status === 'offboarded') return rejected(409, 'WORKER_OFFBOARDED');
  if (!(await resourceById(tx, input.resourceId))) return notFound;
  const previous = await setWorkerGrant(tx, { ...input, actorMemberId: member.memberId });
  return ok({ level: input.level, previous });
}

export async function deleteWorkerGrant(
  tx: CompanyTx,
  member: Member,
  input: { readonly workerId: string; readonly resourceId: string },
): Promise<Outcome<null>> {
  const worker = await loadWorker(tx, input.workerId);
  if (!worker) return notFound;
  const revoked = await revokeWorkerGrant(tx, { ...input, actorMemberId: member.memberId });
  return revoked ? ok(null) : notFound;
}
