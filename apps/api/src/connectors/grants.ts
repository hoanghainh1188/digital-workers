import { GRANT_RANK } from '@dw/connectors';
import { actorMay, can } from '@dw/core';
import {
  type CompanyTx,
  connectorConnections,
  connectorResources,
  type GrantLevelValue,
  listWorkerGrants,
  type ReviewRow,
  resourceById,
  reviews,
  revokeWorkerGrant,
  setWorkerGrant,
  workerGrants,
} from '@dw/db';
import { and, eq } from '@dw/db/drizzle';
import { denied, notFound, type Outcome, ok, rejected } from '../org/outcome.ts';
import { scanGrantReview } from '../reviews/scope.ts';
import {
  decideDirect,
  openReview,
  pendingGate,
  type ReviewGate,
  supersede,
} from '../reviews/service.ts';
import { type FreshActor, workerActor } from '../workers/people.ts';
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

/** A raise waiting for its review: the worker still has the old level (D2). */
export interface PendingRaiseView {
  readonly resourceId: string;
  readonly title: string;
  readonly fromLevel: GrantLevelValue | null;
  readonly toLevel: GrantLevelValue;
  readonly reviewId: string;
}

export interface GrantList {
  readonly grants: readonly GrantView[];
  readonly pendingRaises: readonly PendingRaiseView[];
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
  const raises = await tx
    .select({ review: reviews, title: connectorResources.title })
    .from(reviews)
    .innerJoin(connectorResources, eq(connectorResources.id, reviews.resourceId))
    .where(
      and(
        eq(reviews.workerId, workerId),
        eq(reviews.kind, 'grant_raise'),
        eq(reviews.status, 'pending'),
      ),
    );
  return ok({
    pendingRaises: raises.flatMap(({ review, title }) => {
      const subject = review.subject as {
        fromLevel?: GrantLevelValue | null;
        toLevel?: GrantLevelValue;
      };
      return review.resourceId && subject.toLevel
        ? [
            {
              resourceId: review.resourceId,
              title,
              fromLevel: subject.fromLevel ?? null,
              toLevel: subject.toLevel,
              reviewId: review.id,
            },
          ]
        : [];
    }),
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

const ACTIVE_LIKE: ReadonlySet<string> = new Set(['active', 'suspended']);

async function currentLevel(
  tx: CompanyTx,
  workerId: string,
  resourceId: string,
): Promise<GrantLevelValue | null> {
  const [row] = await tx
    .select({ level: workerGrants.level })
    .from(workerGrants)
    .where(and(eq(workerGrants.workerId, workerId), eq(workerGrants.resourceId, resourceId)))
    .for('update');
  return row?.level ?? null;
}

async function connectorOf(tx: CompanyTx, connectionId: string): Promise<string | null> {
  const [row] = await tx
    .select({ key: connectorConnections.connectorKey })
    .from(connectorConnections)
    .where(eq(connectorConnections.id, connectionId));
  return row?.key ?? null;
}

const rank = (level: GrantLevelValue | null): number => (level ? GRANT_RANK[level] : -1);

/**
 * PUT /api/workers/:id/grants/:resourceId. A raise for an active / suspended worker is a
 * `grant_raise` review: quick approval when not high, else 202 and the old level stays (D7).
 * A lower or equal level takes effect at once and ends a pending raise (D8).
 */
export async function putWorkerGrant(
  tx: CompanyTx,
  member: Member,
  input: {
    readonly workerId: string;
    readonly resourceId: string;
    readonly level: GrantLevelValue;
  },
): Promise<
  Outcome<
    { readonly level: GrantLevelValue; readonly previous: GrantLevelValue | null } | ReviewGate
  >
> {
  const actor = await workerActor(tx, member);
  if (!actor) return denied('FORBIDDEN');
  const worker = await loadWorker(tx, input.workerId, 'update');
  if (!worker) return notFound;
  if (worker.status === 'offboarded') return rejected(409, 'WORKER_OFFBOARDED');
  const resource = await resourceById(tx, input.resourceId);
  if (!resource) return notFound;
  const previous = await currentLevel(tx, input.workerId, input.resourceId);
  const target = {
    kind: 'grant_raise' as const,
    workerId: input.workerId,
    resourceId: input.resourceId,
  };
  await supersede(tx, actor.memberId, [target]);
  if (!ACTIVE_LIKE.has(worker.status) || rank(input.level) <= rank(previous)) {
    await setWorkerGrant(tx, { ...input, actorMemberId: member.memberId });
    return ok({ level: input.level, previous });
  }
  const connector = await connectorOf(tx, resource.connectionId);
  if (!connector) return notFound;
  const scan = await scanGrantReview(tx, worker, {
    resourceId: input.resourceId,
    connector,
    level: input.level,
  });
  const review = await openReview(tx, actor, {
    ...target,
    subject: { fromLevel: previous, toLevel: input.level, connector },
    scan,
  });
  const outcome = await decideDirect(tx, actor, review);
  if (!outcome.ok) return outcome;
  return outcome.value === 'approved'
    ? ok({ level: input.level, previous })
    : ok(pendingGate(review));
}

/** The approval of a `grant_raise` review: the level is still `fromLevel` (D6). */
export async function applyGrantRaise(
  tx: CompanyTx,
  actor: FreshActor,
  review: ReviewRow,
): Promise<Outcome<null>> {
  const { fromLevel, toLevel } = review.subject;
  if (!review.workerId || !review.resourceId || !toLevel) return notFound;
  const worker = await loadWorker(tx, review.workerId, 'update');
  if (!worker) return notFound;
  if (worker.status === 'offboarded') return rejected(409, 'review_superseded');
  const level = await currentLevel(tx, review.workerId, review.resourceId);
  if (level !== (fromLevel ?? null)) return rejected(409, 'review_superseded');
  await setWorkerGrant(tx, {
    workerId: review.workerId,
    resourceId: review.resourceId,
    level: toLevel,
    actorMemberId: actor.memberId,
  });
  return ok(null);
}

/** DELETE /api/workers/:id/grants/:resourceId — at once, and a pending raise ends (D8). */
export async function deleteWorkerGrant(
  tx: CompanyTx,
  member: Member,
  input: { readonly workerId: string; readonly resourceId: string },
): Promise<Outcome<null>> {
  const worker = await loadWorker(tx, input.workerId, 'update');
  if (!worker) return notFound;
  await supersede(tx, member.memberId, [
    { kind: 'grant_raise', workerId: input.workerId, resourceId: input.resourceId },
  ]);
  const revoked = await revokeWorkerGrant(tx, { ...input, actorMemberId: member.memberId });
  return revoked ? ok(null) : notFound;
}
