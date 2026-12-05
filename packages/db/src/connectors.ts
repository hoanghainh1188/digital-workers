import { randomUUID } from 'node:crypto';
import { and, asc, count, eq, sql } from 'drizzle-orm';
import {
  connectorConnections,
  connectorIdentities,
  connectorResources,
  grantDenials,
  workerGrants,
} from './schema/connectors.ts';
import { memberProfiles } from './schema/tenancy.ts';
import { type CompanyTx, recordAudit } from './tenancy.ts';

/**
 * Connector connections, registered files and worker grants (change
 * add-connector-google-sheets, design D2, D4, D6, D8). Every function runs inside
 * `withCompany`, so RLS keeps each company to its own rows. Sealing / opening credentials is
 * the caller's job (packages/crypto); this module only stores the ciphertext.
 */

export type GrantLevelValue = (typeof workerGrants.$inferSelect)['level'];
export type ConnectorStatusValue = (typeof connectorConnections.$inferSelect)['status'];

const LEVEL_RANK: Readonly<Record<GrantLevelValue, number>> = { read: 1, draft: 2, write: 3 };

/** True when `have` covers `need` (levels are cumulative, 0.2 #209). */
export function levelCovers(have: GrantLevelValue, need: GrantLevelValue): boolean {
  return LEVEL_RANK[have] >= LEVEL_RANK[need];
}

export interface ConnectionRow {
  readonly id: string;
  readonly connectorKey: string;
  readonly status: ConnectorStatusValue;
  readonly credentialsSealed: string;
  readonly publicInfo: Readonly<Record<string, string>>;
  readonly checkedAt: Date;
  readonly updatedAt: Date;
}

const connectionColumns = {
  id: connectorConnections.id,
  connectorKey: connectorConnections.connectorKey,
  status: connectorConnections.status,
  credentialsSealed: connectorConnections.credentialsSealed,
  publicInfo: connectorConnections.publicInfo,
  checkedAt: connectorConnections.checkedAt,
  updatedAt: connectorConnections.updatedAt,
};

/** The company's connection for `connectorKey`, or null. */
export async function connectionFor(
  tx: CompanyTx,
  connectorKey: string,
  options: { readonly lock?: boolean } = {},
): Promise<ConnectionRow | null> {
  const query = tx
    .select(connectionColumns)
    .from(connectorConnections)
    .where(eq(connectorConnections.connectorKey, connectorKey));
  const [row] = options.lock ? await query.for('update') : await query;
  return row ?? null;
}

export async function connectionById(
  tx: CompanyTx,
  connectionId: string,
): Promise<ConnectionRow | null> {
  const [row] = await tx
    .select(connectionColumns)
    .from(connectorConnections)
    .where(eq(connectorConnections.id, connectionId));
  return row ?? null;
}

/**
 * Ties an outside identity (a service account email) to the transaction's company for good
 * (design D2, 0.2 #207). `taken`: another company connected it first. The platform-wide
 * primary key holds even for rows RLS hides, so two companies saving at once cannot both win.
 */
export async function claimConnectorIdentity(
  tx: CompanyTx,
  connectorKey: string,
  identity: string,
): Promise<'ours' | 'taken'> {
  const normalized = identity.trim().toLowerCase();
  await tx
    .insert(connectorIdentities)
    .values({ connectorKey, identity: normalized, companyId: sql`app.current_company_id()` })
    .onConflictDoNothing();
  const [row] = await tx
    .select({ companyId: connectorIdentities.companyId })
    .from(connectorIdentities)
    .where(
      and(
        eq(connectorIdentities.connectorKey, connectorKey),
        eq(connectorIdentities.identity, normalized),
      ),
    );
  return row ? 'ours' : 'taken';
}

export interface SaveConnectionInput {
  readonly connectorKey: string;
  readonly actorMemberId: string;
  readonly publicInfo: Readonly<Record<string, string>>;
  /** Seals the credentials for the row's id (AAD `connector:<id>`). */
  readonly seal: (connectionId: string) => string;
}

/**
 * Creates the company's connection, or replaces the credentials of the existing one keeping
 * its id (files and grants stay, spec "Kết nối thứ hai"). Status goes back to active.
 */
export async function saveConnection(
  tx: CompanyTx,
  input: SaveConnectionInput,
): Promise<{ readonly id: string; readonly replaced: boolean }> {
  const existing = await connectionFor(tx, input.connectorKey, { lock: true });
  if (existing) {
    await tx
      .update(connectorConnections)
      .set({
        credentialsSealed: input.seal(existing.id),
        publicInfo: { ...input.publicInfo },
        status: 'active',
        updatedBy: input.actorMemberId,
        checkedAt: sql`now()`,
        updatedAt: sql`now()`,
      })
      .where(eq(connectorConnections.id, existing.id));
    return { id: existing.id, replaced: true };
  }
  const id = randomUUID();
  await tx.insert(connectorConnections).values({
    id,
    companyId: sql`app.current_company_id()`,
    connectorKey: input.connectorKey,
    credentialsSealed: input.seal(id),
    publicInfo: { ...input.publicInfo },
    createdBy: input.actorMemberId,
    updatedBy: input.actorMemberId,
  });
  return { id, replaced: false };
}

/** After a check: active again, or needs_check (Google refused the credentials). */
export async function setConnectionStatus(
  tx: CompanyTx,
  connectionId: string,
  status: ConnectorStatusValue,
): Promise<void> {
  await tx
    .update(connectorConnections)
    .set({ status, checkedAt: sql`now()`, updatedAt: sql`now()` })
    .where(eq(connectorConnections.id, connectionId));
}

/**
 * Removes the connection with its files and every grant on them (cascade). The identity row
 * stays (design D2). Returns how many files / grants went, or null when there was none.
 */
export async function deleteConnection(
  tx: CompanyTx,
  connectorKey: string,
): Promise<{ readonly id: string; readonly files: number; readonly grants: number } | null> {
  const existing = await connectionFor(tx, connectorKey, { lock: true });
  if (!existing) return null;
  const counts = await connectionCounts(tx, existing.id);
  await tx.delete(connectorConnections).where(eq(connectorConnections.id, existing.id));
  return { id: existing.id, ...counts };
}

/** Files and grants under a connection (shown before "Gỡ kết nối"). */
export async function connectionCounts(
  tx: CompanyTx,
  connectionId: string,
): Promise<{ readonly files: number; readonly grants: number }> {
  const [files] = await tx
    .select({ n: count() })
    .from(connectorResources)
    .where(eq(connectorResources.connectionId, connectionId));
  const [grants] = await tx
    .select({ n: count() })
    .from(workerGrants)
    .innerJoin(connectorResources, eq(connectorResources.id, workerGrants.resourceId))
    .where(eq(connectorResources.connectionId, connectionId));
  return { files: files?.n ?? 0, grants: grants?.n ?? 0 };
}

export interface ResourceRow {
  readonly id: string;
  readonly connectionId: string;
  readonly externalId: string;
  readonly title: string;
  /** Form resources only (email filter); null for link resources. */
  readonly config: unknown;
  readonly addedByName: string | null;
  readonly createdAt: Date;
  readonly grantCount: number;
}

/** Files of a connection, oldest first, with how many workers hold a grant on each. */
export async function listResources(
  tx: CompanyTx,
  connectionId: string,
): Promise<readonly ResourceRow[]> {
  const grantCount = tx
    .select({ resourceId: workerGrants.resourceId, n: count().as('n') })
    .from(workerGrants)
    .groupBy(workerGrants.resourceId)
    .as('grant_count');
  const rows = await tx
    .select({
      id: connectorResources.id,
      connectionId: connectorResources.connectionId,
      externalId: connectorResources.externalId,
      title: connectorResources.title,
      config: connectorResources.config,
      addedByName: memberProfiles.name,
      createdAt: connectorResources.createdAt,
      grantCount: sql<number>`coalesce(${grantCount.n}, 0)::int`,
    })
    .from(connectorResources)
    .leftJoin(memberProfiles, eq(memberProfiles.id, connectorResources.addedBy))
    .leftJoin(grantCount, eq(grantCount.resourceId, connectorResources.id))
    .where(eq(connectorResources.connectionId, connectionId))
    .orderBy(asc(connectorResources.createdAt), asc(connectorResources.id));
  return rows;
}

export async function resourceById(
  tx: CompanyTx,
  resourceId: string,
): Promise<{
  readonly id: string;
  readonly connectionId: string;
  readonly externalId: string;
  readonly title: string;
} | null> {
  const [row] = await tx
    .select({
      id: connectorResources.id,
      connectionId: connectorResources.connectionId,
      externalId: connectorResources.externalId,
      title: connectorResources.title,
    })
    .from(connectorResources)
    .where(eq(connectorResources.id, resourceId));
  return row ?? null;
}

/**
 * Registers a file (already opened with the company's credentials). An already registered
 * file only gets its title refreshed. Returns the row id.
 */
export async function addResource(
  tx: CompanyTx,
  input: {
    readonly connectionId: string;
    readonly externalId: string;
    readonly title: string;
    /** Form resources (email filter); omitted for link resources. */
    readonly config?: unknown;
    readonly actorMemberId: string;
  },
): Promise<{ readonly id: string; readonly created: boolean }> {
  const [inserted] = await tx
    .insert(connectorResources)
    .values({
      companyId: sql`app.current_company_id()`,
      connectionId: input.connectionId,
      externalId: input.externalId,
      title: input.title,
      config: input.config ?? null,
      addedBy: input.actorMemberId,
    })
    .onConflictDoNothing()
    .returning({ id: connectorResources.id });
  if (inserted) return { id: inserted.id, created: true };
  const [existing] = await tx
    .update(connectorResources)
    .set({ title: input.title })
    .where(
      and(
        eq(connectorResources.connectionId, input.connectionId),
        eq(connectorResources.externalId, input.externalId),
      ),
    )
    .returning({ id: connectorResources.id });
  if (!existing) throw new Error('resource neither inserted nor found');
  return { id: existing.id, created: false };
}

/** Removes a file and its grants. False when the id is not the company's. */
export async function deleteResource(tx: CompanyTx, resourceId: string): Promise<boolean> {
  const removed = await tx
    .delete(connectorResources)
    .where(eq(connectorResources.id, resourceId))
    .returning({ id: connectorResources.id });
  return removed.length > 0;
}

export interface WorkerGrantRow {
  readonly resourceId: string;
  readonly connectorKey: string;
  readonly externalId: string;
  readonly title: string;
  readonly config: unknown;
  readonly level: GrantLevelValue;
  readonly grantedByName: string | null;
  readonly updatedAt: Date;
}

/** A worker's grants with their files, by file title. */
export async function listWorkerGrants(
  tx: CompanyTx,
  workerId: string,
): Promise<readonly WorkerGrantRow[]> {
  return tx
    .select({
      resourceId: workerGrants.resourceId,
      connectorKey: connectorConnections.connectorKey,
      externalId: connectorResources.externalId,
      title: connectorResources.title,
      config: connectorResources.config,
      level: workerGrants.level,
      grantedByName: memberProfiles.name,
      updatedAt: workerGrants.updatedAt,
    })
    .from(workerGrants)
    .innerJoin(connectorResources, eq(connectorResources.id, workerGrants.resourceId))
    .innerJoin(connectorConnections, eq(connectorConnections.id, connectorResources.connectionId))
    .leftJoin(memberProfiles, eq(memberProfiles.id, workerGrants.grantedBy))
    .where(eq(workerGrants.workerId, workerId))
    .orderBy(asc(connectorResources.title), asc(workerGrants.resourceId));
}

/**
 * Sets a worker's level on a file and records `grant.changed` (old / new level, no file
 * name). Returns the old level (null when there was none).
 */
export async function setWorkerGrant(
  tx: CompanyTx,
  input: {
    readonly workerId: string;
    readonly resourceId: string;
    readonly level: GrantLevelValue;
    readonly actorMemberId: string;
  },
): Promise<GrantLevelValue | null> {
  const [old] = await tx
    .select({ level: workerGrants.level })
    .from(workerGrants)
    .where(
      and(eq(workerGrants.workerId, input.workerId), eq(workerGrants.resourceId, input.resourceId)),
    )
    .for('update');
  await tx
    .insert(workerGrants)
    .values({
      companyId: sql`app.current_company_id()`,
      workerId: input.workerId,
      resourceId: input.resourceId,
      level: input.level,
      grantedBy: input.actorMemberId,
    })
    .onConflictDoUpdate({
      target: [workerGrants.workerId, workerGrants.resourceId],
      set: { level: input.level, grantedBy: input.actorMemberId, updatedAt: sql`now()` },
    });
  await recordAudit(tx, {
    actorMemberId: input.actorMemberId,
    action: 'grant.changed',
    targetType: 'worker',
    targetId: input.workerId,
    fields: [`from:${old?.level ?? 'none'}`, `to:${input.level}`],
  });
  return old?.level ?? null;
}

/** Revokes one grant (audit `grant.changed` to none). False when there was none. */
export async function revokeWorkerGrant(
  tx: CompanyTx,
  input: { readonly workerId: string; readonly resourceId: string; readonly actorMemberId: string },
): Promise<boolean> {
  const [removed] = await tx
    .delete(workerGrants)
    .where(
      and(eq(workerGrants.workerId, input.workerId), eq(workerGrants.resourceId, input.resourceId)),
    )
    .returning({ level: workerGrants.level });
  if (!removed) return false;
  await recordAudit(tx, {
    actorMemberId: input.actorMemberId,
    action: 'grant.changed',
    targetType: 'worker',
    targetId: input.workerId,
    fields: [`from:${removed.level}`, 'to:none'],
  });
  return true;
}

/**
 * Offboarding revokes every grant in the same transaction (FR-02-06, 0.2 #213). Returns how
 * many went; records `grant.revoked_all` when any did.
 */
export async function revokeAllWorkerGrants(
  tx: CompanyTx,
  workerId: string,
  actorMemberId: string | null,
): Promise<number> {
  const removed = await tx
    .delete(workerGrants)
    .where(eq(workerGrants.workerId, workerId))
    .returning({ id: workerGrants.id });
  if (removed.length > 0) {
    await recordAudit(tx, {
      actorMemberId,
      action: 'grant.revoked_all',
      targetType: 'worker',
      targetId: workerId,
      fields: [`count:${removed.length}`],
    });
  }
  return removed.length;
}

export type GrantDenial = 'no_grant' | 'level' | 'connection';

export type ResolvedGrant =
  | {
      readonly ok: true;
      readonly resource: {
        readonly id: string;
        readonly externalId: string;
        readonly title: string;
        /** Stored config of a form resource (email filter), read in the same query (D5). */
        readonly config: unknown;
      };
      readonly level: GrantLevelValue;
      readonly connection: ConnectionRow;
    }
  | { readonly ok: false; readonly denied: GrantDenial; readonly have: GrantLevelValue | null };

/**
 * The one permission check before every connector call and before running an approved
 * connector action (design D6, D9). Reads the database in the caller's transaction, never
 * the tool list shown to the model. A file of another company is invisible under RLS and so
 * reads as `no_grant`, like a file the worker has no grant on.
 */
export async function resolveGrant(
  tx: CompanyTx,
  input: {
    readonly workerId: string;
    readonly resourceId: string;
    readonly connectorKey: string;
    readonly level: GrantLevelValue;
  },
): Promise<ResolvedGrant> {
  const [row] = await tx
    .select({
      level: workerGrants.level,
      resourceId: connectorResources.id,
      externalId: connectorResources.externalId,
      title: connectorResources.title,
      config: connectorResources.config,
      connectionId: connectorConnections.id,
    })
    .from(workerGrants)
    .innerJoin(connectorResources, eq(connectorResources.id, workerGrants.resourceId))
    .innerJoin(connectorConnections, eq(connectorConnections.id, connectorResources.connectionId))
    .where(
      and(
        eq(workerGrants.workerId, input.workerId),
        eq(workerGrants.resourceId, input.resourceId),
        eq(connectorConnections.connectorKey, input.connectorKey),
      ),
    );
  if (!row) return { ok: false, denied: 'no_grant', have: null };
  if (!levelCovers(row.level, input.level)) return { ok: false, denied: 'level', have: row.level };
  const connection = await connectionById(tx, row.connectionId);
  if (!connection) return { ok: false, denied: 'connection', have: row.level };
  return {
    ok: true,
    resource: {
      id: row.resourceId,
      externalId: row.externalId,
      title: row.title,
      config: row.config ?? null,
    },
    level: row.level,
    connection,
  };
}

/** Grants a worker holds on one connector's files (to build its tool list, design D6). */
export async function workerConnectorGrants(
  tx: CompanyTx,
  workerId: string,
): Promise<readonly { readonly connectorKey: string; readonly level: GrantLevelValue }[]> {
  return tx
    .select({ connectorKey: connectorConnections.connectorKey, level: workerGrants.level })
    .from(workerGrants)
    .innerJoin(connectorResources, eq(connectorResources.id, workerGrants.resourceId))
    .innerJoin(connectorConnections, eq(connectorConnections.id, connectorResources.connectionId))
    .where(eq(workerGrants.workerId, workerId));
}

/**
 * Records a Task stopped for lack of a grant (design D8). `notified`: another notice already
 * covers it (scheduled Tasks), so the grant job sends nothing. Idempotent per Task.
 */
export async function recordGrantDenial(
  tx: CompanyTx,
  input: { readonly taskId: string; readonly tool: string; readonly notified: boolean },
): Promise<boolean> {
  const inserted = await tx
    .insert(grantDenials)
    .values({
      companyId: sql`app.current_company_id()`,
      taskId: input.taskId,
      tool: input.tool,
      notifiedAt: input.notified ? sql`now()` : null,
    })
    .onConflictDoNothing()
    .returning({ taskId: grantDenials.taskId });
  return inserted.length > 0;
}

/**
 * Claims the "tell the manager" of a denial: true once per Task (design D8), so a re-run
 * job never sends twice.
 */
export async function claimGrantDenialNotice(
  tx: CompanyTx,
  taskId: string,
): Promise<{ readonly tool: string } | null> {
  const [row] = await tx
    .update(grantDenials)
    .set({ notifiedAt: sql`now()` })
    .where(and(eq(grantDenials.taskId, taskId), sql`${grantDenials.notifiedAt} IS NULL`))
    .returning({ tool: grantDenials.tool });
  return row ?? null;
}
