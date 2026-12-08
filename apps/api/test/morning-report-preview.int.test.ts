import type { RequiredGroup } from '@dw/core';
import { createApproval, currentPeriod, modelPrices, withCompany } from '@dw/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { auditEventsOf, type Harness, makeApp, startHarness } from './support/harness.ts';
import { call, seedOrg, sqlIn } from './support/org.ts';
import { addAccounting, type WorkerTenant, workerIn } from './support/workers.ts';

/** GET /api/me/morning-report/preview (change add-payroll-ui task 1.2, design D6). */

type App = ReturnType<typeof makeApp>;

const OWNER_ADMIN: RequiredGroup = {
  approver: { kind: 'owner_admin' },
  reasons: [{ kind: 'probation' }],
};

interface Preview {
  period: { from: string; to: string };
  empty: boolean;
  text: string | null;
  approvals: { code: string }[];
}

describe('morning report preview API', () => {
  let harness: Harness;
  let t: App;
  let a: WorkerTenant;
  let b: WorkerTenant;
  let code: string;
  // Inside the weekday period the reports read now (the defaults are T2–T6).
  const inPeriod = new Date(currentPeriod(new Date(), 'weekdays').start.getTime() + 3600_000);

  async function cost(org: WorkerTenant, workerId: string | null, vnd: number) {
    await sqlIn(
      harness,
      org.companyId,
      `insert into cost_entries (company_id, worker_id, provider, model, price_id, input_tokens,
         output_tokens, cache_read_tokens, cache_write_tokens, vnd_per_usd, multiplier_permille,
         real_cost_microvnd, charge_microvnd, created_at)
       select $1, $2, 'anthropic', 'claude-sonnet-5-5', id, 1, 1, 0, 0, 25400, 1300, 0,
              $3::bigint * 1000000, $4
         from model_prices limit 1`,
      [org.companyId, workerId, vnd, inPeriod],
    );
  }

  async function done(org: WorkerTenant, workerId: string, n: number) {
    await sqlIn(
      harness,
      org.companyId,
      `insert into tasks (company_id, worker_id, source, status, finished_at)
       select $1, $2, 'schedule', 'succeeded', $4 from generate_series(1, $3)`,
      [org.companyId, workerId, n, inPeriod],
    );
  }

  async function pendingApproval(org: WorkerTenant, workerId: string): Promise<string> {
    const [task] = await sqlIn(
      harness,
      org.companyId,
      `insert into tasks (company_id, worker_id, source, status, started_at, heartbeat_at)
       values ($1, $2, 'schedule', 'running', now(), now()) returning id`,
      [org.companyId, workerId],
    );
    const outcome = await withCompany(harness.database, org.companyId, (tx) =>
      createApproval(tx, {
        taskId: String(task?.id),
        workerId,
        assignerMemberId: null,
        actionKey: 'demo.send',
        payload: { to: 'minhphat.dl@gmail.com', subject: 'Báo giá', body: 'Gửi báo giá' },
        groups: [OWNER_ADMIN],
      }),
    );
    if (outcome.kind !== 'created') throw new Error(outcome.kind);
    return outcome.approval.code;
  }

  const count = async (org: WorkerTenant, table: string) => {
    const [row] = await sqlIn(harness, org.companyId, `select count(*)::int as n from ${table}`);
    return Number(row?.n);
  };

  const preview = async (cookie: string) =>
    call(t.app, 'GET', '/api/me/morning-report/preview', cookie);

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
    t = makeApp(harness);
    a = await addAccounting(t, harness, await seedOrg(t, harness, 'Gốm An Phú'));
    b = await addAccounting(t, harness, await seedOrg(t, harness, 'Công ty B'));
    const huy = await workerIn(t, a, 'active', a.departmentId, 'Huy Kinh Doanh');
    const thu = await workerIn(t, a, 'active', a.accountingId, 'Thu Kế Toán');
    const foreign = await workerIn(t, b, 'active', b.departmentId, 'Của Công Ty B');
    await cost(a, huy, 12_000);
    await cost(a, thu, 9_000);
    await done(a, huy, 3);
    await done(a, thu, 2);
    await cost(b, foreign, 77_000);
    await done(b, foreign, 4);
    code = await pendingApproval(a, huy);
  }, 180_000);

  afterAll(async () => {
    await t?.app.close();
    await harness?.stop();
  });

  it("the Owner's preview: the period's text and the pending code; nothing sent or written", async () => {
    const sends = await count(a, 'morning_report_sends');
    const costs = await count(a, 'cost_entries');
    const emails = t.sent.length;
    const res = await preview(a.owner.cookie);
    expect(res.statusCode).toBe(200);
    const body: Preview = res.json();
    expect(body.empty).toBe(false);
    expect(body.text).toContain('Huy Kinh Doanh');
    expect(body.text).toContain('Thu Kế Toán');
    expect(body.text).toContain(code);
    expect(body.approvals).toEqual([{ code }]);
    expect(body.period.from <= body.period.to).toBe(true);
    expect(await count(a, 'morning_report_sends')).toBe(sends);
    expect(await count(a, 'cost_entries')).toBe(costs);
    expect(t.sent.length).toBe(emails);
  });

  it('5 previews do not count against the test sends: the test send still goes out', async () => {
    for (let index = 0; index < 5; index += 1) {
      expect((await preview(a.admin.cookie)).statusCode).toBe(200);
    }
    const res = await call(t.app, 'POST', '/api/me/morning-report/test', a.admin.cookie, {});
    expect(res.statusCode).toBe(200);
  });

  it('a Manager: their department only, no overhead and no credit line', async () => {
    const body: Preview = (await preview(a.manager.cookie)).json();
    expect(body.empty).toBe(false);
    expect(body.text).toContain('Huy Kinh Doanh');
    expect(body.text).not.toContain('Thu Kế Toán');
    expect(body.text).not.toMatch(/credit|chi phí chung/i);
  });

  it('an empty period: empty = true, no text', async () => {
    const body: Preview = (await preview(b.accountingManager.cookie)).json();
    expect(body).toMatchObject({ empty: true, text: null, approvals: [] });
  });

  it('a Member → 403 and an AuditEvent', async () => {
    expect((await preview(a.member.cookie)).statusCode).toBe(403);
    const audit = await auditEventsOf(harness, a.companyId);
    expect(audit.at(-1)).toMatchObject({ action: 'access.denied' });
  });

  it("company B's workers never show up in company A's text", async () => {
    const mine: Preview = (await preview(a.owner.cookie)).json();
    expect(mine.text).not.toContain('Của Công Ty B');
    const theirs: Preview = (await preview(b.owner.cookie)).json();
    expect(theirs.text).toContain('Của Công Ty B');
    expect(theirs.text).not.toContain('Huy Kinh Doanh');
  });
});
