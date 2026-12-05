import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  addResource,
  auditEvents,
  claimConnectorIdentity,
  claimGrantDenialNotice,
  connectorConnections,
  connectorIdentities,
  connectorResources,
  createDatabase,
  type Database,
  deleteConnection,
  deleteResource,
  listResources,
  listWorkerGrants,
  onWorkerOffboarded,
  recordGrantDenial,
  resolveGrant,
  revokeWorkerGrant,
  saveConnection,
  setWorkerGrant,
  withCompany,
  workerGrants,
} from '../src/index.ts';
import { migrationsFolder, runMigrations } from '../src/migrate.ts';
import { addMember, addWorker, seedTenant, type TenantFixture } from './fixtures.ts';
import { startTestPostgres, type TestPostgres } from './pg.ts';

const KEY = 'google_sheets';

async function dbError(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    const { message, cause } = error as { message: string; cause?: { message?: string } };
    return `${message} ${cause?.message ?? ''}`;
  }
  throw new Error('expected the database to reject the statement');
}

interface World extends TenantFixture {
  readonly adminId: string;
  readonly workerId: string;
  readonly connectionId: string;
  readonly fileId: string;
}

describe('connectors in the database (add-connector-google-sheets tasks 2.1, 2.2)', () => {
  let pgTest: TestPostgres;
  let folder: string;
  let app: Database;
  let a: World;
  let b: World;

  async function world(label: string): Promise<World> {
    const tenant = await seedTenant(app, label);
    const adminId = await addMember(app, tenant, 'admin');
    const workerId = await addWorker(app, tenant, { name: `Mai ${label}` });
    return withCompany(app, tenant.companyId, async (tx) => {
      await claimConnectorIdentity(tx, KEY, `sa-${label}@p.iam.gserviceaccount.com`);
      const { id: connectionId } = await saveConnection(tx, {
        connectorKey: KEY,
        actorMemberId: adminId,
        publicInfo: { serviceAccountEmail: `sa-${label}@p.iam.gserviceaccount.com` },
        seal: (id) => `v1.sealed-for-${id}`,
      });
      const { id: fileId } = await addResource(tx, {
        connectionId,
        externalId: `sheet-${label}`,
        title: `Đơn hàng ${label}`,
        actorMemberId: adminId,
      });
      return { ...tenant, adminId, workerId, connectionId, fileId };
    });
  }

  beforeAll(async () => {
    pgTest = await startTestPostgres({ migrate: false });
    // Task 2.1: the schema of `main` (0000–0013) first, then 0014 on top.
    folder = await mkdtemp(join(tmpdir(), 'dw-migrations-'));
    await cp(migrationsFolder, folder, { recursive: true });
    const journalPath = join(folder, 'meta', '_journal.json');
    const journal = JSON.parse(await readFile(journalPath, 'utf8'));
    const full = structuredClone(journal);
    journal.entries = journal.entries.filter((entry: { idx: number }) => entry.idx <= 13);
    await writeFile(journalPath, JSON.stringify(journal));
    await runMigrations(pgTest.ownerUrl, folder);
    app = createDatabase(pgTest.appUrl, { max: 8 });
    await writeFile(journalPath, JSON.stringify(full));
    await runMigrations(pgTest.ownerUrl, folder);
    a = await world('a');
    b = await world('b');
  });

  afterAll(async () => {
    await rm(folder, { recursive: true, force: true });
    await app?.close();
    await pgTest?.stop();
  });

  describe('2.1 migration 0014', () => {
    it('accepts permission_denied as a stop reason and still the old ones', async () => {
      const reasons = await withCompany(app, a.companyId, async (tx) => {
        const result = await tx.execute<{ ok: boolean }>(sql`
          select pg_get_constraintdef(oid) like '%permission_denied%approval_expired%'
              or pg_get_constraintdef(oid) like '%approval_expired%permission_denied%' as ok
            from pg_constraint where conname = 'tasks_stop_reason_known'`);
        return result.rows;
      });
      expect(reasons[0]?.ok).toBe(true);
    });

    it('company A never sees or changes B’s connections, files or grants', async () => {
      await withCompany(app, b.companyId, (tx) =>
        setWorkerGrant(tx, {
          workerId: b.workerId,
          resourceId: b.fileId,
          level: 'read',
          actorMemberId: b.adminId,
        }),
      );
      const seen = await withCompany(app, a.companyId, async (tx) => ({
        connections: await tx
          .select({ id: connectorConnections.id })
          .from(connectorConnections)
          .where(eq(connectorConnections.id, b.connectionId)),
        files: await tx
          .select({ id: connectorResources.id })
          .from(connectorResources)
          .where(eq(connectorResources.id, b.fileId)),
        grants: await tx
          .select({ id: workerGrants.id })
          .from(workerGrants)
          .where(eq(workerGrants.workerId, b.workerId)),
        identities: await tx
          .select({ identity: connectorIdentities.identity })
          .from(connectorIdentities)
          .where(eq(connectorIdentities.companyId, b.companyId)),
        removed: await deleteResource(tx, b.fileId),
      }));
      expect(seen).toEqual({
        connections: [],
        files: [],
        grants: [],
        identities: [],
        removed: false,
      });
      const still = await withCompany(app, b.companyId, (tx) => listWorkerGrants(tx, b.workerId));
      expect(still).toHaveLength(1);
    });

    it('a grant cannot point at another company’s file (composite key)', async () => {
      const error = await dbError(
        withCompany(app, a.companyId, (tx) =>
          tx.insert(workerGrants).values({
            companyId: a.companyId,
            workerId: a.workerId,
            resourceId: b.fileId,
            level: 'write',
            grantedBy: a.adminId,
          }),
        ),
      );
      expect(error).toMatch(/worker_grants_company_resource_fk/);
    });

    it('a service account stays with its first company (D2)', async () => {
      const email = 'sa-a@p.iam.gserviceaccount.com';
      const forB = await withCompany(app, b.companyId, (tx) =>
        claimConnectorIdentity(tx, KEY, email.toUpperCase()),
      );
      expect(forB).toBe('taken');
      const forA = await withCompany(app, a.companyId, (tx) =>
        claimConnectorIdentity(tx, KEY, email),
      );
      expect(forA).toBe('ours');
      // B wrote no row of its own for it.
      const bRows = await withCompany(app, b.companyId, (tx) =>
        tx
          .select({ identity: connectorIdentities.identity })
          .from(connectorIdentities)
          .where(eq(connectorIdentities.identity, email)),
      );
      expect(bRows).toEqual([]);
    });

    it('identities are never updated or deleted by the app role', async () => {
      const update = await dbError(
        withCompany(app, a.companyId, (tx) =>
          tx.update(connectorIdentities).set({ identity: 'x@y.z' }),
        ),
      );
      expect(update).toMatch(/permission denied/);
      const remove = await dbError(
        withCompany(app, a.companyId, (tx) => tx.delete(connectorIdentities)),
      );
      expect(remove).toMatch(/permission denied/);
    });
  });

  describe('2.2 queries', () => {
    it('resolveGrant: level covers, too low, other company, removed connection', async () => {
      const c = await world('c');
      const resolve = (resourceId: string, level: 'read' | 'draft' | 'write') =>
        withCompany(app, c.companyId, (tx) =>
          resolveGrant(tx, { workerId: c.workerId, resourceId, connectorKey: KEY, level }),
        );
      expect(await resolve(c.fileId, 'read')).toMatchObject({ ok: false, denied: 'no_grant' });
      await withCompany(app, c.companyId, (tx) =>
        setWorkerGrant(tx, {
          workerId: c.workerId,
          resourceId: c.fileId,
          level: 'read',
          actorMemberId: c.adminId,
        }),
      );
      expect(await resolve(c.fileId, 'read')).toMatchObject({
        ok: true,
        level: 'read',
        resource: { id: c.fileId, externalId: 'sheet-c', title: 'Đơn hàng c' },
      });
      expect(await resolve(c.fileId, 'write')).toEqual({
        ok: false,
        denied: 'level',
        have: 'read',
      });
      expect(await resolve(a.fileId, 'read')).toMatchObject({ ok: false, denied: 'no_grant' });

      const removed = await withCompany(app, c.companyId, (tx) => deleteConnection(tx, KEY));
      expect(removed).toMatchObject({ files: 1, grants: 1 });
      expect(await resolve(c.fileId, 'read')).toMatchObject({ ok: false, denied: 'no_grant' });
      // The identity stays with c after disconnecting.
      const again = await withCompany(app, b.companyId, (tx) =>
        claimConnectorIdentity(tx, KEY, 'sa-c@p.iam.gserviceaccount.com'),
      );
      expect(again).toBe('taken');
      const back = await withCompany(app, c.companyId, (tx) =>
        claimConnectorIdentity(tx, KEY, 'sa-c@p.iam.gserviceaccount.com'),
      );
      expect(back).toBe('ours');
    });

    it('replacing the credentials keeps the id, files and grants', async () => {
      const d = await world('d');
      await withCompany(app, d.companyId, (tx) =>
        setWorkerGrant(tx, {
          workerId: d.workerId,
          resourceId: d.fileId,
          level: 'draft',
          actorMemberId: d.adminId,
        }),
      );
      const saved = await withCompany(app, d.companyId, (tx) =>
        saveConnection(tx, {
          connectorKey: KEY,
          actorMemberId: d.adminId,
          publicInfo: { serviceAccountEmail: 'sa-d@p.iam.gserviceaccount.com' },
          seal: (id) => `v1.new-for-${id}`,
        }),
      );
      expect(saved).toEqual({ id: d.connectionId, replaced: true });
      const files = await withCompany(app, d.companyId, (tx) => listResources(tx, d.connectionId));
      expect(files).toMatchObject([{ id: d.fileId, title: 'Đơn hàng d', grantCount: 1 }]);
    });

    it('grant changes are audited with old / new level and no file name', async () => {
      const e = await world('e');
      await withCompany(app, e.companyId, async (tx) => {
        await setWorkerGrant(tx, {
          workerId: e.workerId,
          resourceId: e.fileId,
          level: 'read',
          actorMemberId: e.adminId,
        });
        await setWorkerGrant(tx, {
          workerId: e.workerId,
          resourceId: e.fileId,
          level: 'write',
          actorMemberId: e.adminId,
        });
        await revokeWorkerGrant(tx, {
          workerId: e.workerId,
          resourceId: e.fileId,
          actorMemberId: e.adminId,
        });
      });
      const events = await withCompany(app, e.companyId, (tx) =>
        tx
          .select({ action: auditEvents.action, fields: auditEvents.fields })
          .from(auditEvents)
          .where(eq(auditEvents.action, 'grant.changed'))
          .orderBy(auditEvents.createdAt, auditEvents.id),
      );
      // One transaction: same created_at, so compare without order.
      expect(events.map((event) => event.fields?.join(' '))).toEqual(
        expect.arrayContaining(['from:none to:read', 'from:read to:write', 'from:write to:none']),
      );
      expect(events).toHaveLength(3);
      expect(JSON.stringify(events)).not.toContain('Đơn hàng');
    });

    it('offboarding revokes every grant in the same transaction', async () => {
      const f = await world('f');
      await withCompany(app, f.companyId, async (tx) => {
        await setWorkerGrant(tx, {
          workerId: f.workerId,
          resourceId: f.fileId,
          level: 'write',
          actorMemberId: f.adminId,
        });
        await onWorkerOffboarded(tx, f.workerId, undefined, f.adminId);
      });
      const left = await withCompany(app, f.companyId, (tx) => listWorkerGrants(tx, f.workerId));
      expect(left).toEqual([]);
      const [event] = await withCompany(app, f.companyId, (tx) =>
        tx
          .select({ fields: auditEvents.fields })
          .from(auditEvents)
          .where(eq(auditEvents.action, 'grant.revoked_all')),
      );
      expect(event?.fields).toEqual(['count:1']);
    });

    it('a denial is told once per Task', async () => {
      const g = await world('g');
      const taskId = await withCompany(app, g.companyId, async (tx) => {
        const result = await tx.execute<{ id: string }>(sql`
          with conv as (insert into chat_conversations (company_id, worker_id, member_id)
                          values (${g.companyId}::uuid, ${g.workerId}::uuid, ${g.adminId}::uuid) returning id)
          insert into tasks (company_id, worker_id, conversation_id, requested_by_member_id, source)
            select ${g.companyId}::uuid, ${g.workerId}::uuid, conv.id, ${g.adminId}::uuid, 'web' from conv
            returning id`);
        return result.rows[0]?.id ?? '';
      });
      const first = await withCompany(app, g.companyId, (tx) =>
        recordGrantDenial(tx, { taskId, tool: 'sheets_update_cells', notified: false }),
      );
      const second = await withCompany(app, g.companyId, (tx) =>
        recordGrantDenial(tx, { taskId, tool: 'sheets_update_cells', notified: false }),
      );
      expect([first, second]).toEqual([true, false]);
      const claims = [
        await withCompany(app, g.companyId, (tx) => claimGrantDenialNotice(tx, taskId)),
        await withCompany(app, g.companyId, (tx) => claimGrantDenialNotice(tx, taskId)),
      ];
      expect(claims).toEqual([{ tool: 'sheets_update_cells' }, null]);
    });
  });
});
