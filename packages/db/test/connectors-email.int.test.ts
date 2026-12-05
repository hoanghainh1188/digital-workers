import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  addResource,
  claimConnectorIdentity,
  connectorResources,
  createDatabase,
  type Database,
  deleteResource,
  listResources,
  listWorkerGrants,
  resolveGrant,
  saveConnection,
  setWorkerGrant,
  withCompany,
} from '../src/index.ts';
import { migrationsFolder, runMigrations } from '../src/migrate.ts';
import { addMember, addWorker, seedTenant, type TenantFixture } from './fixtures.ts';
import { startTestPostgres, type TestPostgres } from './pg.ts';

/**
 * Email filters are form resources: their `config` lives in `connector_resources.config`
 * (change add-connector-email tasks 2.1, 2.2).
 */

const KEY = 'email';

interface World extends TenantFixture {
  readonly adminId: string;
  readonly workerId: string;
  readonly connectionId: string;
  readonly filterId: string;
}

const filterOf = (label: string) => ({ folder: 'INBOX', senders: [`@khach-${label}.vn`] });

describe('email filters in the database (add-connector-email tasks 2.1, 2.2)', () => {
  let pgTest: TestPostgres;
  let folder: string;
  let app: Database;
  let a: World;
  let b: World;
  let oldRow: {
    readonly companyId: string;
    readonly connectionId: string;
    readonly resourceId: string;
  };

  async function world(label: string): Promise<World> {
    const tenant = await seedTenant(app, label);
    const adminId = await addMember(app, tenant, 'admin');
    const workerId = await addWorker(app, tenant, { name: `Mai ${label}` });
    return withCompany(app, tenant.companyId, async (tx) => {
      await claimConnectorIdentity(tx, KEY, `banhang@congty-${label}.vn`);
      const { id: connectionId } = await saveConnection(tx, {
        connectorKey: KEY,
        actorMemberId: adminId,
        publicInfo: { address: `banhang@congty-${label}.vn` },
        seal: (id) => `v1.sealed-for-${id}`,
      });
      const { id: filterId } = await addResource(tx, {
        connectionId,
        externalId: `filter-${label}`,
        title: `Thư khách ${label}`,
        actorMemberId: adminId,
        config: filterOf(label),
      });
      return { ...tenant, adminId, workerId, connectionId, filterId };
    });
  }

  beforeAll(async () => {
    pgTest = await startTestPostgres({ migrate: false });
    // Task 2.1: the schema of `main` (0000–0014) first, a row written the old way, then 0015.
    folder = await mkdtemp(join(tmpdir(), 'dw-migrations-'));
    await cp(migrationsFolder, folder, { recursive: true });
    const journalPath = join(folder, 'meta', '_journal.json');
    const journal = JSON.parse(await readFile(journalPath, 'utf8'));
    const full = structuredClone(journal);
    journal.entries = journal.entries.filter((entry: { idx: number }) => entry.idx <= 14);
    await writeFile(journalPath, JSON.stringify(journal));
    await runMigrations(pgTest.ownerUrl, folder);
    app = createDatabase(pgTest.appUrl, { max: 8 });

    const tenant = await seedTenant(app, 'old');
    const adminId = await addMember(app, tenant, 'admin');
    oldRow = await withCompany(app, tenant.companyId, async (tx) => {
      const { id: connectionId } = await saveConnection(tx, {
        connectorKey: 'google_sheets',
        actorMemberId: adminId,
        publicInfo: { serviceAccountEmail: 'sa-old@p.iam.gserviceaccount.com' },
        seal: (id) => `v1.sealed-for-${id}`,
      });
      // The previous release's insert: it does not know the new column.
      const result = await tx.execute<{ id: string }>(sql`
        insert into connector_resources (company_id, connection_id, external_id, title, added_by)
        values (${tenant.companyId}, ${connectionId}, 'sheet-old', 'Đơn hàng cũ', ${adminId})
        returning id`);
      const row = result.rows[0];
      return { companyId: tenant.companyId, connectionId, resourceId: row?.id ?? '' };
    });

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

  describe('2.1 migration 0015', () => {
    it('keeps rows written before it (config is null) and still lists them', async () => {
      const rows = await withCompany(app, oldRow.companyId, (tx) =>
        listResources(tx, oldRow.connectionId),
      );
      expect(rows).toEqual([
        expect.objectContaining({ id: oldRow.resourceId, externalId: 'sheet-old', config: null }),
      ]);
    });

    it('company A never reads or changes B’s email filter', async () => {
      const seen = await withCompany(app, a.companyId, async (tx) => ({
        listed: await listResources(tx, a.connectionId),
        listedB: await listResources(tx, b.connectionId),
        direct: await tx
          .select({ config: connectorResources.config })
          .from(connectorResources)
          .where(eq(connectorResources.id, b.filterId)),
        changed: await tx
          .update(connectorResources)
          .set({ config: { folder: 'INBOX', senders: [] } })
          .where(eq(connectorResources.id, b.filterId))
          .returning({ id: connectorResources.id }),
        removed: await deleteResource(tx, b.filterId),
      }));
      expect(seen.listed.map((row) => row.id)).toEqual([a.filterId]);
      expect(seen.listedB).toEqual([]);
      expect(seen.direct).toEqual([]);
      expect(seen.changed).toEqual([]);
      expect(seen.removed).toBe(false);
      const still = await withCompany(app, b.companyId, (tx) => listResources(tx, b.connectionId));
      expect(still).toEqual([expect.objectContaining({ id: b.filterId, config: filterOf('b') })]);
    });
  });

  describe('2.2 queries', () => {
    it('resolveGrant returns the filter config; another company’s filter id → no_grant', async () => {
      await withCompany(app, a.companyId, (tx) =>
        setWorkerGrant(tx, {
          workerId: a.workerId,
          resourceId: a.filterId,
          level: 'read',
          actorMemberId: a.adminId,
        }),
      );
      const resolve = (resourceId: string) =>
        withCompany(app, a.companyId, (tx) =>
          resolveGrant(tx, { workerId: a.workerId, resourceId, connectorKey: KEY, level: 'read' }),
        );
      expect(await resolve(a.filterId)).toMatchObject({
        ok: true,
        level: 'read',
        resource: { id: a.filterId, externalId: 'filter-a', config: filterOf('a') },
      });
      expect(await resolve(b.filterId)).toMatchObject({ ok: false, denied: 'no_grant' });
      // The same filter under another connector key is not this grant either.
      const wrongKey = await withCompany(app, a.companyId, (tx) =>
        resolveGrant(tx, {
          workerId: a.workerId,
          resourceId: a.filterId,
          connectorKey: 'google_sheets',
          level: 'read',
        }),
      );
      expect(wrongKey).toMatchObject({ ok: false, denied: 'no_grant' });
    });

    it('the worker’s grant list carries the filter config', async () => {
      const grants = await withCompany(app, a.companyId, (tx) => listWorkerGrants(tx, a.workerId));
      expect(grants).toEqual([
        expect.objectContaining({ resourceId: a.filterId, config: filterOf('a') }),
      ]);
    });
  });
});
