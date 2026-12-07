import { workerMonthSpend } from '@dw/billing';
import { modelPrices, withCompany } from '@dw/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { auditEventsOf, type Harness, makeApp, startHarness } from './support/harness.ts';
import { call, seedOrg, sqlIn } from './support/org.ts';
import { approvedSkill, assign } from './support/skills.ts';
import { addAccounting, type WorkerTenant, workerIn } from './support/workers.ts';

/** Payroll and time-estimate API (change add-payroll-and-morning-report task 2.3). */

type App = ReturnType<typeof makeApp>;

/** "Today" for the month rules: Monday 07/12/2026, Vietnam time. */
const NOW = new Date('2026-12-07T10:00:00+07:00');
const DEC_5 = '2026-12-05T10:00:00+07:00';

describe('payroll API', () => {
  let harness: Harness;
  let t: App;
  let a: WorkerTenant;
  let b: WorkerTenant;
  let salesWorker: string;
  let accountingWorker: string;
  let bWorker: string;

  /** One CostEntry of `vnd` đồng (exact micro) straight into the ledger. */
  async function cost(org: WorkerTenant, workerId: string | null, vnd: number, at = DEC_5) {
    await sqlIn(
      harness,
      org.companyId,
      `insert into cost_entries (company_id, worker_id, provider, model, price_id, input_tokens,
         output_tokens, cache_read_tokens, cache_write_tokens, vnd_per_usd, multiplier_permille,
         real_cost_microvnd, charge_microvnd, created_at)
       select $1, $2, 'anthropic', 'claude-sonnet-5-5', id, 1, 1, 0, 0, 25400, 1300, 0,
              $3::bigint * 1000000, $4
         from model_prices limit 1`,
      [org.companyId, workerId, vnd, at],
    );
  }

  async function done(org: WorkerTenant, workerId: string, n = 1) {
    await sqlIn(
      harness,
      org.companyId,
      `insert into tasks (company_id, worker_id, source, status, finished_at)
       select $1, $2, 'schedule', 'succeeded', $3 from generate_series(1, $4)`,
      [org.companyId, workerId, DEC_5, n],
    );
  }

  beforeAll(async () => {
    harness = await startHarness();
    await harness.database.db.insert(modelPrices).values({
      provider: 'anthropic',
      model: 'claude-sonnet-5-5',
      inputUsdMicrosPerMtok: 3_000_000,
      outputUsdMicrosPerMtok: 15_000_000,
      cacheReadUsdMicrosPerMtok: 300_000,
      effectiveFrom: new Date('2026-01-01T00:00:00Z'),
    });
    t = makeApp(harness, { now: () => NOW });
    a = await addAccounting(t, harness, await seedOrg(t, harness, 'Gốm An Phú'));
    b = await addAccounting(t, harness, await seedOrg(t, harness, 'Công ty B'));
    salesWorker = await workerIn(t, a, 'active', a.departmentId, 'Huy');
    accountingWorker = await workerIn(t, a, 'active', a.accountingId, 'Thu');
    bWorker = await workerIn(t, b, 'active', b.departmentId, 'Của B');
    await cost(a, salesWorker, 268_900);
    await cost(a, accountingWorker, 96_300);
    await cost(a, null, 8_400);
    await done(a, salesWorker, 3);
    await done(a, accountingWorker, 2);
    await cost(b, bWorker, 777_777);
    await cost(b, null, 5_000);
  }, 180_000);

  afterAll(async () => {
    await t?.app.close();
    await harness?.stop();
  });

  const get = (cookie: string, url: string) => call(t.app, 'GET', url, cookie);
  const names = (body: { workers: Array<{ name: string }> }) => body.workers.map((w) => w.name);

  describe('who sees what', () => {
    it('Owner sees both departments, the overhead row and the company total', async () => {
      const res = await get(a.owner.cookie, '/api/payroll?month=2026-12');
      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(names(body)).toEqual(['Huy', 'Thu']);
      expect(body.overhead).toEqual({ chargeMicroVnd: '8400000000', chargeVnd: 8_400 });
      expect(body.totals).toMatchObject({ chargeVnd: 373_600, succeeded: 5 });
      expect(body.multipliersPermille).toEqual([1300]);
      expect(JSON.stringify(body)).not.toContain('777777');
    });

    it("the worker row equals the worker's monthly budget spend", async () => {
      const body = (await get(a.admin.cookie, '/api/payroll?month=2026-12')).json();
      const huy = body.workers.find((w: { name: string }) => w.name === 'Huy');
      const spend = await withCompany(harness.database, a.companyId, (tx) =>
        workerMonthSpend(tx, salesWorker, new Date(DEC_5)),
      );
      expect(huy.chargeVnd).toBe(spend);
    });

    it('the Sales Manager sees only Sales, even when filtering on Accounting', async () => {
      for (const url of [
        '/api/payroll?month=2026-12',
        `/api/payroll?month=2026-12&departmentId=${a.accountingId}`,
      ]) {
        const res = await get(a.manager.cookie, url);
        expect(res.statusCode).toBe(200);
        const body = res.json();
        expect(names(body)).toEqual(['Huy']);
        expect(body.overhead).toBeNull();
        expect(body.totals.chargeVnd).toBe(268_900);
        expect(JSON.stringify(body)).not.toContain('Thu');
        expect(JSON.stringify(body)).not.toContain('96300');
      }
    });

    it('a Manager asking for the grouping by department → 403', async () => {
      const res = await get(a.manager.cookie, '/api/payroll/departments?month=2026-12');
      expect(res.statusCode).toBe(403);
    });

    it('Owner groups by department: departments + overhead = the company total', async () => {
      const res = await get(a.owner.cookie, '/api/payroll/departments?month=2026-12');
      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(
        body.departments.map((d: { departmentName: string; chargeVnd: number }) => [
          d.departmentName,
          d.chargeVnd,
        ]),
      ).toEqual([
        ['Kế toán', 96_300],
        ['Kinh doanh', 268_900],
      ]);
      const sum = body.departments.reduce(
        (total: bigint, d: { chargeMicroVnd: string }) => total + BigInt(d.chargeMicroVnd),
        BigInt(body.overhead.chargeMicroVnd),
      );
      expect(sum).toBe(BigInt(body.totals.chargeMicroVnd));
    });

    it('a Member → 403 with an access.denied AuditEvent', async () => {
      const res = await get(a.member.cookie, '/api/payroll?month=2026-12');
      expect(res.statusCode).toBe(403);
      const audits = await auditEventsOf(harness, a.companyId);
      expect(
        audits.some(
          (event) => event.action === 'access.denied' && event.target_id === 'payroll.view',
        ),
      ).toBe(true);
    });

    it('a Member asking with any department filter → 403, before any lookup', async () => {
      for (const id of [b.departmentId, a.accountingId, 'not-a-uuid']) {
        const res = await get(a.member.cookie, `/api/payroll?month=2026-12&departmentId=${id}`);
        expect(res.statusCode).toBe(403);
      }
    });

    it("company B's department as a filter → 404, nothing of B", async () => {
      const res = await get(
        a.owner.cookie,
        `/api/payroll?month=2026-12&departmentId=${b.departmentId}`,
      );
      expect(res.statusCode).toBe(404);
      expect(res.body).not.toContain('777777');
    });
  });

  describe('months', () => {
    it.each(['2027-01', '2025-12', '2026-13', '12-2026'])('%s → 400', async (month) => {
      const res = await get(a.owner.cookie, `/api/payroll?month=${month}`);
      expect(res.statusCode).toBe(400);
    });

    it('11 months back is allowed and an empty month has zero totals', async () => {
      const res = await get(a.owner.cookie, '/api/payroll?month=2026-01');
      expect(res.statusCode).toBe(200);
      const body = res.json();
      // Live workers are listed at 0đ even in a month without activity.
      expect(body.workers.every((w: { chargeVnd: number }) => w.chargeVnd === 0)).toBe(true);
      expect(body.totals).toMatchObject({ chargeVnd: 0, succeeded: 0 });
      expect(body.overhead).toEqual({ chargeMicroVnd: '0', chargeVnd: 0 });
    });
  });

  describe('time estimates', () => {
    const put = (cookie: string, workerId: string, body: Record<string, unknown>) =>
      call(t.app, 'PUT', `/api/workers/${workerId}/time-estimates`, cookie, body);

    it('a Manager sets the estimates of their own worker; the list shows them with counts', async () => {
      const skill = await approvedSkill(t.app, a.owner.cookie);
      expect((await assign(t.app, a.owner.cookie, salesWorker, skill.id)).statusCode).toBeLessThan(
        300,
      );
      const res = await put(a.manager.cookie, salesWorker, {
        defaultMinutes: 10,
        skills: [{ skillId: skill.id, minutes: 15 }],
      });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({
        defaultMinutes: 10,
        skills: [expect.objectContaining({ skillId: skill.id, minutes: 15 })],
      });
      const audits = await auditEventsOf(harness, a.companyId);
      const event = audits.find((row) => row.action === 'time_estimate.updated');
      expect(event).toMatchObject({ target_id: salesWorker });

      const list = (
        await get(a.manager.cookie, '/api/payroll/time-estimates?month=2026-12')
      ).json();
      expect(list.workers.map((w: { name: string }) => w.name)).toEqual(['Huy']);
      expect(list.workers[0]).toMatchObject({ canEdit: true, defaultMinutes: 10, otherTasks: 3 });
      const payroll = (await get(a.manager.cookie, '/api/payroll?month=2026-12')).json();
      expect(payroll.workers[0]).toMatchObject({ estimatedMinutes: 30, hasEstimate: true });
    });

    it('a Manager editing a worker of another department → 403, nothing changes', async () => {
      const res = await put(a.manager.cookie, accountingWorker, { defaultMinutes: 5, skills: [] });
      expect(res.statusCode).toBe(403);
      const rows = await sqlIn(
        harness,
        a.companyId,
        'select 1 from work_time_estimates where worker_id = $1',
        [accountingWorker],
      );
      expect(rows).toEqual([]);
    });

    it('a Member → 403; a worker of company B → 404', async () => {
      expect(
        (await put(a.member.cookie, salesWorker, { defaultMinutes: 5, skills: [] })).statusCode,
      ).toBe(403);
      expect(
        (await put(a.admin.cookie, bWorker, { defaultMinutes: 5, skills: [] })).statusCode,
      ).toBe(404);
      const rows = await sqlIn(harness, b.companyId, 'select 1 from work_time_estimates', []);
      expect(rows).toEqual([]);
    });

    it.each([0, 481, 12.5])('%s minutes → 400, nothing changes', async (minutes) => {
      const res = await put(a.owner.cookie, salesWorker, { defaultMinutes: minutes, skills: [] });
      expect(res.statusCode).toBe(400);
      const [row] = await sqlIn(
        harness,
        a.companyId,
        'select minutes from work_time_estimates where worker_id = $1 and skill_id is null',
        [salesWorker],
      );
      expect(row?.minutes).toBe(10);
    });

    it("a skill taken off with its estimate kept: its Tasks count at that estimate, not as 'other'", async () => {
      const gone = await approvedSkill(t.app, a.owner.cookie);
      await assign(t.app, a.owner.cookie, salesWorker, gone.id);
      const before = (
        await get(a.manager.cookie, '/api/payroll/time-estimates?month=2026-12')
      ).json();
      const kept = before.workers[0].skills.map(
        (skill: { skillId: string; minutes: number | null }) => ({
          skillId: skill.skillId,
          minutes: skill.skillId === gone.id ? 20 : skill.minutes,
        }),
      );
      expect(
        (await put(a.manager.cookie, salesWorker, { defaultMinutes: 10, skills: kept })).statusCode,
      ).toBe(200);
      await sqlIn(
        harness,
        a.companyId,
        `insert into tasks (company_id, worker_id, source, status, finished_at, skill_id)
         values ($1, $2, 'schedule', 'succeeded', $3, $4)`,
        [a.companyId, salesWorker, DEC_5, gone.id],
      );
      const removed = await call(
        t.app,
        'DELETE',
        `/api/workers/${salesWorker}/skills/${gone.id}`,
        a.owner.cookie,
      );
      expect(removed.statusCode).toBeLessThan(300);

      const list = (
        await get(a.manager.cookie, '/api/payroll/time-estimates?month=2026-12')
      ).json();
      const huy = list.workers[0];
      expect(huy.otherTasks).toBe(3);
      expect(huy.skills.map((skill: { skillId: string }) => skill.skillId)).not.toContain(gone.id);
      expect(huy.keptSkills).toEqual([
        expect.objectContaining({ skillId: gone.id, minutes: 20, tasks: 1 }),
      ]);
      const payroll = (await get(a.manager.cookie, '/api/payroll?month=2026-12')).json();
      expect(payroll.workers[0].estimatedMinutes).toBe(3 * 10 + 20);
    });

    it('a skill not assigned to the worker → 400', async () => {
      const other = await approvedSkill(t.app, a.owner.cookie);
      const res = await put(a.owner.cookie, salesWorker, {
        defaultMinutes: 10,
        skills: [{ skillId: other.id, minutes: 5 }],
      });
      expect(res.statusCode).toBe(400);
    });
  });
});
