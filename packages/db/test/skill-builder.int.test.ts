import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  addSessionSpend,
  auditEvents,
  claimSession,
  cleanupSkillBuilderUsage,
  createDatabase,
  type Database,
  endSession,
  expiredSkillBuilderSessions,
  expireSession,
  openSession,
  putSessionFile,
  readSession,
  releaseSession,
  reserveSession,
  SKILL_BUILDER_IDLE_MS,
  type SkillBuilderSession,
  sessionFiles,
  skillBuilderFiles,
  skillBuilderSessions,
  skillBuilderUsage,
  spentToday,
  withCompany,
  writeDraft,
} from '../src/index.ts';
import {
  addMember,
  addSkill,
  addSkillVersion,
  seedTenant,
  type TenantFixture,
} from './fixtures.ts';
import { startTestPostgres, type TestPostgres } from './pg.ts';

/** Migration 0021 and packages/db/src/skill-builder.ts (change add-skill-builder-vi task 4.1). */

const MD = '---\nname: x\ndescription: y\n---\n# X\n';
const NOW = new Date('2026-12-08T05:00:00Z');
const minutes = (n: number) => n * 60 * 1000;

describe('skill builder sessions (migration 0021, task 4.1)', () => {
  let pgTest: TestPostgres;
  let app: Database;
  let a: TenantFixture;
  let b: TenantFixture;
  let aMember: string;

  const open = (tenant: TenantFixture, memberId: string, now = NOW) =>
    withCompany(app, tenant.companyId, (tx) =>
      openSession(tx, { memberId, mode: 'create', skillMd: MD, transcript: [], now }),
    );
  const read = (tenant: TenantFixture, id: string, memberId: string) =>
    withCompany(app, tenant.companyId, (tx) => readSession(tx, id, memberId));
  const spend = (s: SkillBuilderSession, chargeVnd: number, at = NOW) =>
    withCompany(app, s.companyId, (tx) =>
      addSessionSpend(tx, { id: s.id, memberId: s.memberId, chargeVnd, at }),
    );
  const audits = (tenant: TenantFixture) =>
    withCompany(app, tenant.companyId, (tx) =>
      tx
        .select()
        .from(auditEvents)
        .where(sql`${auditEvents.action} = 'skill_builder.session_ended'`),
    );

  beforeAll(async () => {
    pgTest = await startTestPostgres();
    app = createDatabase(pgTest.appUrl);
    a = await seedTenant(app, 'sb-a');
    b = await seedTenant(app, 'sb-b');
    aMember = await addMember(app, a, 'member');
  }, 120_000);

  afterAll(async () => {
    await app.close();
    await pgTest.stop();
  });

  it('keeps all three tables per company', async () => {
    const session = await open(a, a.ownerMemberId);
    await withCompany(app, a.companyId, (tx) =>
      putSessionFile(tx, {
        sessionId: session.id,
        path: 'references/a.md',
        content: Buffer.from('x'),
      }),
    );
    await spend(session, 500);
    const seen = await withCompany(app, b.companyId, async (tx) => ({
      sessions: await tx.select().from(skillBuilderSessions),
      files: await tx.select().from(skillBuilderFiles),
      usage: await tx.select().from(skillBuilderUsage),
      byId: await readSession(tx, session.id, a.ownerMemberId),
    }));
    expect(seen).toEqual({ sessions: [], files: [], usage: [], byId: null });
    // Company B cannot write into A's session either.
    const written = await withCompany(app, b.companyId, (tx) =>
      writeDraft(tx, {
        id: session.id,
        memberId: a.ownerMemberId,
        revision: 0,
        skillMd: 'x',
        now: NOW,
      }),
    );
    expect(written).toEqual({ kind: 'missing' });
    expect((await read(a, session.id, a.ownerMemberId))?.skillMd).toBe(MD);
  });

  it('a session is its member only: another member of the same company sees nothing', async () => {
    const session = await open(a, a.ownerMemberId);
    expect(await read(a, session.id, aMember)).toBeNull();
    expect(await read(a, session.id, a.ownerMemberId)).not.toBeNull();
  });

  it('opening a second session ends the first and its files', async () => {
    const first = await open(a, aMember);
    await withCompany(app, a.companyId, (tx) =>
      putSessionFile(tx, { sessionId: first.id, path: 'assets/x.txt', content: Buffer.from('1') }),
    );
    const second = await open(a, aMember);
    expect(await read(a, first.id, aMember)).toBeNull();
    expect(await withCompany(app, a.companyId, (tx) => sessionFiles(tx, first.id))).toEqual([]);
    expect((await read(a, second.id, aMember))?.id).toBe(second.id);
  });

  it('a draft written on an old revision is refused', async () => {
    const session = await open(a, aMember);
    const write = (revision: number, skillMd: string) =>
      withCompany(app, a.companyId, (tx) =>
        writeDraft(tx, { id: session.id, memberId: aMember, revision, skillMd, now: NOW }),
      );
    expect(await write(0, 'v1')).toEqual({ kind: 'ok', revision: 1 });
    expect(await write(0, 'stale')).toEqual({ kind: 'stale', revision: 1 });
    expect((await read(a, session.id, aMember))?.skillMd).toBe('v1');
  });

  it('two claims of one token: exactly one wins; a replaced token claims nothing', async () => {
    const session = await open(a, aMember);
    const token = randomUUID();
    expect(
      await withCompany(app, a.companyId, (tx) =>
        reserveSession(tx, { id: session.id, memberId: aMember, token, now: NOW }),
      ),
    ).toBe(true);
    // A second command while reserved: busy.
    expect(
      await withCompany(app, a.companyId, (tx) =>
        reserveSession(tx, { id: session.id, memberId: aMember, token: randomUUID(), now: NOW }),
      ),
    ).toBe(false);
    const claims = await Promise.all(
      [0, 1].map(() =>
        withCompany(app, a.companyId, (tx) =>
          claimSession(tx, { id: session.id, token, now: NOW }),
        ),
      ),
    );
    expect(claims.filter(Boolean)).toHaveLength(1);
    await withCompany(app, a.companyId, (tx) =>
      releaseSession(tx, { id: session.id, token, now: NOW }),
    );
    // Free again: a new reservation works, and the old token claims nothing.
    const next = randomUUID();
    expect(
      await withCompany(app, a.companyId, (tx) =>
        reserveSession(tx, { id: session.id, memberId: aMember, token: next, now: NOW }),
      ),
    ).toBe(true);
    expect(
      await withCompany(app, a.companyId, (tx) =>
        claimSession(tx, { id: session.id, token, now: NOW }),
      ),
    ).toBeNull();
  });

  it('a reservation no job claimed for over 10 minutes can be replaced, not before', async () => {
    const session = await open(a, aMember);
    const reserve = (token: string, now: Date) =>
      withCompany(app, a.companyId, (tx) =>
        reserveSession(tx, { id: session.id, memberId: aMember, token, now }),
      );
    const lost = randomUUID();
    expect(await reserve(lost, NOW)).toBe(true);
    expect(await reserve(randomUUID(), new Date(NOW.getTime() + minutes(9)))).toBe(false);
    const fresh = randomUUID();
    expect(await reserve(fresh, new Date(NOW.getTime() + minutes(11)))).toBe(true);
    expect(
      await withCompany(app, a.companyId, (tx) =>
        claimSession(tx, { id: session.id, token: lost, now: NOW }),
      ),
    ).toBeNull();
  });

  it('a claimed job holds the session until its hold runs out', async () => {
    const session = await open(a, aMember);
    const token = randomUUID();
    const reserve = (now: Date) =>
      withCompany(app, a.companyId, (tx) =>
        reserveSession(tx, { id: session.id, memberId: aMember, token: randomUUID(), now }),
      );
    await withCompany(app, a.companyId, (tx) =>
      reserveSession(tx, { id: session.id, memberId: aMember, token, now: NOW }),
    );
    await withCompany(app, a.companyId, (tx) =>
      claimSession(tx, { id: session.id, token, now: NOW }),
    );
    expect(await reserve(new Date(NOW.getTime() + minutes(3)))).toBe(false);
    expect(await reserve(new Date(NOW.getTime() + minutes(5)))).toBe(true);
  });

  it('counts the day in Vietnam time: 23:59 and 00:00 are two days', async () => {
    const member = await addMember(app, a, 'member');
    const session = await open(a, member);
    await spend(session, 1_000, new Date('2026-12-08T16:59:00Z')); // 23:59 VN, 8 Dec
    await spend(session, 2_000, new Date('2026-12-08T17:00:00Z')); // 00:00 VN, 9 Dec
    const today = (at: string) =>
      withCompany(app, a.companyId, (tx) => spentToday(tx, member, new Date(at)));
    expect(await today('2026-12-08T10:00:00Z')).toBe(1_000);
    expect(await today('2026-12-09T10:00:00Z')).toBe(2_000);
    expect((await read(a, session.id, member))?.spentVnd).toBe(3_000);
  });

  it('discarding a session that spent money writes exactly one AuditEvent and keeps usage', async () => {
    const member = await addMember(app, a, 'member');
    const session = await open(a, member);
    await spend(session, 4_100);
    await withCompany(app, a.companyId, async (tx) => {
      await tx.execute(
        sql`update skill_builder_sessions set trial_count = 2 where id = ${session.id}`,
      );
      const current = await readSession(tx, session.id, member);
      if (current) await endSession(tx, current, 'discarded');
    });
    expect(await read(a, session.id, member)).toBeNull();
    const events = (await audits(a)).filter((event) => event.actorMemberId === member);
    expect(events).toHaveLength(1);
    expect(events[0]?.details).toEqual({
      reason: 'discarded',
      spentVnd: 4_100,
      trials: 2,
      mode: 'create',
    });
    expect(await withCompany(app, a.companyId, (tx) => spentToday(tx, member, NOW))).toBe(4_100);
  });

  it('the sweep ends sessions idle 2 h 01 min, keeps 1 h 59 min, audits only spent ones', async () => {
    const tenant = await seedTenant(app, 'sb-sweep');
    const idle = await addMember(app, tenant, 'member');
    const spent = await addMember(app, tenant, 'member');
    const recent = await addMember(app, tenant, 'member');
    const now = new Date('2026-12-08T10:00:00Z');
    const idleSession = await open(tenant, idle, new Date(now.getTime() - minutes(121)));
    const spentSession = await open(tenant, spent, new Date(now.getTime() - minutes(121)));
    const recentSession = await open(tenant, recent, new Date(now.getTime() - minutes(119)));
    await spend(spentSession, 900);

    const cutoff = new Date(now.getTime() - SKILL_BUILDER_IDLE_MS);
    const due = await expiredSkillBuilderSessions(app, cutoff);
    const mine = due.filter((row) => row.companyId === tenant.companyId);
    expect(mine.map((row) => row.sessionId).sort()).toEqual(
      [idleSession.id, spentSession.id].sort(),
    );
    for (const row of mine) {
      await withCompany(app, row.companyId, (tx) => expireSession(tx, row.sessionId, cutoff));
    }
    expect(await read(tenant, idleSession.id, idle)).toBeNull();
    expect(await read(tenant, spentSession.id, spent)).toBeNull();
    expect(await read(tenant, recentSession.id, recent)).not.toBeNull();

    const events = await audits(tenant);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      companyId: tenant.companyId,
      actorMemberId: spent,
      details: { reason: 'expired', spentVnd: 900, trials: 0 },
    });
    // Nothing of this company in the other company's log.
    expect((await audits(b)).length).toBe(0);
  });

  it('expireSession keeps a session touched after the sweep listed it', async () => {
    const member = await addMember(app, a, 'member');
    const session = await open(a, member, new Date(NOW.getTime() - minutes(200)));
    const cutoff = new Date(NOW.getTime() - SKILL_BUILDER_IDLE_MS);
    await withCompany(app, a.companyId, (tx) =>
      writeDraft(tx, { id: session.id, memberId: member, revision: 0, skillMd: MD, now: NOW }),
    );
    expect(await withCompany(app, a.companyId, (tx) => expireSession(tx, session.id, cutoff))).toBe(
      false,
    );
    expect(await read(a, session.id, member)).not.toBeNull();
  });

  it('usage older than 400 days is cleaned up; the app role cannot delete usage itself', async () => {
    const member = await addMember(app, b, 'member');
    const session = await open(b, member);
    await spend(session, 100, new Date('2025-10-01T05:00:00Z'));
    await spend(session, 100, new Date('2026-12-01T05:00:00Z'));
    await cleanupSkillBuilderUsage(app, NOW);
    const days = await withCompany(app, b.companyId, (tx) =>
      tx.select({ day: skillBuilderUsage.day }).from(skillBuilderUsage),
    );
    expect(days.map((row) => row.day)).not.toContain('2025-10-01');
    expect(days.map((row) => row.day)).toContain('2026-12-01');
    await expect(
      withCompany(app, b.companyId, (tx) => tx.delete(skillBuilderUsage)),
    ).rejects.toThrow();
  });

  it('an edit session must point at a version of its own skill', async () => {
    const skillId = await addSkill(app, a, `sb-edit-${Date.now()}`);
    const versionId = await addSkillVersion(app, a, skillId, {
      number: 1,
      description: 'd',
      files: { 'SKILL.md': MD },
      approve: false,
    });
    const member = await addMember(app, a, 'member');
    const session = await withCompany(app, a.companyId, (tx) =>
      openSession(tx, {
        memberId: member,
        mode: 'edit',
        skillMd: MD,
        transcript: [],
        edit: { skillId, baseVersionId: versionId, baseRevision: 0 },
        now: NOW,
      }),
    );
    expect(session).toMatchObject({ mode: 'edit', skillId, baseVersionId: versionId });
    // Company B cannot open an edit session on A's skill: the FK refuses it.
    const bMember = await addMember(app, b, 'member');
    await expect(
      withCompany(app, b.companyId, (tx) =>
        openSession(tx, {
          memberId: bMember,
          mode: 'edit',
          skillMd: MD,
          transcript: [],
          edit: { skillId, baseVersionId: versionId, baseRevision: 0 },
          now: NOW,
        }),
      ),
    ).rejects.toThrow();
  });
});
