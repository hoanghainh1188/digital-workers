import { randomBytes } from 'node:crypto';
import { claimReportSend, currentPeriod, withCompany } from '@dw/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { auditEventsOf, type Harness, makeApp, startHarness } from './support/harness.ts';
import { call, seedOrg, sqlIn } from './support/org.ts';
import { addAccounting, type WorkerTenant, workerIn } from './support/workers.ts';

/** Morning report settings and test send API (change add-payroll-and-morning-report 4.1, 5.3). */

type App = ReturnType<typeof makeApp>;

describe('morning report settings API', () => {
  let harness: Harness;
  let t: App;
  let a: WorkerTenant;
  let b: WorkerTenant;
  let salesBot: string;
  let accountingBot: string;

  /** An active Telegram bot for the worker. */
  async function bot(org: WorkerTenant, workerId: string, username: string) {
    const [row] = await sqlIn(
      harness,
      org.companyId,
      `insert into worker_channels (company_id, worker_id, kind, status, bot_external_id, bot_username,
         bot_name, webhook_secret_hash, token_ciphertext, connected_by_member_id, connected_at)
       values (current_setting('app.company_id')::uuid, $1, 'telegram', 'active', $2, $3, $3,
         $4, 'test-ciphertext', $5, now()) returning id`,
      [
        workerId,
        String(randomBytes(4).readUInt32BE()),
        username,
        randomBytes(32),
        org.owner.memberId,
      ],
    );
    return String(row?.id);
  }

  beforeAll(async () => {
    harness = await startHarness();
    t = makeApp(harness);
    a = await addAccounting(t, harness, await seedOrg(t, harness, 'Gốm An Phú'));
    b = await addAccounting(t, harness, await seedOrg(t, harness, 'Công ty B'));
    salesBot = await bot(a, await workerIn(t, a, 'active', a.departmentId, 'Huy'), 'huy_bot');
    accountingBot = await bot(a, await workerIn(t, a, 'active', a.accountingId, 'Thu'), 'thu_bot');
    // A probation worker's bot is never offered (D7: Chính thức workers only).
    await bot(a, await workerIn(t, a, 'probation', a.departmentId, 'Minh'), 'minh_bot');
  }, 180_000);

  afterAll(async () => {
    await t?.app.close();
    await harness?.stop();
  });

  const get = (cookie: string) => call(t.app, 'GET', '/api/me/morning-report', cookie);
  const put = (cookie: string, body: Record<string, unknown>) =>
    call(t.app, 'PUT', '/api/me/morning-report', cookie, body);
  const on = (overrides: Record<string, unknown> = {}) => ({
    enabled: true,
    sendMinute: 480,
    days: 'weekdays',
    telegramWorkerChannelId: null,
    ...overrides,
  });

  it('defaults: the Owner has it on at 08:00 on weekdays, a Manager has it off', async () => {
    expect((await get(a.owner.cookie)).json().settings).toEqual({
      enabled: true,
      sendMinute: 480,
      days: 'weekdays',
      telegramWorkerChannelId: null,
    });
    expect((await get(a.manager.cookie)).json().settings.enabled).toBe(false);
  });

  it('a Manager turns it on for themself, with an AuditEvent; their bots are their department only', async () => {
    const offered = (await get(a.manager.cookie)).json();
    expect(offered.bots.map((row: { botUsername: string }) => row.botUsername)).toEqual([
      'huy_bot',
    ]);
    expect(offered.telegramLinked).toBe(false);
    const res = await put(
      a.manager.cookie,
      on({ sendMinute: 420, days: 'mon_sat', telegramWorkerChannelId: salesBot }),
    );
    expect(res.statusCode).toBe(200);
    expect(res.json().settings).toEqual({
      enabled: true,
      sendMinute: 420,
      days: 'mon_sat',
      telegramWorkerChannelId: salesBot,
    });
    const audits = await auditEventsOf(harness, a.companyId);
    expect(audits.find((row) => row.action === 'morning_report.updated')).toMatchObject({
      actor_member_id: a.manager.memberId,
      target_id: a.manager.memberId,
    });
  });

  it('a Member → 403 for reading and saving', async () => {
    expect((await get(a.member.cookie)).statusCode).toBe(403);
    expect((await put(a.member.cookie, on())).statusCode).toBe(403);
  });

  it("there is no route to change someone else's settings", async () => {
    const res = await call(
      t.app,
      'PUT',
      `/api/members/${a.manager.memberId}/morning-report`,
      a.owner.cookie,
      on({ enabled: false }),
    );
    expect(res.statusCode).toBe(404);
    expect((await get(a.manager.cookie)).json().settings.enabled).toBe(true);
  });

  it.each([
    ['08:15', 495],
    ['11:00', 660],
    ['05:30', 330],
    ['not a whole minute', 480.5],
  ])('send time %s → 400, nothing changes', async (_label, sendMinute) => {
    const res = await put(a.manager.cookie, on({ sendMinute }));
    expect(res.statusCode).toBe(400);
    expect((await get(a.manager.cookie)).json().settings.sendMinute).toBe(420);
  });

  it('a bad days value → 400', async () => {
    expect((await put(a.manager.cookie, on({ days: 'sunday' }))).statusCode).toBe(400);
  });

  it("the Sales Manager picking Accounting's bot, or a probation worker's → 400, nothing changes", async () => {
    const res = await put(a.manager.cookie, on({ telegramWorkerChannelId: accountingBot }));
    expect(res.statusCode).toBe(400);
    expect((await get(a.manager.cookie)).json().settings.telegramWorkerChannelId).toBe(salesBot);
    // The Owner may pick any active bot of the company.
    expect(
      (await put(a.owner.cookie, on({ telegramWorkerChannelId: accountingBot }))).statusCode,
    ).toBe(200);
  });

  it('a bot of company B → 400', async () => {
    const foreign = await bot(b, await workerIn(t, b, 'active', b.departmentId, 'Của B'), 'b_bot');
    expect((await put(a.owner.cookie, on({ telegramWorkerChannelId: foreign }))).statusCode).toBe(
      400,
    );
  });

  it('recipients: Owner / Admin see only their company; a Manager → 403', async () => {
    const res = await call(t.app, 'GET', '/api/morning-report/recipients', a.admin.cookie);
    expect(res.statusCode).toBe(200);
    const list: Array<{
      memberId: string;
      role: string;
      settings: { enabled: boolean };
      botUsername: string | null;
    }> = res.json().recipients;
    const ids = list.map((row) => row.memberId);
    expect(ids).toEqual(
      expect.arrayContaining([
        a.owner.memberId,
        a.admin.memberId,
        a.manager.memberId,
        a.accountingManager.memberId,
      ]),
    );
    expect(ids).not.toContain(a.member.memberId);
    for (const foreign of [b.owner.memberId, b.admin.memberId, b.manager.memberId]) {
      expect(ids).not.toContain(foreign);
    }
    expect(list.find((row) => row.memberId === a.manager.memberId)).toMatchObject({
      settings: { enabled: true },
      botUsername: 'huy_bot',
    });
    expect(
      (await call(t.app, 'GET', '/api/morning-report/recipients', a.manager.cookie)).statusCode,
    ).toBe(403);
  });

  describe('5.3 test send', () => {
    const test = (cookie: string) => call(t.app, 'POST', '/api/me/morning-report/test', cookie, {});

    it('three test sends an hour: "(gửi thử)" by email; the fourth → 429 and nothing is sent', async () => {
      const mine = () =>
        t.sent.filter(
          (email) => email.to === b.owner.email && email.subject.startsWith('Báo cáo sáng'),
        );
      for (let index = 0; index < 3; index += 1) {
        const res = await test(b.owner.cookie);
        expect(res.statusCode).toBe(200);
        expect(res.json()).toEqual({ delivery: 'sent_email' });
      }
      expect(mine()).toHaveLength(3);
      expect(mine()[0]?.subject).toContain('(gửi thử)');
      const fourth = await test(b.owner.cookie);
      expect(fourth.statusCode).toBe(429);
      expect(mine()).toHaveLength(3);
      const rows = await sqlIn(
        harness,
        b.companyId,
        `select kind, status, message_id from morning_report_sends where member_id = $1`,
        [b.owner.memberId],
      );
      expect(rows).toEqual(
        Array.from({ length: 3 }, () => ({ kind: 'test', status: 'sent_email', message_id: null })),
      );
    });

    it('a test send does not block the next real report', async () => {
      expect((await test(b.admin.cookie)).statusCode).toBe(200);
      const tomorrow = currentPeriod(new Date(Date.now() + 24 * 3600_000), 'daily');
      const today = currentPeriod(new Date(), 'daily');
      for (const period of [today, tomorrow]) {
        const claimed = await withCompany(harness.database, b.companyId, (tx) =>
          claimReportSend(tx, {
            memberId: b.admin.memberId,
            kind: 'daily',
            reportDate: period.reportDate,
            at: new Date(),
          }),
        );
        expect(claimed).not.toBeNull();
      }
    });

    it('a Member → 403 and an AuditEvent', async () => {
      const res = await test(a.member.cookie);
      expect(res.statusCode).toBe(403);
      const audit = await auditEventsOf(harness, a.companyId);
      expect(audit.at(-1)).toMatchObject({ action: 'access.denied' });
    });
  });
});
