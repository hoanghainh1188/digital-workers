import { randomBytes, randomUUID } from 'node:crypto';
import {
  createTelegramChannel,
  deliverMorningReport,
  type TelegramChannel,
  tokenAad,
} from '@dw/channels';
import { type FakeTelegram, startFakeTelegram } from '@dw/channels/testing-telegram';
import { createSecretBox } from '@dw/crypto';
import {
  claimTestSend,
  cleanupMorningReportSends,
  createApproval,
  currentPeriod,
  type Database,
  reportMember,
  withCompany,
} from '@dw/db';
import { addMember, addWorker, seedTenant, type TenantFixture } from '@dw/db/testing/fixtures';
import { createMemoryMailer } from '@dw/mail';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createMorningReportJobs, describeApproval } from '../src/morning-report-jobs.ts';
import { memoryLogger, rows, startDatabase } from './support.ts';

/** Task 5.1: the `morning-report.tick` job (change add-payroll-and-morning-report D5, D7). */

type Db = Awaited<ReturnType<typeof startDatabase>>;
const secrets = createSecretBox(randomBytes(32));
const MINUTE = 60_000;
/** Tuesday 08/12/2026 08:00 in Vietnam: a weekday 08:00 report covers Monday 07/12. */
const NOW = new Date('2026-12-08T01:00:00Z');
/** Monday 07/12/2026 12:00 in Vietnam: inside the period. */
const MONDAY = new Date('2026-12-07T05:00:00Z');
const at = (minutes: number) => new Date(NOW.getTime() + minutes * MINUTE);
const FORBIDDEN = { errorCode: 403, description: 'Forbidden: bot was blocked by the user' };

interface World {
  readonly tenant: TenantFixture;
  readonly workerId: string;
  readonly ownerEmail: string;
}

describe('morning report tick (task 5.1)', () => {
  let db: Db;
  let app: Database;
  let fake: FakeTelegram;
  let telegram: TelegramChannel;

  beforeAll(async () => {
    db = await startDatabase();
    app = db.app;
    fake = await startFakeTelegram();
    telegram = createTelegramChannel({
      database: app,
      secrets,
      apiRoot: fake.apiRoot,
      logger: { warn: () => {} },
      sleep: async () => {},
    });
  });

  afterAll(async () => {
    await fake?.close();
    await db?.stop();
  });

  beforeEach(() => fake.reset());

  function jobs() {
    const mail = createMemoryMailer();
    const log = memoryLogger();
    const job = createMorningReportJobs({
      database: app,
      telegram,
      mailer: mail.mailer,
      webOrigin: 'https://app.dw.test',
      logger: log.logger,
    });
    return { job, sent: mail.sent, log };
  }

  /** A company whose worker finished `done` Tasks on Monday (so the report is not empty). */
  async function world(label: string, options: { balanceVnd?: number; done?: number } = {}) {
    const tenant = await seedTenant(app, label, { balanceVnd: options.balanceVnd ?? 1_000_000 });
    const workerId = await addWorker(app, tenant, { name: 'Minh' });
    const done = options.done ?? 3;
    if (done > 0) {
      await rows(
        app,
        tenant.companyId,
        `insert into tasks (company_id, worker_id, source, status, finished_at)
         select $1, $2, 'schedule', 'succeeded', $3 from generate_series(1, $4)`,
        [tenant.companyId, workerId, MONDAY, done],
      );
    }
    const [owner] = await rows<{ email: string }>(
      app,
      tenant.companyId,
      'select email from member_profiles where id = $1',
      [tenant.ownerMemberId],
    );
    return { tenant, workerId, ownerEmail: owner?.email ?? '' } satisfies World;
  }

  /** An active bot of the worker; `linkTg` links the member to Telegram user `linkTg`. */
  async function bot(w: World, options: { linkTg?: string; memberId?: string } = {}) {
    const botId = 100_000 + Math.floor(Math.random() * 900_000);
    const token = `${botId}:${randomBytes(27).toString('base64url')}`;
    fake.addBot(token, {
      id: botId,
      username: `Bot${botId}`,
      firstName: 'Minh',
      canReadAllGroupMessages: true,
    });
    const channelId = randomUUID();
    const memberId = options.memberId ?? w.tenant.ownerMemberId;
    await rows(
      app,
      w.tenant.companyId,
      `insert into worker_channels (id, company_id, worker_id, kind, status, bot_external_id,
         bot_username, bot_name, token_ciphertext, webhook_secret_hash, connected_by_member_id,
         connected_at)
       values ($1, $2, $3, 'telegram', 'active', $4, $5, 'Minh', $6, '\\x00', $7, now())`,
      [
        channelId,
        w.tenant.companyId,
        w.workerId,
        String(botId),
        `Bot${botId}`,
        secrets.seal(token, tokenAad(channelId)),
        w.tenant.ownerMemberId,
      ],
    );
    if (options.linkTg) {
      await rows(
        app,
        w.tenant.companyId,
        `insert into channel_identities (company_id, member_id, kind, external_user_id, display_name)
         values ($1, $2, 'telegram', $3, 'Chủ')`,
        [w.tenant.companyId, memberId, options.linkTg],
      );
    }
    return channelId;
  }

  async function settings(
    w: World,
    memberId: string,
    options: { channelId?: string | null; minute?: number } = {},
  ) {
    await rows(
      app,
      w.tenant.companyId,
      `insert into morning_report_settings (company_id, member_id, enabled, send_minute, days,
         telegram_worker_channel_id)
       values ($1, $2, true, $3, 'weekdays', $4)
       on conflict (member_id) do update set telegram_worker_channel_id = excluded.telegram_worker_channel_id`,
      [w.tenant.companyId, memberId, options.minute ?? 480, options.channelId ?? null],
    );
  }

  const sendsOf = (w: World, memberId: string) =>
    rows<{
      status: string;
      message_id: string | null;
      chat_id: string | null;
      report_date: string;
    }>(
      app,
      w.tenant.companyId,
      `select status, message_id, chat_id, report_date::text from morning_report_sends
        where member_id = $1 and kind = 'daily'`,
      [memberId],
    );
  const messagesTo = (chatId: string) =>
    fake.callsOf('sendMessage').filter((call) => String(call.payload.chat_id) === chatId);
  const mailTo = (sent: ReadonlyArray<{ to: string; subject: string; text: string }>, to: string) =>
    sent.filter((email) => email.to === to);

  it('two runners on the same tick send one Telegram message', async () => {
    const w = await world('hai-runner');
    const tg = String(700_000 + Math.floor(Math.random() * 100_000));
    const channelId = await bot(w, { linkTg: tg });
    await settings(w, w.tenant.ownerMemberId, { channelId });
    const a = jobs();
    const b = jobs();
    await Promise.all([a.job.tick(NOW), b.job.tick(at(1))]);
    await a.job.tick(at(30));

    const messages = messagesTo(tg);
    expect(messages).toHaveLength(1);
    expect(String(messages[0]?.payload.text)).toContain('Báo cáo sáng · 08/12/2026');
    expect(String(messages[0]?.payload.text)).toContain('3 việc');
    const [send] = await sendsOf(w, w.tenant.ownerMemberId);
    expect(send).toMatchObject({ status: 'sent_telegram', chat_id: tg, report_date: '2026-12-08' });
    expect(send?.message_id).toBeTruthy();
    expect([...mailTo(a.sent, w.ownerEmail), ...mailTo(b.sent, w.ownerEmail)]).toHaveLength(0);
  });

  it('a report with an Approval to decide carries its buttons and keeps their ids', async () => {
    const w = await world('co-nut');
    const tg = String(500_000 + Math.floor(Math.random() * 100_000));
    const channelId = await bot(w, { linkTg: tg });
    await settings(w, w.tenant.ownerMemberId, { channelId });
    const [task] = await rows<{ id: string }>(
      app,
      w.tenant.companyId,
      `insert into tasks (company_id, worker_id, source, status, started_at, heartbeat_at)
       values ($1, $2, 'schedule', 'running', now(), now()) returning id`,
      [w.tenant.companyId, w.workerId],
    );
    const created = await withCompany(app, w.tenant.companyId, (tx) =>
      createApproval(tx, {
        taskId: task?.id ?? '',
        workerId: w.workerId,
        assignerMemberId: null,
        actionKey: 'demo.send',
        payload: { to: 'minhphat.dl@gmail.com', subject: 'Báo giá', body: 'Bình men lam' },
        groups: [{ approver: { kind: 'owner_admin' }, reasons: [{ kind: 'probation' }] }],
      }),
    );
    if (created.kind !== 'created') throw new Error(created.kind);
    const { id, code } = created.approval;
    await jobs().job.tick(NOW);

    const [message] = messagesTo(tg);
    expect(message?.payload.reply_markup).toEqual({
      inline_keyboard: [
        [
          { text: `✅ Đồng ý ${code}`, callback_data: `ap:${id}:a` },
          { text: `❌ Từ chối ${code}`, callback_data: `ap:${id}:r` },
        ],
      ],
    });
    const [send] = await rows<{ approval_ids: string[] }>(
      app,
      w.tenant.companyId,
      `select approval_ids from morning_report_sends where member_id = $1`,
      [w.tenant.ownerMemberId],
    );
    expect(send?.approval_ids).toEqual([id]);

    // A test send of the same data has no buttons and no approval ids (D9).
    const claimed = await withCompany(app, w.tenant.companyId, async (tx) => {
      const member = await reportMember(tx, w.tenant.ownerMemberId);
      if (!member) throw new Error('not a recipient');
      const period = currentPeriod(NOW, member.settings.days);
      const sendId = await claimTestSend(tx, {
        memberId: member.id,
        reportDate: period.reportDate,
        at: NOW,
      });
      return { member, period, sendId: sendId ?? '' };
    });
    const mail = createMemoryMailer();
    const delivery = await deliverMorningReport(
      {
        database: app,
        telegram,
        mailer: mail.mailer,
        webOrigin: 'https://app.dw.test',
        describe: describeApproval,
        logger: { warn: () => {} },
      },
      { companyId: w.tenant.companyId, ...claimed, now: NOW, test: true },
    );
    expect(delivery).toBe('sent_telegram');
    const testMessage = messagesTo(tg).at(-1);
    expect(String(testMessage?.payload.text)).toContain('(gửi thử)');
    expect(testMessage?.payload.reply_markup).toBeUndefined();
  });

  it('a runner down from 07:50 to 09:10 sends nothing that day', async () => {
    const w = await world('runner-dung');
    const { job, sent } = jobs();
    await job.tick(at(-10));
    await job.tick(at(70));
    expect(await sendsOf(w, w.tenant.ownerMemberId)).toEqual([]);
    expect(mailTo(sent, w.ownerEmail)).toHaveLength(0);
  });

  it('the default Owner report goes by email', async () => {
    const w = await world('mac-dinh');
    const { job, sent } = jobs();
    await job.tick(NOW);
    const [email] = mailTo(sent, w.ownerEmail);
    expect(email?.subject).toContain('08/12/2026');
    expect(email?.text).toContain('Minh: 3 việc');
    expect(await sendsOf(w, w.tenant.ownerMemberId)).toMatchObject([{ status: 'sent_email' }]);
  });

  it('Telegram 403 falls back to email at once', async () => {
    const w = await world('telegram-403');
    const tg = String(800_000 + Math.floor(Math.random() * 100_000));
    const channelId = await bot(w, { linkTg: tg });
    await settings(w, w.tenant.ownerMemberId, { channelId });
    fake.failNext('sendMessage', FORBIDDEN);
    const { job, sent } = jobs();
    await job.tick(NOW);
    expect(mailTo(sent, w.ownerEmail)).toHaveLength(1);
    expect(await sendsOf(w, w.tenant.ownerMemberId)).toMatchObject([
      { status: 'sent_email', message_id: null },
    ]);
  });

  it('a recipient who never linked Telegram gets email', async () => {
    const w = await world('chua-ghep');
    const channelId = await bot(w);
    await settings(w, w.tenant.ownerMemberId, { channelId });
    const { job, sent } = jobs();
    await job.tick(NOW);
    expect(fake.callsOf('sendMessage')).toHaveLength(0);
    expect(mailTo(sent, w.ownerEmail)).toHaveLength(1);
  });

  it('a removed bot or a suspended worker sends email instead', async () => {
    const removed = await world('bot-go');
    const suspended = await world('tam-nghi');
    for (const [w, change] of [
      [removed, "update worker_channels set status = 'error'"],
      [suspended, "update workers set status = 'suspended'"],
    ] as const) {
      const tg = String(600_000 + Math.floor(Math.random() * 100_000));
      const channelId = await bot(w, { linkTg: tg });
      await settings(w, w.tenant.ownerMemberId, { channelId });
      await rows(app, w.tenant.companyId, change);
    }
    const { job, sent } = jobs();
    await job.tick(NOW);
    expect(fake.callsOf('sendMessage')).toHaveLength(0);
    expect(mailTo(sent, removed.ownerEmail)).toHaveLength(1);
    expect(mailTo(sent, suspended.ownerEmail)).toHaveLength(1);
  });

  it('a locked recipient or one changed to Nhân viên gets nothing', async () => {
    const w = await world('khoa');
    const admin = await addMember(app, w.tenant, 'admin', { departmentId: null });
    const manager = await addMember(app, w.tenant, 'manager');
    await settings(w, admin);
    await settings(w, manager);
    await rows(
      app,
      w.tenant.companyId,
      "update members set status = 'locked', locked_at = now() where id = $1",
      [admin],
    );
    await rows(app, w.tenant.companyId, "update members set role = 'member' where id = $1", [
      manager,
    ]);
    const { job } = jobs();
    await job.tick(NOW);
    expect(await sendsOf(w, admin)).toEqual([]);
    expect(await sendsOf(w, manager)).toEqual([]);
    expect(await sendsOf(w, w.tenant.ownerMemberId)).toMatchObject([{ status: 'sent_email' }]);
  });

  it('a company with no credit still gets its report and no new CostEntry', async () => {
    const w = await world('het-credit', { balanceVnd: 0, done: 0 });
    const costs = async () =>
      (
        await rows<{ n: number }>(
          app,
          w.tenant.companyId,
          'select count(*)::int as n from cost_entries',
        )
      )[0]?.n;
    const before = await costs();
    const { job, sent } = jobs();
    await job.tick(NOW);
    const [email] = mailTo(sent, w.ownerEmail);
    expect(email?.text).toContain('Công ty đã hết credit');
    expect(await costs()).toBe(before);
  });

  it('an empty period sends no message and no email', async () => {
    const w = await world('rong', { done: 0 });
    const { job, sent } = jobs();
    await job.tick(NOW);
    expect(mailTo(sent, w.ownerEmail)).toHaveLength(0);
    expect(await sendsOf(w, w.tenant.ownerMemberId)).toMatchObject([{ status: 'empty' }]);
  });

  it('the daily cleanup deletes sends older than 400 days, in the company being cleaned only (5.4)', async () => {
    const a = await world('don-a', { done: 0 });
    const b = await world('don-b', { done: 0 });
    const old = async (w: World, days: number) => {
      const [row] = await rows<{ id: string }>(
        app,
        w.tenant.companyId,
        `insert into morning_report_sends (company_id, member_id, kind, status, report_date, created_at)
         values ($1, $2, 'test', 'sent_email', (now() - make_interval(days => $3))::date,
           now() - make_interval(days => $3)) returning id`,
        [w.tenant.companyId, w.tenant.ownerMemberId, days],
      );
      return row?.id ?? '';
    };
    const ids = async (w: World) =>
      (
        await rows<{ id: string }>(app, w.tenant.companyId, 'select id from morning_report_sends')
      ).map((row) => row.id);
    const a401 = await old(a, 401);
    const a399 = await old(a, 399);
    const b401 = await old(b, 401);

    expect(await withCompany(app, a.tenant.companyId, cleanupMorningReportSends)).toBe(1);
    expect(await ids(a)).toEqual([a399]);
    expect(await ids(b)).toEqual([b401]);
    expect(a401).not.toBe('');

    const { job, log } = jobs();
    await job.cleanup();
    expect(await ids(b)).toEqual([]);
    expect(await ids(a)).toEqual([a399]);
    expect(log.lines.at(-1)).toMatchObject({
      level: 'info',
      message: 'morning report cleanup done',
    });
  });
});
