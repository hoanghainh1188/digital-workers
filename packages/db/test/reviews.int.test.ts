import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Finding } from '@dw/core/review';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  activePeople,
  addReviewNotice,
  bumpActivity,
  claimReviewNotices,
  createDatabase,
  type Database,
  hasViewedReview,
  insertReview,
  listReviews,
  monitorCompanies,
  pendingReviewFor,
  recordReviewView,
  recordWorkerAlert,
  reviewById,
  reviewNoticeCompanies,
  reviewNotices,
  supersedeReviews,
  withCompany,
  workerActivityDaily,
  workerAlerts,
} from '../src/index.ts';
import { migrationsFolder, runMigrations } from '../src/migrate.ts';
import {
  addMember,
  addSkill,
  addSkillVersion,
  addWorker,
  seedTenant,
  type TenantFixture,
} from './fixtures.ts';
import { startTestPostgres, type TestPostgres } from './pg.ts';

/** Change add-review-and-scanner tasks 2.1, 2.2 (and the review notices of 7.1, D13). */

async function dbError(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    const { message, cause } = error as { message: string; cause?: { message?: string } };
    return `${message} ${cause?.message ?? ''}`;
  }
  throw new Error('expected the database to reject the statement');
}

const finding: Finding = { id: 'f1', ruleId: 'pii', severity: 'medium', scope: 'worker' };

describe('reviews tables (dw_app)', () => {
  let pgTest: TestPostgres;
  let app: Database;
  let owner: Database;
  let a: TenantFixture;
  let b: TenantFixture;
  let legacyWorker: string;
  let legacyRequest: string;

  beforeAll(async () => {
    pgTest = await startTestPostgres({ migrate: false });
    // Migrate up to 0015, add a pending promotion request, then apply 0016 (D9).
    const before = await mkdtemp(join(tmpdir(), 'dw-mig-'));
    try {
      await cp(migrationsFolder, before, { recursive: true });
      const journalPath = join(before, 'meta', '_journal.json');
      const journal = JSON.parse(await readFile(journalPath, 'utf8')) as {
        entries: { idx: number; tag: string }[];
      };
      journal.entries = journal.entries.filter((entry) => entry.idx <= 15);
      await writeFile(journalPath, JSON.stringify(journal));
      await runMigrations(pgTest.ownerUrl, before);
    } finally {
      await rm(before, { recursive: true, force: true });
    }
    app = createDatabase(pgTest.appUrl);
    owner = createDatabase(pgTest.ownerUrl);
    a = await seedTenant(app, 'a');
    b = await seedTenant(app, 'b');
    const manager = await addMember(app, a, 'manager');
    legacyWorker = await addWorker(app, a, { status: 'probation' });
    legacyRequest = await withCompany(app, a.companyId, async (tx) => {
      const { rows } = await tx.execute<{ id: string }>(
        sql`insert into worker_promotion_requests (company_id, worker_id, requested_by_member_id, note)
            values (${a.companyId}, ${legacyWorker}, ${manager}, 'Đã chạy ổn 2 tuần') returning id`,
      );
      return rows[0]?.id ?? '';
    });
    await runMigrations(pgTest.ownerUrl);
  }, 180_000);

  afterAll(async () => {
    await app?.close();
    await owner?.close();
    await pgTest?.stop();
  });

  it('a pending request from before becomes a pending, unscanned review', async () => {
    const review = await withCompany(app, a.companyId, (tx) =>
      pendingReviewFor(tx, { kind: 'promotion', workerId: legacyWorker }),
    );
    expect(review).toMatchObject({
      status: 'pending',
      findings: null,
      scanRevision: 0,
      legacyPromotionRequestId: legacyRequest,
      subject: { note: 'Đã chạy ổn 2 tuần' },
    });
  });

  it('a second pending review of the same subject is refused', async () => {
    const workerId = await addWorker(app, a, { status: 'probation' });
    const create = () =>
      withCompany(app, a.companyId, (tx) =>
        insertReview(tx, {
          kind: 'promotion',
          workerId,
          scannerVersion: 1,
          findings: [finding],
          risk: 'medium',
          requestedByMemberId: a.ownerMemberId,
        }),
      );
    await create();
    expect(await dbError(create())).toContain('reviews_pending_promotion_uq');
    // Once superseded, a new one is allowed.
    const superseded = await withCompany(app, a.companyId, (tx) =>
      supersedeReviews(tx, [{ kind: 'promotion', workerId }]),
    );
    expect(superseded).toHaveLength(1);
    await expect(create()).resolves.toMatchObject({ status: 'pending', scanRevision: 1 });
  });

  it('company A cannot read or change company B rows', async () => {
    const workerB = await addWorker(app, b, { status: 'probation' });
    const reviewB = await withCompany(app, b.companyId, async (tx) => {
      await bumpActivity(tx, workerB, 'strangerMessages');
      await tx.insert(workerAlerts).values({
        companyId: b.companyId,
        workerId: workerB,
        kind: 'stranger_messages',
        day: '2026-12-05',
        metrics: { count: 25 },
      });
      return insertReview(tx, {
        kind: 'promotion',
        workerId: workerB,
        scannerVersion: 1,
        findings: [],
        risk: 'low',
        requestedByMemberId: b.ownerMemberId,
      });
    });
    await withCompany(app, a.companyId, async (tx) => {
      expect(await reviewById(tx, reviewB.id)).toBeNull();
      expect(await tx.select().from(workerAlerts)).toEqual([]);
      expect(await tx.select().from(workerActivityDaily)).toEqual([]);
      const updated = await tx.execute(
        sql`update reviews set status = 'rejected' where id = ${reviewB.id}`,
      );
      expect(updated.rowCount).toBe(0);
    });
    expect(
      await dbError(
        withCompany(app, a.companyId, (tx) =>
          tx.execute(
            sql`insert into reviews (company_id, kind, worker_id, requested_by_member_id)
                values (${b.companyId}, 'promotion', ${workerB}, ${b.ownerMemberId})`,
          ),
        ),
      ),
    ).toMatch(/row-level security|violates/);
  });

  it('dw_app cannot delete reviews or rewrite views', async () => {
    const { rows } = await app.pool.query(
      `select has_table_privilege('dw_app', 'reviews', 'DELETE') as del,
              has_table_privilege('dw_app', 'review_views', 'UPDATE') as upd`,
    );
    expect(rows[0]).toEqual({ del: false, upd: false });
  });

  it('monitor_companies gives ids of companies with official workers only; PUBLIC cannot call it', async () => {
    const c = await seedTenant(app, 'c');
    await addWorker(app, c, { status: 'probation' });
    await addWorker(app, a, { status: 'active' });
    const ids = await monitorCompanies(app);
    expect(ids).toContain(a.companyId);
    expect(ids).not.toContain(c.companyId);
    const { rows } = await owner.pool.query(
      `select has_function_privilege('public', 'app.monitor_companies()', 'execute') as pub`,
    );
    expect(rows[0]?.pub).toBe(false);
    const { rows: shape } = await app.pool.query('select * from app.monitor_companies() limit 1');
    expect(Object.keys(shape[0] ?? { company_id: 1 })).toEqual(['company_id']);
  });

  it('activity counters add up (+2 after two bumps)', async () => {
    const workerId = await addWorker(app, a);
    await withCompany(app, a.companyId, (tx) => bumpActivity(tx, workerId, 'connectorCalls'));
    await withCompany(app, a.companyId, (tx) => bumpActivity(tx, workerId, 'connectorCalls'));
    const [row] = await withCompany(app, a.companyId, (tx) =>
      tx
        .select()
        .from(workerActivityDaily)
        .where(sql`${workerActivityDaily.workerId} = ${workerId}`),
    );
    expect(row).toMatchObject({ connectorCalls: 2, strangerMessages: 0 });
  });

  it("a manager's list has their department's workers and the versions they sent", async () => {
    const t = await seedTenant(app, 'list');
    const otherDept = await withCompany(app, t.companyId, async (tx) => {
      const { rows } = await tx.execute<{ id: string }>(
        sql`insert into departments (company_id, name) values (${t.companyId}, 'Kế toán') returning id`,
      );
      return rows[0]?.id ?? '';
    });
    const manager = await addMember(app, t, 'manager');
    const otherManager = await addMember(app, t, 'manager', { departmentId: otherDept });
    const ownWorker = await addWorker(app, t, { status: 'probation' });
    const skillId = await addSkill(app, t, 'tom-tat');
    const versionId = await addSkillVersion(app, t, skillId, {
      number: 1,
      description: 'Tóm tắt',
      files: { 'SKILL.md': '---\nname: tom-tat\ndescription: Tóm tắt\n---\n# Tóm tắt' },
      approve: false,
    });
    const otherWorker = await withCompany(app, t.companyId, async (tx) => {
      const { rows } = await tx.execute<{ id: string }>(
        sql`insert into workers (company_id, department_id, name, name_key, monthly_budget_vnd, status, created_by_member_id)
            values (${t.companyId}, ${otherDept}, 'Hà', 'ha', 800000, 'probation', ${t.ownerMemberId}) returning id`,
      );
      return rows[0]?.id ?? '';
    });
    await withCompany(app, t.companyId, async (tx) => {
      for (const workerId of [ownWorker, otherWorker]) {
        await insertReview(tx, {
          kind: 'promotion',
          workerId,
          scannerVersion: 1,
          findings: [],
          risk: 'low',
          requestedByMemberId: t.ownerMemberId,
        });
      }
      await insertReview(tx, {
        kind: 'skill_version',
        skillId,
        skillVersionId: versionId,
        scannerVersion: 1,
        findings: [],
        risk: 'low',
        requestedByMemberId: manager,
      });
    });
    const list = (
      memberId: string,
      role: 'manager' | 'member' | 'admin',
      departmentId: string | null,
    ) =>
      withCompany(app, t.companyId, (tx) =>
        listReviews(tx, { role, memberId, departmentId }, { limit: 50, offset: 0 }),
      );
    const mine = await list(manager, 'manager', t.departmentId);
    expect(mine.items.map((item) => item.review.kind).sort()).toEqual([
      'promotion',
      'skill_version',
    ]);
    expect(mine.items.find((item) => item.review.kind === 'promotion')?.review.workerId).toBe(
      ownWorker,
    );
    const theirs = await list(otherManager, 'manager', otherDept);
    expect(theirs.items.map((item) => item.review.workerId)).toEqual([otherWorker]);
    expect((await list(t.ownerMemberId, 'admin', null)).total).toBe(3);
  });

  it('records a view once', async () => {
    const workerId = await addWorker(app, a, { status: 'probation' });
    const review = await withCompany(app, a.companyId, (tx) =>
      insertReview(tx, {
        kind: 'grant_raise',
        workerId,
        scannerVersion: 1,
        findings: [],
        risk: 'high',
        requestedByMemberId: a.ownerMemberId,
      }),
    );
    await withCompany(app, a.companyId, async (tx) => {
      expect(await hasViewedReview(tx, review.id, a.ownerMemberId)).toBe(false);
      await recordReviewView(tx, review.id, a.ownerMemberId);
      await recordReviewView(tx, review.id, a.ownerMemberId);
      expect(await hasViewedReview(tx, review.id, a.ownerMemberId)).toBe(true);
    });
  });

  describe('review notices (D13) and alerts once a day (D12)', () => {
    const reviewOf = (tenant: TenantFixture) =>
      withCompany(app, tenant.companyId, async (tx) => {
        const workerId = await addWorker(app, tenant, { status: 'probation' });
        return insertReview(tx, {
          kind: 'promotion',
          workerId,
          scannerVersion: 1,
          findings: [finding],
          risk: 'medium',
          requestedByMemberId: tenant.ownerMemberId,
        });
      });

    it("a notice is claimed once; company B never sees A's; dw_app cannot delete it", async () => {
      const review = await reviewOf(a);
      await withCompany(app, a.companyId, (tx) => addReviewNotice(tx, review.id, 'requested'));
      expect(await reviewNoticeCompanies(app)).toContain(a.companyId);
      expect(await withCompany(app, b.companyId, (tx) => tx.select().from(reviewNotices))).toEqual(
        [],
      );
      expect(await withCompany(app, b.companyId, (tx) => claimReviewNotices(tx, 10))).toEqual([]);

      const first = await withCompany(app, a.companyId, (tx) => claimReviewNotices(tx, 10));
      expect(first).toEqual([expect.objectContaining({ reviewId: review.id, kind: 'requested' })]);
      expect(await withCompany(app, a.companyId, (tx) => claimReviewNotices(tx, 10))).toEqual([]);
      expect(await reviewNoticeCompanies(app)).not.toContain(a.companyId);

      // Company B cannot write a notice for A's review (composite key + RLS).
      const foreign = withCompany(app, b.companyId, (tx) =>
        addReviewNotice(tx, review.id, 'decided'),
      );
      expect(await dbError(foreign)).toMatch(/foreign key|row-level security/);
      const { rows } = await app.pool.query(
        `select has_table_privilege('dw_app', 'review_notices', 'DELETE') as del,
                has_function_privilege('public', 'app.review_notice_companies()', 'execute') as pub`,
      );
      expect(rows[0]).toEqual({ del: false, pub: false });
    });

    it('activePeople: Owners and Admins plus the manager, each once', async () => {
      const admin = await addMember(app, a, 'admin');
      // One manager per department: a member stands in as the worker's manager.
      const manager = await addMember(app, a, 'member');
      const people = await withCompany(app, a.companyId, (tx) =>
        activePeople(tx, ['owner', 'admin'], manager),
      );
      const ids = people.map((person) => person.id);
      expect(ids).toEqual(expect.arrayContaining([a.ownerMemberId, admin, manager]));
      expect(new Set(ids).size).toBe(ids.length);
      // The manager being an Admin gives one row, not two.
      const once = await withCompany(app, a.companyId, (tx) =>
        activePeople(tx, ['owner', 'admin'], admin),
      );
      expect(once.filter((person) => person.id === admin)).toHaveLength(1);
    });

    it("recordWorkerAlert: one per worker, kind and day; B cannot see A's", async () => {
      const workerId = await addWorker(app, a, { status: 'active' });
      const alert = { workerId, kind: 'stranger_messages' as const, day: '2026-12-05' };
      const first = await withCompany(app, a.companyId, (tx) =>
        recordWorkerAlert(tx, { ...alert, metrics: { messages: 25 } }),
      );
      expect(first).toMatchObject({ kind: 'stranger_messages', metrics: { messages: 25 } });
      const again = await withCompany(app, a.companyId, (tx) =>
        recordWorkerAlert(tx, { ...alert, metrics: { messages: 30 } }),
      );
      expect(again).toBeNull();
      const next = await withCompany(app, a.companyId, (tx) =>
        recordWorkerAlert(tx, { ...alert, day: '2026-12-06', metrics: { messages: 21 } }),
      );
      expect(next).not.toBeNull();
      expect(
        await withCompany(app, b.companyId, (tx) =>
          tx.select().from(workerAlerts).where(sql`${workerAlerts.workerId} = ${workerId}`),
        ),
      ).toEqual([]);
    });
  });
});
