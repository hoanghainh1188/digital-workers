import type { Database } from '@dw/db';
import { addMember, addWorker, seedTenant, type TenantFixture } from '@dw/db/testing/fixtures';
import { createMemoryMailer } from '@dw/mail';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createMonitorJobs } from '../src/monitor-jobs.ts';
import { memoryLogger, rows, startDatabase } from './support.ts';

/**
 * The hourly monitor (change add-review-and-scanner task 6.2, 7.1, spec worker-monitoring),
 * with a fake clock: Friday 04/12/2026 10:00 in Vietnam.
 */

type Db = Awaited<ReturnType<typeof startDatabase>>;
const NOW = new Date('2026-12-04T03:00:00Z');
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const before = (ms: number) => new Date(NOW.getTime() - ms);

interface World {
  readonly tenant: TenantFixture;
  readonly managerId: string;
  readonly adminId: string;
  readonly workerId: string;
}

describe('monitor job (task 6.2, D12)', () => {
  let db: Db;
  let app: Database;
  let priceId: string;
  let seq = 0;

  beforeAll(async () => {
    db = await startDatabase();
    app = db.app;
    const { rows: prices } = await app.pool.query<{ id: string }>(
      'select id from model_prices limit 1',
    );
    priceId = prices[0]?.id ?? '';
  });
  afterAll(async () => {
    await db?.stop();
  });

  async function world(
    options: { status?: 'active' | 'probation'; managerRole?: 'manager' | 'admin' } = {},
  ): Promise<World> {
    seq += 1;
    const tenant = await seedTenant(app, `monitor-${seq}`);
    const adminId = await addMember(app, tenant, 'admin', { departmentId: null });
    const managerId =
      options.managerRole === 'admin' ? adminId : await addMember(app, tenant, 'manager');
    const workerId = await addWorker(app, tenant, {
      status: options.status ?? 'active',
      managerMemberId: managerId,
      budgetVnd: 800_000,
      name: `Trợ lý ${seq}`,
    });
    return { tenant, managerId, adminId, workerId };
  }

  const sql = (w: World, statement: string, params: unknown[] = []) =>
    rows(app, w.tenant.companyId, statement, params);

  async function cost(w: World, vnd: number, at: Date) {
    await sql(
      w,
      `insert into cost_entries (company_id, worker_id, provider, model, price_id, input_tokens,
         output_tokens, cache_read_tokens, cache_write_tokens, vnd_per_usd, multiplier_permille,
         real_cost_microvnd, charge_microvnd, created_at)
       values ($1, $2, 'anthropic', 'claude-sonnet-5-5', $3, 1, 1, 0, 0, 25400, 1300, $4, $4, $5)`,
      [w.tenant.companyId, w.workerId, priceId, BigInt(vnd) * 1_000_000n, at],
    );
  }

  /** A finished Task; returns its id. */
  async function task(
    w: World,
    status: 'failed' | 'stopped' | 'cancelled' | 'succeeded',
    finishedAt: Date,
    stopReason: string | null = status === 'succeeded' ? null : 'error',
  ): Promise<string> {
    const [conversation] = await sql(
      w,
      // Closed: one open direct conversation per person and worker.
      `insert into chat_conversations (company_id, worker_id, member_id, status, closed_at)
       values ($1, $2, $3, 'closed', now()) returning id`,
      [w.tenant.companyId, w.workerId, w.tenant.ownerMemberId],
    );
    const [row] = await sql(
      w,
      `insert into tasks (company_id, worker_id, conversation_id, requested_by_member_id, source,
         status, stop_reason, message_count, first_message_at, last_message_at, finished_at)
       values ($1, $2, $3, $4, 'web', $5, $6, 1, $7, $7, $7) returning id`,
      [
        w.tenant.companyId,
        w.workerId,
        conversation?.id,
        w.tenant.ownerMemberId,
        status,
        stopReason,
        finishedAt,
      ],
    );
    return String(row?.id);
  }

  async function denial(w: World, at: Date) {
    const taskId = await task(w, 'failed', at, 'permission_denied');
    await sql(
      w,
      `insert into grant_denials (company_id, task_id, tool, created_at)
       values ($1, $2, 'sheets_update_cells', $3)`,
      [w.tenant.companyId, taskId, at],
    );
  }

  async function activity(
    w: World,
    daysAgo: number,
    counts: { calls?: number; strangers?: number },
  ) {
    await sql(
      w,
      `insert into worker_activity_daily (company_id, worker_id, day, connector_calls, stranger_messages)
       values ($1, $2, ('2026-12-04'::date - $3::int), $4, $5)`,
      [w.tenant.companyId, w.workerId, daysAgo, counts.calls ?? 0, counts.strangers ?? 0],
    );
  }

  async function statusAt(w: World, from: string, to: string, at: Date) {
    await sql(
      w,
      `insert into worker_status_events (company_id, worker_id, kind, from_status, to_status,
         actor_member_id, created_at)
       values ($1, $2, 'status_changed', $3, $4, $5, $6)`,
      [w.tenant.companyId, w.workerId, from, to, w.tenant.ownerMemberId, at],
    );
  }
  const activatedAt = (w: World, at: Date) => statusAt(w, 'probation', 'active', at);

  const alertsOf = (w: World) =>
    sql(w, 'select kind, day::text as day, metrics from worker_alerts order by kind') as Promise<
      { kind: string; day: string; metrics: Record<string, unknown> }[]
    >;

  async function emailOf(w: World, memberId: string): Promise<string> {
    const [row] = await sql(w, 'select email from member_profiles where id = $1', [memberId]);
    return String(row?.email);
  }

  function jobs() {
    const memory = createMemoryMailer();
    const log = memoryLogger();
    const monitor = createMonitorJobs({
      database: app,
      mailer: memory.mailer,
      webOrigin: 'https://app.test',
      logger: log.logger,
    });
    return { monitor, sent: memory.sent, log };
  }

  it('chi phí gấp 4 lần: 20.000đ / ngày, hôm nay 80.000đ → cost_spike với hai con số', async () => {
    const w = await world();
    for (let d = 1; d <= 7; d += 1) await cost(w, 20_000, before(d * DAY));
    await cost(w, 80_000, before(30 * MINUTE));
    await jobs().monitor.run(NOW);
    expect(await alertsOf(w)).toEqual([
      {
        kind: 'cost_spike',
        day: '2026-12-04',
        metrics: { basis: 'average', todayVnd: 80_000, averageVnd: 20_000 },
      },
    ]);
  });

  it('gấp nhiều lần nhưng nhỏ: 5.000đ / ngày, hôm nay 30.000đ → không', async () => {
    const w = await world();
    for (let d = 1; d <= 7; d += 1) await cost(w, 5_000, before(d * DAY));
    await cost(w, 30_000, before(MINUTE));
    await jobs().monitor.run(NOW);
    expect(await alertsOf(w)).toEqual([]);
  });

  it('mới chính thức 1 ngày, ngân sách 800.000đ, hôm nay 250.000đ → theo ngưỡng ngân sách', async () => {
    const w = await world();
    await activatedAt(w, before(DAY));
    await cost(w, 250_000, before(MINUTE));
    await jobs().monitor.run(NOW);
    expect(await alertsOf(w)).toEqual([
      {
        kind: 'cost_spike',
        day: '2026-12-04',
        metrics: { basis: 'budget', todayVnd: 250_000, budgetVnd: 800_000 },
      },
    ]);
  });

  it('chính thức 3 ngày × 30.000đ, hôm nay 50.000đ → không (trung bình 3 ngày, review #87)', async () => {
    const w = await world();
    // Probation spending before the activation is not part of the average.
    await cost(w, 100_000, before(5 * DAY));
    await activatedAt(w, before(3 * DAY + 60 * MINUTE));
    for (let d = 1; d <= 3; d += 1) await cost(w, 30_000, before(d * DAY));
    await cost(w, 50_000, before(MINUTE));
    await jobs().monitor.run(NOW);
    expect(await alertsOf(w)).toEqual([]);
  });

  it('days suspended in the week are not official days; the days before still count', async () => {
    const w = await world();
    // Official 26/11 10:00 → suspended 28/11 10:00 → official again 02/12 10:00 (Vietnam).
    await activatedAt(w, new Date('2026-11-26T03:00:00Z'));
    await statusAt(w, 'active', 'suspended', new Date('2026-11-28T03:00:00Z'));
    await statusAt(w, 'suspended', 'active', new Date('2026-12-02T03:00:00Z'));
    // Official days among 27/11 … 03/12: 27, 28, 02, 03.
    for (const day of ['2026-11-27', '2026-11-28', '2026-12-02', '2026-12-03']) {
      await cost(w, 20_000, new Date(`${day}T02:00:00Z`));
    }
    await cost(w, 60_000, before(MINUTE));
    await jobs().monitor.run(NOW);
    expect(await alertsOf(w)).toEqual([
      {
        kind: 'cost_spike',
        day: '2026-12-04',
        metrics: { basis: 'average', todayVnd: 60_000, averageVnd: 20_000 },
      },
    ]);
  });

  it('5 lỗi trong 40 phút → repeated_failures với số việc và mã lý do, không nội dung', async () => {
    const w = await world();
    for (let i = 0; i < 4; i += 1) await task(w, 'failed', before((5 + i * 10) * MINUTE));
    await task(w, 'stopped', before(2 * MINUTE), 'max_steps');
    // Outside the 60-minute window: not counted.
    await task(w, 'failed', before(90 * MINUTE));
    await jobs().monitor.run(NOW);
    expect(await alertsOf(w)).toEqual([
      {
        kind: 'repeated_failures',
        day: '2026-12-04',
        metrics: { tasks: 5, reasons: ['error', 'max_steps'] },
      },
    ]);
  });

  it('3 lỗi + 4 huỷ → không (việc bị huỷ không tính)', async () => {
    const w = await world();
    for (let i = 0; i < 3; i += 1) await task(w, 'failed', before((i + 1) * MINUTE));
    for (let i = 0; i < 4; i += 1) {
      await task(w, 'cancelled', before((i + 1) * MINUTE), 'approval_expired');
    }
    await jobs().monitor.run(NOW);
    expect(await alertsOf(w)).toEqual([]);
  });

  it('3 lần vượt quyền trong ngày → connector_denials; hôm qua không tính', async () => {
    const w = await world();
    // Spread over the Vietnam day so failures stay under 5 in any hour.
    for (const hours of [1.5, 2.5, 3.5]) await denial(w, before(hours * 60 * MINUTE));
    await denial(w, before(DAY));
    await jobs().monitor.run(NOW);
    expect(await alertsOf(w)).toEqual([
      { kind: 'connector_denials', day: '2026-12-04', metrics: { denials: 3 } },
    ]);
  });

  it('15 lần / ngày, hôm nay 60 → connector_volume', async () => {
    const w = await world();
    for (let d = 1; d <= 7; d += 1) await activity(w, d, { calls: 15 });
    await activity(w, 0, { calls: 60 });
    await jobs().monitor.run(NOW);
    expect(await alertsOf(w)).toEqual([
      {
        kind: 'connector_volume',
        day: '2026-12-04',
        metrics: { calls: 60, averageCalls: 15 },
      },
    ]);
  });

  it('25 tin người lạ → stranger_messages với số tin, không có nội dung tin', async () => {
    const w = await world();
    await activity(w, 0, { strangers: 25 });
    const { monitor, sent } = jobs();
    await monitor.run(NOW);
    expect(await alertsOf(w)).toEqual([
      { kind: 'stranger_messages', day: '2026-12-04', metrics: { messages: 25 } },
    ]);
    expect(sent.map((mail) => mail.subject)).toContain(
      `Cảnh báo Trợ lý ${seq}: Người lạ nhắn bot — Digital Workers`,
    );
    expect(sent[0]?.text).toContain('25 tin từ tài khoản chưa ghép hôm nay.');
  });

  it('worker Thử việc vượt ngưỡng → không cảnh báo, không email', async () => {
    const w = await world({ status: 'probation' });
    await activity(w, 0, { strangers: 40 });
    const { monitor, sent } = jobs();
    await monitor.run(NOW);
    expect(await alertsOf(w)).toEqual([]);
    expect(sent.filter((mail) => mail.text.includes(`Trợ lý ${seq}`))).toEqual([]);
  });

  it('job chạy hai lần → một cảnh báo, mỗi người một email; worker vẫn Chính thức', async () => {
    const w = await world();
    for (let i = 0; i < 5; i += 1) await task(w, 'failed', before((i + 1) * MINUTE));
    const { monitor, sent } = jobs();
    await monitor.run(NOW);
    await monitor.run(new Date(NOW.getTime() + 60 * MINUTE));
    expect((await alertsOf(w)).map((alert) => alert.kind)).toEqual(['repeated_failures']);
    const mine = sent.filter((mail) => mail.subject.includes(`Trợ lý ${seq}:`));
    const expected = [
      await emailOf(w, w.tenant.ownerMemberId),
      await emailOf(w, w.adminId),
      await emailOf(w, w.managerId),
    ].sort();
    expect(mine.map((mail) => mail.to).sort()).toEqual(expected);
    expect(mine[0]?.text).toContain('Worker vẫn đang làm việc');
    const [worker] = await sql(w, 'select status from workers where id = $1', [w.workerId]);
    expect(worker?.status).toBe('active');
  });

  it('người quản lý là Admin → người đó nhận đúng một email', async () => {
    const w = await world({ managerRole: 'admin' });
    await activity(w, 0, { strangers: 21 });
    const { monitor, sent } = jobs();
    await monitor.run(NOW);
    const adminEmail = await emailOf(w, w.adminId);
    expect(sent.filter((mail) => mail.to === adminEmail)).toHaveLength(1);
  });

  it('chỉ người công ty A nhận email cho worker công ty A', async () => {
    const a = await world();
    const b = await world();
    await activity(a, 0, { strangers: 30 });
    const { monitor, sent } = jobs();
    await monitor.run(NOW);
    const ofB = [
      await emailOf(b, b.tenant.ownerMemberId),
      await emailOf(b, b.adminId),
      await emailOf(b, b.managerId),
    ];
    const forA = sent.filter((mail) => mail.subject.includes(`Trợ lý ${seq - 1}:`));
    expect(forA).toHaveLength(3);
    expect(forA.some((mail) => ofB.includes(mail.to))).toBe(false);
    expect(await alertsOf(b)).toEqual([]);
  });

  it('mailer lỗi → cảnh báo vẫn được lưu, không gửi lại, log không có địa chỉ', async () => {
    const w = await world();
    await activity(w, 0, { strangers: 22 });
    const log = memoryLogger();
    let attempts = 0;
    const monitor = createMonitorJobs({
      database: app,
      mailer: {
        send: async () => {
          attempts += 1;
          throw new Error('smtp down');
        },
      },
      webOrigin: 'https://app.test',
      logger: log.logger,
    });
    await monitor.run(NOW);
    const first = attempts;
    expect(first).toBeGreaterThan(0);
    expect((await alertsOf(w)).map((alert) => alert.kind)).toEqual(['stranger_messages']);
    await monitor.run(NOW);
    // The second run sends nothing new for this worker (alerts of other tests are old too).
    expect(attempts).toBe(first);
    const email = await emailOf(w, w.managerId);
    expect(JSON.stringify(log.lines)).not.toContain(email);
  });

  it('a company with no official worker is not visited', async () => {
    const w = await world({ status: 'probation' });
    const { rows: listed } = await app.pool.query<{ company_id: string }>(
      'select company_id from app.monitor_companies()',
    );
    expect(listed.map((row) => row.company_id)).not.toContain(w.tenant.companyId);
  });
});
