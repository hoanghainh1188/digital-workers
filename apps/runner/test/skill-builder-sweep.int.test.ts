import {
  type Database,
  openSession,
  readSession,
  SKILL_BUILDER_IDLE_MS,
  withCompany,
} from '@dw/db';
import { seedTenant, type TenantFixture } from '@dw/db/testing/fixtures';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createSweepJob } from '../src/skill-builder/sweep.ts';
import { memoryLogger, startDatabase } from './support.ts';

/** Job `skill-builder.sweep` (change add-skill-builder-vi task 5.3). */

describe('skill-builder.sweep (task 5.3)', () => {
  let db: Awaited<ReturnType<typeof startDatabase>>;
  let app: Database;
  let a: TenantFixture;
  let b: TenantFixture;
  const now = new Date('2026-12-08T10:00:00Z');

  const open = (tenant: TenantFixture, at: Date) =>
    withCompany(app, tenant.companyId, (tx) =>
      openSession(tx, {
        memberId: tenant.ownerMemberId,
        mode: 'create',
        skillMd: '---\nname: thu\ndescription: d\n---\n',
        transcript: [],
        now: at,
      }),
    );

  beforeAll(async () => {
    db = await startDatabase();
    app = db.app;
    a = await seedTenant(app, 'sweep-a');
    b = await seedTenant(app, 'sweep-b');
  }, 120_000);

  afterAll(async () => {
    await db.stop();
  });

  it('ends sessions idle for 2 hours in every company and keeps the rest', async () => {
    const idleA = await open(a, new Date(now.getTime() - SKILL_BUILDER_IDLE_MS - 60_000));
    const idleB = await open(b, new Date(now.getTime() - SKILL_BUILDER_IDLE_MS - 60_000));
    const sweep = createSweepJob({ database: app, logger: memoryLogger().logger, now: () => now });
    expect((await sweep()).expired).toBe(2);
    for (const [tenant, session] of [
      [a, idleA],
      [b, idleB],
    ] as const) {
      expect(
        await withCompany(app, tenant.companyId, (tx) =>
          readSession(tx, session.id, session.memberId),
        ),
      ).toBeNull();
    }
    const fresh = await open(a, new Date(now.getTime() - SKILL_BUILDER_IDLE_MS + 60_000));
    expect((await sweep()).expired).toBe(0);
    expect(
      await withCompany(app, a.companyId, (tx) => readSession(tx, fresh.id, fresh.memberId)),
    ).not.toBeNull();
  });
});
