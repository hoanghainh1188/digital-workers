import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  approvals,
  costEntries,
  createDatabase,
  type Database,
  departments,
  type PayrollRange,
  payroll,
  payrollByDepartment,
  replaceWorkerEstimates,
  tasks,
  withCompany,
  workerEstimates,
  workers,
} from '../src/index.ts';
import {
  addMember,
  addModelPrice,
  addSkill,
  addWorker,
  assignSkill,
  seedTenant,
  type TenantFixture,
} from './fixtures.ts';
import { startTestPostgres, type TestPostgres } from './pg.ts';

/** Change add-payroll-and-morning-report task 2.1 (design D1 – D3, D10; spec payroll). */

const VN_OFFSET_MS = 7 * 60 * 60 * 1000;
const vnMonth = (month: string): PayrollRange => {
  const [year = 0, index = 1] = month.split('-').map(Number);
  return {
    start: new Date(Date.UTC(year, index - 1, 1) - VN_OFFSET_MS),
    end: new Date(Date.UTC(year, index, 1) - VN_OFFSET_MS),
  };
};
const DEC = vnMonth('2026-12');
const NOV = vnMonth('2026-11');
const inDec = (day: number, hour = 10) =>
  new Date(`2026-12-${String(day).padStart(2, '0')}T${String(hour).padStart(2, '0')}:00:00+07:00`);

describe('payroll read model', () => {
  let pgTest: TestPostgres;
  let app: Database;
  let priceId: string;

  beforeAll(async () => {
    pgTest = await startTestPostgres();
    app = createDatabase(pgTest.appUrl, { max: 6 });
    priceId = await addModelPrice(app);
  });

  afterAll(async () => {
    await app?.close();
    await pgTest?.stop();
  });

  async function addDepartment(tenant: TenantFixture, name: string): Promise<TenantFixture> {
    const [row] = await withCompany(app, tenant.companyId, (tx) =>
      tx
        .insert(departments)
        .values({ companyId: tenant.companyId, name })
        .returning({ id: departments.id }),
    );
    return { ...tenant, departmentId: row?.id ?? '' };
  }

  async function cost(
    tenant: TenantFixture,
    workerId: string | null,
    chargeMicroVnd: bigint,
    at: Date,
    multiplierPermille = 1300,
  ): Promise<void> {
    await withCompany(app, tenant.companyId, (tx) =>
      tx.insert(costEntries).values({
        companyId: tenant.companyId,
        workerId,
        provider: 'anthropic',
        model: 'claude-sonnet-5-5',
        priceId,
        inputTokens: 1,
        outputTokens: 1,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        vndPerUsd: 25_400,
        multiplierPermille,
        realCostMicroVnd: chargeMicroVnd,
        chargeMicroVnd,
        createdAt: at,
      }),
    );
  }

  async function task(
    tenant: TenantFixture,
    workerId: string,
    status: 'succeeded' | 'failed' | 'stopped' | 'cancelled',
    finishedAt: Date,
    options: { readonly approval?: boolean } = {},
  ): Promise<string> {
    return withCompany(app, tenant.companyId, async (tx) => {
      const [row] = await tx
        .insert(tasks)
        .values({
          companyId: tenant.companyId,
          workerId,
          source: 'schedule',
          status,
          stopReason: status === 'succeeded' ? null : 'error',
          finishedAt,
        })
        .returning({ id: tasks.id });
      const taskId = row?.id ?? '';
      if (options.approval) {
        await tx.insert(approvals).values({
          companyId: tenant.companyId,
          taskId,
          workerId,
          actionKey: 'email.send',
          code: 'ABCD',
          dedupeKey: randomUUID(),
          status: status === 'cancelled' ? 'rejected' : 'done',
          proposedPayload: {},
          remindAt: finishedAt,
          expiresAt: finishedAt,
        });
      }
      return taskId;
    });
  }

  const company = { kind: 'company' } as const;
  const read = (
    tenant: TenantFixture,
    range: PayrollRange,
    scope = company as Parameters<typeof payroll>[2],
  ) => withCompany(app, tenant.companyId, (tx) => payroll(tx, range, scope));

  it('1.000 random CostEntries on 5 workers: Σ rows + overhead = the ledger exactly', async () => {
    const tenant = await seedTenant(app, 'payroll-sum');
    const ids: string[] = [];
    for (let i = 0; i < 5; i += 1) ids.push(await addWorker(app, tenant, { name: `W${i}` }));
    await withCompany(app, tenant.companyId, (tx) =>
      tx.execute(sql`
        insert into cost_entries (company_id, worker_id, provider, model, price_id, input_tokens,
          output_tokens, cache_read_tokens, cache_write_tokens, vnd_per_usd, multiplier_permille,
          real_cost_microvnd, charge_microvnd, created_at)
        select ${tenant.companyId}::uuid,
               (array[${sql.join(
                 ids.map((id) => sql`${id}::uuid`),
                 sql`, `,
               )}, null])[1 + floor(random() * 6)::int],
               'anthropic', 'claude-sonnet-5-5', ${priceId}::uuid, 1, 1, 0, 0, 25400, 1300,
               0, (random() * 3000000)::bigint,
               ${DEC.start.toISOString()}::timestamptz + random() * interval '30 days'
          from generate_series(1, 1000)`),
    );
    const result = await read(tenant, DEC);
    const [ledger] = await withCompany(app, tenant.companyId, (tx) =>
      tx.select({ total: sql<string>`sum(${costEntries.chargeMicroVnd})::text` }).from(costEntries),
    );
    const ledgerMicro = BigInt(ledger?.total ?? '0');
    const rowsMicro =
      result.workers.reduce((sum, row) => sum + BigInt(row.chargeMicroVnd), 0n) +
      BigInt(result.overhead?.chargeMicroVnd ?? '0');
    expect(rowsMicro).toBe(ledgerMicro);
    expect(BigInt(result.totals.chargeMicroVnd)).toBe(ledgerMicro);
    expect(result.totals.chargeVnd).toBe(Number(ledgerMicro / 1_000_000n));
    for (const row of result.workers) {
      expect(row.chargeVnd).toBe(Number(BigInt(row.chargeMicroVnd) / 1_000_000n));
    }
  });

  it('cuts months at midnight Vietnam time: cost in November, work in December', async () => {
    const tenant = await seedTenant(app, 'payroll-edge');
    const workerId = await addWorker(app, tenant);
    await cost(tenant, workerId, 40_000_000_000n, new Date('2026-11-30T23:30:00+07:00'));
    await task(tenant, workerId, 'succeeded', new Date('2026-12-01T00:10:00+07:00'));
    const [nov] = (await read(tenant, NOV)).workers;
    const [dec] = (await read(tenant, DEC)).workers;
    expect(nov).toMatchObject({ chargeVnd: 40_000, succeeded: 0 });
    expect(dec).toMatchObject({ chargeVnd: 0, succeeded: 1 });
  });

  it('lists every multiplier of the month; each CostEntry keeps its own', async () => {
    const tenant = await seedTenant(app, 'payroll-mult');
    const workerId = await addWorker(app, tenant);
    await cost(tenant, workerId, 1_300_000n, inDec(3), 1300);
    await cost(tenant, workerId, 1_400_000n, inDec(16), 1400);
    const result = await read(tenant, DEC);
    expect(result.multipliersPermille).toEqual([1300, 1400]);
    expect(result.totals.chargeVnd).toBe(2);
  });

  it('counts work: succeeded, failed + stopped, approval rate; cancelled never counts', async () => {
    const tenant = await seedTenant(app, 'payroll-work');
    const workerId = await addWorker(app, tenant);
    await task(tenant, workerId, 'succeeded', inDec(2), { approval: true });
    await task(tenant, workerId, 'succeeded', inDec(2));
    await task(tenant, workerId, 'succeeded', inDec(3));
    await task(tenant, workerId, 'failed', inDec(3));
    await task(tenant, workerId, 'stopped', inDec(4));
    await task(tenant, workerId, 'cancelled', inDec(4), { approval: true });
    const [row] = (await read(tenant, DEC)).workers;
    expect(row).toMatchObject({ succeeded: 3, failedOrStopped: 2, succeededWithApproval: 1 });
  });

  it('budget level: 268.900 / 300.000 = warning 89%; 800.000 / 800.000 = exhausted', async () => {
    const tenant = await seedTenant(app, 'payroll-budget');
    const an = await addWorker(app, tenant, { name: 'An', budgetVnd: 300_000 });
    const huy = await addWorker(app, tenant, { name: 'Huy', budgetVnd: 800_000 });
    await cost(tenant, an, 268_900_000_000n, inDec(5));
    await cost(tenant, huy, 800_000_000_000n, inDec(5));
    const result = await read(tenant, DEC);
    const byName = Object.fromEntries(result.workers.map((row) => [row.name, row]));
    expect(byName.An).toMatchObject({
      chargeVnd: 268_900,
      budgetPercent: 89,
      budgetLevel: 'warning',
    });
    expect(byName.Huy).toMatchObject({ budgetPercent: 100, budgetLevel: 'exhausted' });
    expect(result.totals).toMatchObject({
      monthlyBudgetVnd: 1_100_000,
      warningWorkers: 1,
      exhaustedWorkers: 1,
    });
  });

  it('rows: live workers at 0đ, drafts without activity left out, offboarded with cost kept', async () => {
    const tenant = await seedTenant(app, 'payroll-rows');
    await addWorker(app, tenant, { name: 'Thử việc', status: 'probation' });
    await addWorker(app, tenant, { name: 'Nháp', status: 'draft' });
    await addWorker(app, tenant, { name: 'Nghỉ cũ', status: 'offboarded' });
    const left = await addWorker(app, tenant, { name: 'Nghỉ 02/12', status: 'offboarded' });
    await cost(tenant, left, 40_000_000_000n, inDec(1));
    const result = await read(tenant, DEC);
    expect(result.workers.map((row) => [row.name, row.status, row.chargeVnd])).toEqual([
      ['Nghỉ 02/12', 'offboarded', 40_000],
      ['Thử việc', 'probation', 0],
    ]);
  });

  it('department scope: current department only, moved workers follow, no overhead', async () => {
    const sales = await seedTenant(app, 'payroll-dept');
    const accounting = await addDepartment(sales, 'Kế toán');
    const seller = await addWorker(app, sales, { name: 'Huy' });
    const mover = await addWorker(app, sales, { name: 'Thu' });
    await addWorker(app, accounting, { name: 'Vy' });
    await cost(sales, seller, 1_000_000_000_000n, inDec(5));
    await cost(sales, mover, 96_300_000_000n, inDec(5));
    await cost(sales, null, 12_000_000_000n, inDec(5));
    await task(sales, mover, 'succeeded', inDec(6));
    // Thu moves to Kế toán on 20/12: the whole month goes with her.
    await withCompany(app, sales.companyId, (tx) =>
      tx
        .update(workers)
        .set({ departmentId: accounting.departmentId })
        .where(sql`${workers.id} = ${mover}`),
    );
    const dept = (departmentId: string) => ({ kind: 'department' as const, departmentId });
    const salesView = await read(sales, DEC, dept(sales.departmentId));
    expect(salesView.workers.map((row) => row.name)).toEqual(['Huy']);
    expect(salesView.overhead).toBeNull();
    expect(salesView.totals.chargeVnd).toBe(1_000_000);
    const accountingView = await read(sales, DEC, dept(accounting.departmentId));
    expect(accountingView.workers.map((row) => [row.name, row.chargeVnd, row.succeeded])).toEqual([
      ['Thu', 96_300, 1],
      ['Vy', 0, 0],
    ]);
    const whole = await read(sales, DEC);
    expect(whole.overhead?.chargeVnd).toBe(12_000);
    expect(whole.totals.chargeVnd).toBe(1_108_300);

    const grouped = await withCompany(app, sales.companyId, (tx) => payrollByDepartment(tx, DEC));
    expect(grouped.departments.map((row) => [row.departmentName, row.chargeVnd])).toEqual([
      ['Kế toán', 96_300],
      ['Kinh doanh', 1_000_000],
    ]);
    const deptMicro = grouped.departments.reduce(
      (sum, row) => sum + BigInt(row.chargeMicroVnd),
      0n,
    );
    expect(deptMicro + BigInt(grouped.overhead.chargeMicroVnd)).toBe(
      BigInt(grouped.totals.chargeMicroVnd),
    );
  });

  it("company B's data never shows up, even through a department filter", async () => {
    const a = await seedTenant(app, 'payroll-iso-a');
    const b = await seedTenant(app, 'payroll-iso-b');
    const bWorker = await addWorker(app, b, { name: 'Của B' });
    await cost(b, bWorker, 5_000_000_000n, inDec(5));
    await cost(b, null, 5_000_000_000n, inDec(5));
    await task(b, bWorker, 'succeeded', inDec(5));
    const viaFilter = await read(a, DEC, { kind: 'department', departmentId: b.departmentId });
    expect(viaFilter.workers).toEqual([]);
    expect(viaFilter.totals.chargeVnd).toBe(0);
    const whole = await read(a, DEC);
    expect(whole.workers).toEqual([]);
    expect(whole.totals).toMatchObject({ chargeVnd: 0, succeeded: 0 });
    expect(whole.overhead?.chargeVnd).toBe(0);
  });

  it('department rows: avatar colour, head (Lan) and worker count; no head; B never leaks', async () => {
    const a = await seedTenant(app, 'payroll-head-a');
    const hr = await addDepartment(a, 'Nhân sự');
    const b = await seedTenant(app, 'payroll-head-b');
    const named = async (tenant: TenantFixture, name: string) => {
      const memberId = await addMember(app, tenant, 'manager');
      const [row] = await withCompany(app, tenant.companyId, (tx) =>
        tx.execute(sql`select user_id from members where id = ${memberId}`),
      ).then((result) => result.rows as { user_id: string }[]);
      await app.pool.query('update auth.users set name = $1 where id = $2', [name, row?.user_id]);
      return memberId;
    };
    const lan = await named(a, 'Lan');
    await named(b, 'Lan');
    const colored = await addWorker(app, a, { name: 'Huy' });
    await withCompany(app, a.companyId, (tx) =>
      tx.update(workers).set({ avatarColor: 3 }).where(sql`${workers.id} = ${colored}`),
    );
    await addWorker(app, a, { name: 'An' });
    await addWorker(app, a, { name: 'Bình' });
    await addWorker(app, hr, { name: 'Vy' });
    await addWorker(app, b, { name: 'Của B' });

    const rows = (await read(a, DEC)).workers;
    expect(rows.find((row) => row.name === 'Huy')?.avatarColor).toBe(3);
    expect(rows.find((row) => row.name === 'An')?.avatarColor).toBe(0);

    const grouped = await withCompany(app, a.companyId, (tx) => payrollByDepartment(tx, DEC));
    expect(
      grouped.departments.map((row) => [row.departmentName, row.head, row.workerCount]),
    ).toEqual([
      ['Kinh doanh', { id: lan, name: 'Lan' }, 3],
      ['Nhân sự', null, 1],
    ]);
  });

  it('an empty month: no rows, totals 0', async () => {
    const tenant = await seedTenant(app, 'payroll-empty');
    const result = await read(tenant, vnMonth('2026-02'));
    expect(result.workers).toEqual([]);
    expect(result.totals).toMatchObject({ chargeVnd: 0, chargeMicroVnd: '0', succeeded: 0 });
    expect(result.multipliersPermille).toEqual([]);
  });

  it('the queries use cost_entries_company_created_idx and tasks_company_finished_idx', async () => {
    const tenant = await seedTenant(app, 'payroll-explain');
    const plans = await withCompany(app, tenant.companyId, async (tx) => {
      await tx.execute(sql`set local enable_seqscan = off`);
      const explain = async (query: ReturnType<typeof sql>) =>
        ((await tx.execute(sql`explain ${query}`)).rows as Array<{ 'QUERY PLAN': string }>)
          .map((row) => row['QUERY PLAN'])
          .join('\n');
      return {
        costs: await explain(
          sql`select e.worker_id, sum(e.charge_microvnd) from cost_entries e
               where e.company_id = app.current_company_id()
                 and e.created_at >= ${DEC.start.toISOString()} and e.created_at < ${DEC.end.toISOString()}
               group by e.worker_id`,
        ),
        tasks: await explain(
          sql`select t.worker_id, count(*) from tasks t
               where t.company_id = app.current_company_id()
                 and t.finished_at >= ${DEC.start.toISOString()} and t.finished_at < ${DEC.end.toISOString()}
               group by t.worker_id`,
        ),
      };
    });
    // Grouped by worker, the planner may take the (company, worker, created) index instead:
    // both bound the scan to the company and the month.
    expect(plans.costs).toMatch(
      /Index (Only )?Scan using cost_entries_company_(worker_)?created_idx/,
    );
    expect(plans.costs).not.toContain('Seq Scan');
    expect(plans.tasks).toContain('tasks_company_finished_idx');
  });

  describe('time estimates (2.2, spec work-time-estimates)', () => {
    async function bulkTasks(
      tenant: TenantFixture,
      workerId: string,
      n: number,
      skillId: string | null,
    ) {
      await withCompany(app, tenant.companyId, (tx) =>
        tx.execute(sql`
          insert into tasks (company_id, worker_id, source, status, finished_at, skill_id)
          select ${tenant.companyId}::uuid, ${workerId}::uuid, 'schedule', 'succeeded',
                 ${inDec(10).toISOString()}::timestamptz, ${skillId}::uuid
            from generate_series(1, ${n})`),
      );
    }

    it('62 × 15 + 34 × 10 = 1.270 minutes; edits apply to every month, costs unchanged', async () => {
      const tenant = await seedTenant(app, 'estimates');
      const workerId = await addWorker(app, tenant, { name: 'Huy' });
      const quote = await addSkill(app, tenant, 'lap-bao-gia');
      const stock = await addSkill(app, tenant, 'tra-ton-kho');
      await assignSkill(app, tenant, workerId, quote);
      await assignSkill(app, tenant, workerId, stock);
      await bulkTasks(tenant, workerId, 62, quote);
      await bulkTasks(tenant, workerId, 24, stock);
      await bulkTasks(tenant, workerId, 10, null);
      await cost(tenant, workerId, 62_000_000_000n, inDec(10));

      const before = (await read(tenant, DEC)).workers[0];
      expect(before).toMatchObject({ estimatedMinutes: 0, hasEstimate: false, succeeded: 96 });

      const saved = await withCompany(app, tenant.companyId, (tx) =>
        replaceWorkerEstimates(
          tx,
          workerId,
          { defaultMinutes: 10, skills: [{ skillId: quote, minutes: 15 }] },
          tenant.ownerMemberId,
        ),
      );
      expect(saved.kind).toBe('ok');
      const after = (await read(tenant, DEC)).workers[0];
      expect(after).toMatchObject({
        estimatedMinutes: 1_270,
        hasEstimate: true,
        chargeVnd: 62_000,
      });

      await withCompany(app, tenant.companyId, (tx) =>
        replaceWorkerEstimates(
          tx,
          workerId,
          { defaultMinutes: 12, skills: [{ skillId: quote, minutes: 15 }] },
          tenant.ownerMemberId,
        ),
      );
      const again = (await read(tenant, DEC)).workers[0];
      expect(again).toMatchObject({ estimatedMinutes: 62 * 15 + 34 * 12, chargeVnd: 62_000 });

      const audits = await withCompany(app, tenant.companyId, (tx) =>
        tx.execute(sql`select fields from audit_events where action = 'time_estimate.updated'
                        order by created_at, id`),
      );
      expect((audits.rows as Array<{ fields: string[] }>).map((row) => row.fields)).toEqual([
        ['default:—→10', `skill:${quote}:—→15`],
        ['default:10→12'],
      ]);
    });

    it('refuses a skill not assigned to the worker; keeps estimates of removed skills', async () => {
      const tenant = await seedTenant(app, 'estimates-skills');
      const workerId = await addWorker(app, tenant);
      const kept = await addSkill(app, tenant, 'da-go');
      const stranger = await addSkill(app, tenant, 'khong-giao');
      await assignSkill(app, tenant, workerId, kept);
      await withCompany(app, tenant.companyId, (tx) =>
        replaceWorkerEstimates(
          tx,
          workerId,
          { defaultMinutes: null, skills: [{ skillId: kept, minutes: 20 }] },
          tenant.ownerMemberId,
        ),
      );
      const refused = await withCompany(app, tenant.companyId, (tx) =>
        replaceWorkerEstimates(
          tx,
          workerId,
          { defaultMinutes: 5, skills: [{ skillId: stranger, minutes: 5 }] },
          tenant.ownerMemberId,
        ),
      );
      expect(refused).toEqual({ kind: 'skill_not_assigned', skillId: stranger });
      // The skill is taken off: its estimate stays, out of the editable list.
      await withCompany(app, tenant.companyId, (tx) =>
        tx.execute(sql`delete from worker_skills where worker_id = ${workerId}`),
      );
      const listed = await withCompany(app, tenant.companyId, (tx) =>
        workerEstimates(tx, workerId),
      );
      expect(listed).toEqual({ defaultMinutes: null, skills: [] });
      const stored = await withCompany(app, tenant.companyId, (tx) =>
        tx.execute(sql`select minutes from work_time_estimates where skill_id = ${kept}`),
      );
      expect(stored.rows).toEqual([{ minutes: 20 }]);
    });
  });
});
