import { randomUUID } from 'node:crypto';
import type { RequiredGroup } from '@dw/core';
import {
  createApproval,
  createDatabase,
  type Database,
  type ReportPeriod,
  reportMember,
  withCompany,
} from '@dw/db';
import { startTestPostgres, type TestPostgres } from '@dw/db/testing';
import {
  addMember,
  addModelPrice,
  addWorker,
  seedTenant,
  type TenantFixture,
} from '@dw/db/testing/fixtures';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  buildMorningReport,
  type DescribeApproval,
  emailReport,
  isEmptyReport,
  type MorningReport,
  telegramReportText,
} from '../src/index.ts';

/** Task 4.3: the morning report's content and scope (change add-payroll-and-morning-report). */

const URL = 'https://app.dw.test/approvals';
const SUMMARY = 'Gửi anh Phát báo giá bình men lam 285.000đ';
const describeApproval: DescribeApproval = (approval) => ({
  actionLabel: 'Gửi email',
  summary: String((approval.proposedPayload as { body?: string }).body ?? ''),
});
const OWNER_ADMIN: RequiredGroup = {
  approver: { kind: 'owner_admin' },
  reasons: [{ kind: 'probation' }],
};

interface World extends TenantFixture {
  readonly accountingId: string;
  readonly salesManager: string;
  readonly accountingManager: string;
}

describe('morning report content (task 4.3)', () => {
  let pgTest: TestPostgres;
  let app: Database;
  let owner: Database;
  /** The period covers "now": every row the tests write is in it. */
  const period = (): ReportPeriod => ({
    reportDate: new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10),
    firstDay: '2026-12-06',
    lastDay: '2026-12-06',
    start: new Date(Date.now() - 24 * 3600_000),
    end: new Date(Date.now() + 60_000),
  });

  async function sqlIn(db: Database, companyId: string, statement: string, params: unknown[] = []) {
    const client = await db.pool.connect();
    try {
      await client.query('begin');
      await client.query("select set_config('app.company_id', $1, true)", [companyId]);
      const result = await client.query(statement, params);
      await client.query('commit');
      return result.rows;
    } finally {
      client.release();
    }
  }

  async function world(label: string): Promise<World> {
    const tenant = await seedTenant(app, label);
    const [dept] = await sqlIn(
      app,
      tenant.companyId,
      `insert into departments (company_id, name) values ($1, 'Kế toán') returning id`,
      [tenant.companyId],
    );
    const accountingId = String(dept?.id);
    return {
      ...tenant,
      accountingId,
      salesManager: await addMember(app, tenant, 'manager'),
      accountingManager: await addMember(app, tenant, 'manager', { departmentId: accountingId }),
    };
  }

  async function worker(
    w: World,
    name: string,
    department: 'sales' | 'accounting',
    budgetVnd = 1_000_000,
  ) {
    const id = await addWorker(app, w, { name, budgetVnd });
    if (department === 'accounting') {
      await sqlIn(app, w.companyId, 'update workers set department_id = $2 where id = $1', [
        id,
        w.accountingId,
      ]);
    }
    return id;
  }

  async function cost(w: World, workerId: string | null, vnd: number) {
    await sqlIn(
      app,
      w.companyId,
      `insert into cost_entries (company_id, worker_id, provider, model, price_id, input_tokens,
         output_tokens, cache_read_tokens, cache_write_tokens, vnd_per_usd, multiplier_permille,
         real_cost_microvnd, charge_microvnd)
       select $1, $2, provider, model, id, 1, 1, 0, 0, 25400, 1300, 0, $3::bigint * 1000000
         from model_prices limit 1`,
      [w.companyId, workerId, vnd],
    );
  }

  async function done(w: World, workerId: string, n: number) {
    await sqlIn(
      app,
      w.companyId,
      `insert into tasks (company_id, worker_id, source, status, finished_at)
       select $1, $2, 'schedule', 'succeeded', now() from generate_series(1, $3)`,
      [w.companyId, workerId, n],
    );
  }

  async function alert(w: World, workerId: string, kind: string, resolvedBy: string | null = null) {
    await sqlIn(
      app,
      w.companyId,
      `insert into worker_alerts (company_id, worker_id, kind, day, metrics, resolved_by_member_id, resolved_at)
       values ($1, $2, $3, current_date - ${randomDay()}, '{}', $4, case when $4::uuid is null then null else now() end)`,
      [w.companyId, workerId, kind, resolvedBy],
    );
  }
  let dayCounter = 0;
  const randomDay = () => {
    dayCounter += 1;
    return dayCounter;
  };

  async function approval(w: World, workerId: string, groups: readonly RequiredGroup[]) {
    const [task] = await sqlIn(
      app,
      w.companyId,
      `insert into tasks (company_id, worker_id, source, status, started_at, heartbeat_at)
       values ($1, $2, 'schedule', 'running', now(), now()) returning id`,
      [w.companyId, workerId],
    );
    const outcome = await withCompany(app, w.companyId, (tx) =>
      createApproval(tx, {
        taskId: String(task?.id),
        workerId,
        assignerMemberId: null,
        actionKey: 'demo.send',
        payload: {
          to: 'minhphat.dl@gmail.com',
          subject: 'Báo giá',
          body: `${SUMMARY} ${randomUUID()}`,
        },
        groups,
      }),
    );
    if (outcome.kind !== 'created') throw new Error(outcome.kind);
    return outcome.approval;
  }

  async function report(w: World, memberId: string): Promise<MorningReport> {
    const built = await withCompany(app, w.companyId, async (tx) => {
      const member = await reportMember(tx, memberId);
      if (!member) throw new Error('not a recipient');
      return buildMorningReport(tx, {
        member,
        period: period(),
        now: new Date(),
        describe: describeApproval,
      });
    });
    if (!built) throw new Error('no report');
    return built;
  }

  let a: World;
  let b: World;

  beforeAll(async () => {
    pgTest = await startTestPostgres();
    app = createDatabase(pgTest.appUrl, { max: 5 });
    owner = createDatabase(pgTest.ownerUrl, { max: 2 });
    await addModelPrice(app);
    a = await world('a');
    b = await world('b');

    const huy = await worker(a, 'Huy Kinh Doanh', 'sales');
    const thu = await worker(a, 'Thu Kế Toán', 'accounting', 10_000);
    await cost(a, huy, 62_000);
    await done(a, huy, 29);
    await cost(a, thu, 12_345);
    await done(a, thu, 9);
    await cost(a, null, 8_400);
    await alert(a, thu, 'repeated_failures');
    await alert(a, huy, 'cost_spike');
    await alert(a, huy, 'stranger_messages', a.ownerMemberId);
    // Accounting work the Sales Manager may decide by rule — still not in their report (D10).
    await approval(a, thu, [
      { approver: { kind: 'member', memberId: a.salesManager }, reasons: [{ kind: 'probation' }] },
    ]);
    await approval(a, huy, [OWNER_ADMIN]);
    // Credit is low: 20% of the last credit is 20.000đ.
    await sqlIn(
      owner,
      a.companyId,
      'update credit_accounts set balance_vnd = 9500, last_credit_vnd = 100000 where company_id = $1',
      [a.companyId],
    );

    const foreign = await worker(b, 'Người Của B', 'sales');
    await cost(b, foreign, 777_777);
    await done(b, foreign, 5);
    await approval(b, foreign, [OWNER_ADMIN]);
  }, 180_000);

  afterAll(async () => {
    await app?.close();
    await owner?.close();
    await pgTest?.stop();
  });

  it("the Owner's report: whole company, overhead in the total, both departments, credit warning", async () => {
    const r = await report(a, a.ownerMemberId);
    expect(r.departmentName).toBeNull();
    expect(r.totals).toMatchObject({ succeeded: 38, chargeVnd: 62_000 + 12_345 + 8_400 });
    expect(r.overheadVnd).toBe(8_400);
    expect(r.workers.map((row) => row.name)).toEqual(['Huy Kinh Doanh', 'Thu Kế Toán']);
    expect(r.budget).toEqual([
      expect.objectContaining({ name: 'Thu Kế Toán', level: 'exhausted', budgetVnd: 10_000 }),
    ]);
    expect(r.alerts).toEqual([
      { name: 'Huy Kinh Doanh', kind: 'cost_spike', count: 1 },
      { name: 'Thu Kế Toán', kind: 'repeated_failures', count: 1 },
    ]);
    expect(r.credit).toEqual({ state: 'low', balanceVnd: 9_500 });
    expect(r.approvals.map((row) => row.workerName)).toEqual(['Huy Kinh Doanh']);
    const text = telegramReportText(r, URL);
    expect(text).toContain('Trong đó chi phí chung: 8.400đ');
    expect(text).toContain('Credit công ty sắp hết (còn 9.500đ)');
    expect(text).toContain('Tiết kiệm ~');
    expect(text).toContain('(ước tính)');
    // A resolved alert is not mentioned.
    expect(text).not.toContain('người lạ');
    expect(text).not.toContain('Người Của B');
    expect(text).not.toContain('777.777');
  });

  it("the Sales Manager's report has nothing of Accounting, no overhead and no credit", async () => {
    const r = await report(a, a.salesManager);
    expect(r.departmentName).toBe('Kinh doanh');
    expect(r.totals).toMatchObject({ succeeded: 29, chargeVnd: 62_000 });
    expect(r.overheadVnd).toBeNull();
    expect(r.credit).toBeNull();
    expect(r.workers.map((row) => row.name)).toEqual(['Huy Kinh Doanh']);
    expect(r.budget).toEqual([]);
    expect(r.alerts.map((row) => row.name)).toEqual(['Huy Kinh Doanh']);
    // The Accounting approval this Manager may decide by rule is left out.
    expect(r.approvals).toEqual([]);
    const text = telegramReportText(r, URL);
    for (const hidden of ['Thu Kế Toán', '12.345', 'chi phí chung', 'Credit', '8.400']) {
      expect(text).not.toContain(hidden);
    }
    expect(text).toContain('Phòng Kinh doanh');
  });

  it("the Accounting Manager sees Accounting's exhausted budget and alert", async () => {
    const r = await report(a, a.accountingManager);
    expect(r.workers.map((row) => row.name)).toEqual(['Thu Kế Toán']);
    expect(telegramReportText(r, URL)).toContain('Thu Kế Toán đã dùng hết ngân sách');
  });

  it('the email lists pending work as worker · action · code only', async () => {
    const r = await report(a, a.ownerMemberId);
    const mail = emailReport(r, URL);
    const code = r.approvals[0]?.code ?? '';
    expect(mail.text).toContain(`#${code} · Huy Kinh Doanh · Gửi email`);
    expect(mail.text).not.toContain('bình men lam');
    expect(mail.html).not.toContain('bình men lam');
    expect(telegramReportText(r, URL)).toContain('bình men lam');
  });

  it('14 workers → the 10 that cost most and "và 4 nhân viên số khác"; 7 approvals → 5 and "và 2 việc khác"', async () => {
    const c = await world('many');
    const ids: string[] = [];
    for (let index = 1; index <= 14; index += 1) {
      const id = await worker(c, `NV ${String(index).padStart(2, '0')}`, 'sales');
      await cost(c, id, index * 1_000);
      ids.push(id);
    }
    const made = [];
    for (let index = 0; index < 7; index += 1)
      made.push(await approval(c, ids[index] ?? '', [OWNER_ADMIN]));
    const r = await report(c, c.ownerMemberId);
    expect(r.workers.map((row) => row.name)).toEqual(
      ['14', '13', '12', '11', '10', '09', '08', '07', '06', '05'].map((n) => `NV ${n}`),
    );
    expect(r.moreWorkers).toBe(4);
    expect(r.approvals).toHaveLength(5);
    expect(r.moreApprovals).toBe(2);
    const text = telegramReportText(r, URL);
    expect(text).toContain('và 4 nhân viên số khác');
    expect(text).toContain('Việc chờ bạn duyệt (7)');
    expect(text).toContain('và 2 việc khác');
    // Nearest deadline first.
    const deadlines = r.approvals.map((row) => row.expiresAt.getTime());
    expect([...deadlines].sort((x, y) => x - y)).toEqual(deadlines);
    expect(made).toHaveLength(7);
  });

  it('a quiet period → empty, nothing to send', async () => {
    const quiet = await world('quiet');
    await worker(quiet, 'Không Việc', 'sales');
    const r = await report(quiet, quiet.ownerMemberId);
    expect(isEmptyReport(r)).toBe(true);
    expect(isEmptyReport(await report(a, a.ownerMemberId))).toBe(false);
  });

  it("company B's report has only B", async () => {
    const r = await report(b, b.ownerMemberId);
    expect(r.workers.map((row) => row.name)).toEqual(['Người Của B']);
    expect(r.approvals).toHaveLength(1);
    expect(telegramReportText(r, URL)).not.toContain('Huy');
  });
});
