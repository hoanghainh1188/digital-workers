import { randomBytes, randomUUID } from 'node:crypto';
import { createTelegramChannel, type TelegramChannel, tokenAad } from '@dw/channels';
import { type FakeTelegram, startFakeTelegram } from '@dw/channels/testing-telegram';
import { workerActions } from '@dw/connectors';
import type { ScheduleDestination } from '@dw/core';
import { createSecretBox } from '@dw/crypto';
import { createSchedule, type Database, withCompany } from '@dw/db';
import {
  createRecordingApprovalQueue,
  createRecordingScheduleQueue,
  type ScheduleNotifyJob,
} from '@dw/db/queue';
import {
  addMember,
  addWorker,
  seedTenant,
  type TenantFixture,
  type WorkerStatusFixture,
} from '@dw/db/testing/fixtures';
import { createMemoryMailer } from '@dw/mail';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createScheduleJobs } from '../src/schedule-jobs.ts';
import { makeRuntime, rows, startDatabase, taskOf } from './support.ts';

/** Runner side of change add-schedules (tasks 4.1–4.3, 5.1, 5.2), with a fake clock. */

type Db = Awaited<ReturnType<typeof startDatabase>>;
const secrets = createSecretBox(randomBytes(32));
const INSTRUCTION = 'Đọc bảng đơn hàng, nhắc đại lý chưa đặt hàng tuần này.';
const MINUTE = 60_000;
/** Thursday 03/12/2026 20:00 in Vietnam: the clock when schedules are saved. */
const SAVED_AT = new Date('2026-12-03T13:00:00Z');
/** Friday 04/12/2026 08:00 in Vietnam: the first due time of a daily 08:00 schedule. */
const DUE = new Date('2026-12-04T01:00:00Z');
const at = (base: Date, minutes: number) => new Date(base.getTime() + minutes * MINUTE);
const DAY = 24 * 60;

interface World {
  readonly tenant: TenantFixture;
  readonly managerId: string;
  readonly workerId: string;
}

describe('schedules in the runner (add-schedules groups 4–5)', () => {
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

  /** Companies of earlier tests: their schedules are turned off so a tick sees one test only. */
  const earlier: string[] = [];
  beforeEach(async () => {
    fake.reset();
    for (const companyId of earlier) {
      await rows(app, companyId, 'update worker_schedules set enabled = false');
    }
  });

  async function world(
    label: string,
    options: { status?: WorkerStatusFixture; balanceVnd?: number } = {},
  ): Promise<World> {
    const tenant = await seedTenant(app, label, { balanceVnd: options.balanceVnd ?? 1_000_000 });
    earlier.push(tenant.companyId);
    const managerId = await addMember(app, tenant, 'manager', {
      email: `lan-${randomUUID().slice(0, 8)}@gomanphu.vn`,
    });
    const workerId = await addWorker(app, tenant, {
      status: options.status ?? 'active',
      managerMemberId: managerId,
      testers: [tenant.ownerMemberId],
    });
    return { tenant, managerId, workerId };
  }

  /** Runtime + schedule jobs sharing one recording task queue and schedule queue. */
  function runtime() {
    const schedules = createRecordingScheduleQueue();
    const approvalQueue = createRecordingApprovalQueue();
    const rt = makeRuntime(app, {
      extra: {
        channels: { telegram },
        schedules,
        approvals: { actions: workerActions({ demo: true }), queue: approvalQueue },
      },
    });
    const mail = createMemoryMailer();
    const jobs = createScheduleJobs({
      database: app,
      queue: rt.queue,
      schedules,
      channels: { telegram },
      mailer: mail.mailer,
      webOrigin: 'https://app.dw.test',
      logger: rt.log.logger,
    });
    /** Runs every recorded notice job once. */
    async function drainNotices(): Promise<ScheduleNotifyJob[]> {
      const done = [...schedules.jobs];
      schedules.jobs.length = 0;
      for (const job of done) await jobs.notify(job);
      return done;
    }
    return { ...rt, jobs, schedules, approvalQueue, mails: mail.sent, drainNotices };
  }

  async function schedule(
    w: World,
    options: {
      owner?: string;
      destination?: ScheduleDestination;
      chatGroupId?: string | null;
    } = {},
  ): Promise<string> {
    const row = await withCompany(app, w.tenant.companyId, (tx) =>
      createSchedule(tx, {
        companyId: w.tenant.companyId,
        workerId: w.workerId,
        ownerMemberId: options.owner ?? w.tenant.ownerMemberId,
        content: {
          repeat: 'daily',
          weekdays: null,
          monthDay: null,
          minuteOfDay: 480,
          instruction: INSTRUCTION,
          destination: options.destination ?? 'web',
          chatGroupId: options.chatGroupId ?? null,
        },
        now: SAVED_AT,
      }),
    );
    if (!row) throw new Error('schedule not created');
    expect(row.nextRunAt.toISOString()).toBe(DUE.toISOString());
    return row.id;
  }

  const runsOf = (w: World) =>
    rows<{ outcome: string; reason: string | null; task_id: string | null; due_at: Date }>(
      app,
      w.tenant.companyId,
      'select outcome, reason, task_id, due_at from schedule_runs order by due_at, created_at',
    );
  const tasksOf = (w: World) =>
    rows<{ id: string; status: string; source: string; requested_by_member_id: string }>(
      app,
      w.tenant.companyId,
      'select id, status, source, requested_by_member_id from tasks order by created_at',
    );
  const scheduleRow = async (w: World, id: string) =>
    (
      await rows<{
        enabled: boolean;
        failure_streak: number;
        disabled_reason: string | null;
        next_run_at: Date;
      }>(
        app,
        w.tenant.companyId,
        'select enabled, failure_streak, disabled_reason, next_run_at from worker_schedules where id = $1',
        [id],
      )
    )[0];
  /** Makes the schedule due again at `when` (as if a day had passed). */
  const dueAgain = (w: World, id: string, when: Date) =>
    rows(app, w.tenant.companyId, 'update worker_schedules set next_run_at = $1 where id = $2', [
      when,
      id,
    ]);
  const lockMember = (w: World, id: string) =>
    rows(
      app,
      w.tenant.companyId,
      "update members set status = 'locked', locked_at = now() where id = $1",
      [id],
    );

  /** An active bot for the worker; the owner linked to it (Telegram user `ownerTg`). */
  async function bot(w: World, ownerTg: string) {
    const botId = 100_000 + Math.floor(Math.random() * 900_000);
    const token = `${botId}:${randomBytes(27).toString('base64url')}`;
    fake.addBot(token, {
      id: botId,
      username: `Bot${botId}`,
      firstName: 'Minh',
      canReadAllGroupMessages: true,
    });
    const channelId = randomUUID();
    await rows(
      app,
      w.tenant.companyId,
      `with ch as (
         insert into worker_channels (id, company_id, worker_id, kind, status, bot_external_id,
           bot_username, bot_name, token_ciphertext, webhook_secret_hash, connected_by_member_id,
           connected_at)
         values ($1, $2, $3, 'telegram', 'active', $4, $5, 'Minh', $6, '\\x00', $7, now())
         returning id)
       insert into channel_identities (company_id, member_id, kind, external_user_id, display_name)
       values ($2, $7, 'telegram', $8, 'Chủ')`,
      [
        channelId,
        w.tenant.companyId,
        w.workerId,
        String(botId),
        `Bot${botId}`,
        secrets.seal(token, tokenAad(channelId)),
        w.tenant.ownerMemberId,
        ownerTg,
      ],
    );
    return { channelId };
  }

  describe('4.1 the tick', () => {
    it('creates the Task on time (required test): queued, the owner gives it, no catch-up', async () => {
      const w = await world('on-time');
      const rt = runtime();
      const id = await schedule(w);
      await rt.jobs.tick(at(DUE, -1));
      expect(await runsOf(w)).toEqual([]);
      await rt.jobs.tick(at(DUE, 0.5));
      const [task] = await tasksOf(w);
      expect(task).toMatchObject({
        status: 'queued',
        source: 'schedule',
        requested_by_member_id: w.tenant.ownerMemberId,
      });
      expect(rt.queue.runs).toEqual([{ companyId: w.tenant.companyId, taskId: task?.id }]);
      expect(await runsOf(w)).toEqual([
        { outcome: 'task', reason: null, task_id: task?.id, due_at: DUE },
      ]);
      // The next run is tomorrow 08:00, not again now.
      expect((await scheduleRow(w, id))?.next_run_at).toEqual(at(DUE, DAY));
      await rt.jobs.tick(at(DUE, 1));
      expect(await tasksOf(w)).toHaveLength(1);
      // The instruction is the owner's message, with the schedule label (design D5).
      const [message] = await rows<{ role: string; content: string; schedule_label: string }>(
        app,
        w.tenant.companyId,
        'select role, content, schedule_label from task_messages where task_id = $1',
        [task?.id],
      );
      expect(message).toEqual({
        role: 'user',
        content: INSTRUCTION,
        schedule_label: '08:00, Hằng ngày',
      });
      await rt.drain();
      expect((await taskOf(app, w.tenant.companyId, task?.id ?? '')).status).toBe('succeeded');
      expect(JSON.stringify(rt.fake.requests[0]?.prompt)).toContain(INSTRUCTION);
    });

    it('a suspended worker (required test): no Task, no CostEntry, the run is Skipped', async () => {
      const w = await world('paused', { status: 'suspended' });
      const rt = runtime();
      await schedule(w);
      await rt.jobs.tick(at(DUE, 0.5));
      expect(await tasksOf(w)).toEqual([]);
      expect(await rows(app, w.tenant.companyId, 'select id from cost_entries')).toEqual([]);
      expect(await runsOf(w)).toEqual([
        { outcome: 'skipped', reason: 'worker_paused', task_id: null, due_at: DUE },
      ]);
      expect(rt.queue.runs).toEqual([]);
      expect(rt.fake.calls).toEqual([]);
    });

    it('back at work: the missed day is not run afterwards', async () => {
      const w = await world('back');
      const rt = runtime();
      const id = await schedule(w);
      // The runner was down for three days: the next tick runs one due time only.
      await dueAgain(w, id, DUE);
      await rt.jobs.tick(at(DUE, 3 * DAY + 0.5));
      expect(await runsOf(w)).toEqual([
        { outcome: 'skipped', reason: 'late', task_id: null, due_at: DUE },
      ]);
      expect((await scheduleRow(w, id))?.next_run_at).toEqual(at(DUE, 4 * DAY));
    });

    it('runner stopped 07:30–09:15: the 08:00 run is Skipped as late', async () => {
      const w = await world('late');
      const rt = runtime();
      await schedule(w);
      await rt.jobs.tick(at(DUE, 75));
      expect(await runsOf(w)).toEqual([
        { outcome: 'skipped', reason: 'late', task_id: null, due_at: DUE },
      ]);
      expect(await tasksOf(w)).toEqual([]);
    });

    it('previous Task still running → Skipped; previous waiting for approval → a new Task', async () => {
      const w = await world('previous');
      const rt = runtime();
      const id = await schedule(w);
      await rt.jobs.tick(at(DUE, 0.5));
      const [first] = await tasksOf(w);
      await dueAgain(w, id, at(DUE, 15));
      await rt.jobs.tick(at(DUE, 15.5));
      expect((await runsOf(w)).at(-1)).toMatchObject({
        outcome: 'skipped',
        reason: 'previous_running',
      });
      await rows(
        app,
        w.tenant.companyId,
        "update tasks set status = 'waiting_approval' where id = $1",
        [first?.id],
      );
      await dueAgain(w, id, at(DUE, 30));
      await rt.jobs.tick(at(DUE, 30.5));
      expect((await runsOf(w)).at(-1)).toMatchObject({ outcome: 'task' });
      expect(await tasksOf(w)).toHaveLength(2);
    });

    it('two ticks at once → one run, one Task', async () => {
      const w = await world('twice');
      const a = runtime();
      const b = runtime();
      await schedule(w);
      await Promise.all([a.jobs.tick(at(DUE, 0.5)), b.jobs.tick(at(DUE, 0.5))]);
      expect(await tasksOf(w)).toHaveLength(1);
      expect(await runsOf(w)).toHaveLength(1);
    });

    it('a draft worker: no run is recorded, the next time still moves', async () => {
      const w = await world('draft', { status: 'draft' });
      const rt = runtime();
      const id = await schedule(w);
      await rt.jobs.tick(at(DUE, 0.5));
      expect(await runsOf(w)).toEqual([]);
      expect((await scheduleRow(w, id))?.next_run_at).toEqual(at(DUE, DAY));
    });

    it('no credit and a broken destination → Skipped, not counted as a failure', async () => {
      const w = await world('no-credit', { balanceVnd: 0 });
      const rt = runtime();
      // Telegram 1:1 without any bot: the destination is broken too.
      const id = await schedule(w, { destination: 'telegram_dm' });
      await rt.jobs.tick(at(DUE, 0.5));
      expect(await runsOf(w)).toEqual([
        { outcome: 'skipped', reason: 'credit_exhausted', task_id: null, due_at: DUE },
      ]);
      expect((await scheduleRow(w, id))?.failure_streak).toBe(0);
      expect(rt.schedules.jobs).toEqual([]);
    });
  });

  describe('4.2 a scheduled Task through the usual run path', () => {
    it('Telegram 1:1: the answer opens with the schedule line; the instruction never goes out', async () => {
      const w = await world('telegram');
      await bot(w, '9001');
      const rt = runtime();
      rt.fake.reply = { text: 'Đã nhắc 3 đại lý.', inputTokens: 10, outputTokens: 10 };
      await schedule(w, { destination: 'telegram_dm' });
      await rt.jobs.tick(at(DUE, 0.5));
      await rt.drain();
      const sent = fake.callsOf('sendMessage').map((call) => String(call.payload.text));
      expect(sent).toHaveLength(1);
      expect(sent[0]).toBe('Việc theo lịch (08:00, Hằng ngày)\nĐã nhắc 3 đại lý.');
      expect(sent.join()).not.toContain('Đọc bảng đơn hàng');
      expect(fake.callsOf('sendMessage')[0]?.payload.chat_id).toBe('9001');
    });

    it('web chat: no schedule line in the answer (the label sits on the message instead)', async () => {
      const w = await world('web');
      const rt = runtime();
      await schedule(w);
      await rt.jobs.tick(at(DUE, 0.5));
      await rt.drain();
      const [answer] = await rows<{ content: string }>(
        app,
        w.tenant.companyId,
        "select content from task_messages where role = 'worker'",
      );
      expect(answer?.content).toBe('Dạ, em gửi báo giá.');
    });

    it("an action that needs approval becomes the schedule owner's Approval", async () => {
      const w = await world('approval');
      const rt = runtime();
      // The Manager owns this schedule (an owner of the worker's department).
      await schedule(w, { owner: w.managerId });
      rt.fake.script.push({
        inputTokens: 10,
        outputTokens: 10,
        toolCalls: [
          {
            toolName: 'demo_send',
            input: {
              to: 'minhphat.dl@gmail.com',
              subject: 'Nhắc đặt hàng',
              body: 'Anh Phát ơi, tuần này anh chưa đặt hàng.',
              amountVnd: 0,
            },
          },
        ],
      });
      await rt.jobs.tick(at(DUE, 0.5));
      await rt.drain();
      const [approval] = await rows<{ assigner_member_id: string; status: string }>(
        app,
        w.tenant.companyId,
        'select assigner_member_id, status from approvals',
      );
      expect(approval).toEqual({ assigner_member_id: w.managerId, status: 'pending' });
      const [task] = await tasksOf(w);
      expect(task?.status).toBe('waiting_approval');
    });
  });

  describe('4.3 failure streak and notices', () => {
    it('a removed group three days in a row → off after the third, one notice per run', async () => {
      const w = await world('group-gone');
      const rt = runtime();
      // A group the bot left: the destination no longer works.
      const { channelId } = await bot(w, '9002');
      const [group] = await rows<{ id: string }>(
        app,
        w.tenant.companyId,
        `insert into chat_groups (company_id, worker_channel_id, external_chat_id, title, status)
         values ($1, $2, '-100777', 'Đại lý', 'registered') returning id`,
        [w.tenant.companyId, channelId],
      );
      const id = await schedule(w, { destination: 'group', chatGroupId: group?.id ?? null });
      await rows(
        app,
        w.tenant.companyId,
        "update chat_groups set status = 'left', left_reason = 'unregistered' where id = $1",
        [group?.id],
      );
      for (let day = 0; day < 3; day += 1) {
        await dueAgain(w, id, at(DUE, day * DAY));
        await rt.jobs.tick(at(DUE, day * DAY + 0.5));
      }
      const runs = await runsOf(w);
      expect(runs.map((run) => run.reason)).toEqual([
        'destination_unavailable',
        'destination_unavailable',
        'destination_unavailable',
      ]);
      expect(await scheduleRow(w, id)).toMatchObject({
        enabled: false,
        failure_streak: 3,
        disabled_reason: 'failures',
      });
      const jobs = await rt.drainNotices();
      expect(jobs.map((job) => job.disabled)).toEqual([false, false, true]);
      // The manager has no Telegram link: three emails, the last says the schedule is off.
      expect(rt.mails).toHaveLength(3);
      expect(rt.mails[2]?.subject).toContain('Đã tắt lịch');
      expect(rt.mails.every((mail) => !mail.text.includes(INSTRUCTION))).toBe(true);
      expect(rt.mails[0]?.text).toContain('https://app.dw.test/workers/');
      // A retried job tells nobody twice.
      for (const job of jobs) await rt.jobs.notify(job);
      expect(rt.mails).toHaveLength(3);
      const [audit] = await rows<{ actor_member_id: string | null }>(
        app,
        w.tenant.companyId,
        "select actor_member_id from audit_events where action = 'schedule.disabled'",
      );
      expect(audit).toEqual({ actor_member_id: null });
    });

    it('the owner is locked → off at the first run, exactly one notice, no run after', async () => {
      const w = await world('owner-locked');
      const rt = runtime();
      const id = await schedule(w, { owner: w.managerId });
      await lockMember(w, w.managerId);
      // Another manager receives the notice: the locked one is the worker's manager here.
      const other = await addMember(app, w.tenant, 'admin', {
        email: `ha-${randomUUID().slice(0, 8)}@gomanphu.vn`,
      });
      await rows(
        app,
        w.tenant.companyId,
        'update workers set manager_member_id = $1 where id = $2',
        [other, w.workerId],
      );
      await rt.jobs.tick(at(DUE, 0.5));
      expect(await runsOf(w)).toEqual([
        { outcome: 'failed', reason: 'owner_no_access', task_id: null, due_at: DUE },
      ]);
      expect(await scheduleRow(w, id)).toMatchObject({
        enabled: false,
        failure_streak: 1,
        disabled_reason: 'owner_no_access',
      });
      const jobs = await rt.drainNotices();
      expect(jobs).toEqual([
        { companyId: w.tenant.companyId, runId: expect.any(String), disabled: true },
      ]);
      expect(rt.mails).toHaveLength(1);
      expect(rt.mails[0]?.text).toContain('hãy đặt lại');
      await rt.jobs.tick(at(DUE, DAY + 0.5));
      expect(await runsOf(w)).toHaveLength(1);
    });

    it('a failed Task adds one; a successful one resets to 0; Skipped changes nothing', async () => {
      const w = await world('streak');
      const rt = runtime();
      const id = await schedule(w);
      rt.fake.reply = { text: '', inputTokens: 10, outputTokens: 10 };
      await rt.jobs.tick(at(DUE, 0.5));
      await rt.drain();
      expect((await scheduleRow(w, id))?.failure_streak).toBe(1);
      expect(rt.schedules.jobs).toEqual([
        { companyId: w.tenant.companyId, runId: expect.any(String), disabled: false },
      ]);
      await rt.drainNotices();
      expect(rt.mails[0]?.text).toContain('việc bị lỗi');
      rt.fake.reply = { text: 'Xong.', inputTokens: 10, outputTokens: 10 };
      await dueAgain(w, id, at(DUE, DAY));
      await rt.jobs.tick(at(DUE, DAY + 0.5));
      await rt.drain();
      expect((await scheduleRow(w, id))?.failure_streak).toBe(0);
    });

    it('a notice whose email fails is released: the retried job sends it once', async () => {
      const w = await world('notice-retry');
      const rt = runtime();
      await schedule(w, { destination: 'telegram_dm' });
      await rt.jobs.tick(at(DUE, 0.5));
      const [job] = rt.schedules.jobs;
      if (!job) throw new Error('no notice job');
      const sent: string[] = [];
      let down = true;
      const jobs = createScheduleJobs({
        database: app,
        queue: rt.queue,
        schedules: rt.schedules,
        mailer: {
          send: async (mail) => {
            if (down) throw new Error('smtp down');
            sent.push(mail.to);
          },
        },
        webOrigin: 'https://app.dw.test',
        logger: rt.log.logger,
      });
      await expect(jobs.notify(job)).rejects.toThrow('smtp down');
      down = false;
      await jobs.notify(job);
      await jobs.notify(job);
      expect(sent).toHaveLength(1);
    });

    it('a worker without a manager: no notice is sent, a warning is logged', async () => {
      const w = await world('no-manager');
      const rt = runtime();
      await rows(
        app,
        w.tenant.companyId,
        'update workers set manager_member_id = null where id = $1',
        [w.workerId],
      );
      await schedule(w, { destination: 'telegram_dm' });
      await rt.jobs.tick(at(DUE, 0.5));
      await rt.drainNotices();
      expect(rt.mails).toEqual([]);
      expect(rt.log.text()).toContain('worker has no manager');
    });
  });

  describe('5.1 nightly retention (design D11)', () => {
    it('deletes old messages, audit events and runs batch by batch, in every company', async () => {
      const seeded: World[] = [await world('retention-a'), await world('retention-b')];
      for (const w of seeded) {
        const conversation = (
          await rows<{ id: string }>(
            app,
            w.tenant.companyId,
            `insert into chat_conversations (company_id, worker_id, member_id)
             values ($1, $2, $3) returning id`,
            [w.tenant.companyId, w.workerId, w.tenant.ownerMemberId],
          )
        )[0]?.id;
        const [task] = await rows<{ id: string }>(
          app,
          w.tenant.companyId,
          `insert into tasks (company_id, worker_id, conversation_id, requested_by_member_id, source,
             status, message_count, first_message_at, last_message_at, finished_at)
           values ($1, $2, $3, $4, 'web', 'succeeded', 1, now() - interval '91 days',
             now() - interval '91 days', now() - interval '91 days') returning id`,
          [w.tenant.companyId, w.workerId, conversation, w.tenant.ownerMemberId],
        );
        for (const age of ['91 days', '91 days', '91 days', '1 day']) {
          await rows(
            app,
            w.tenant.companyId,
            `insert into task_messages (company_id, conversation_id, task_id, role, content, created_at)
             values ($1, $2, $3, 'notice', 'Tin cũ', now() - $4::interval)`,
            [w.tenant.companyId, conversation, task?.id, age],
          );
        }
        for (const age of ['366 days', '300 days']) {
          await rows(
            app,
            w.tenant.companyId,
            `insert into audit_events (company_id, action, target_type, created_at)
             values ($1, 'test.old', 'test', now() - $2::interval)`,
            [w.tenant.companyId, age],
          );
        }
      }
      const rt = runtime();
      const jobs = createScheduleJobs({
        database: app,
        queue: rt.queue,
        schedules: rt.schedules,
        mailer: createMemoryMailer().mailer,
        webOrigin: 'https://app.dw.test',
        logger: rt.log.logger,
        retentionBatch: 2,
      });
      await jobs.maintenance({ kind: 'retention' }, new Date());
      for (const w of seeded) {
        const messages = await rows<{ age: string }>(
          app,
          w.tenant.companyId,
          "select (created_at > now() - interval '2 days')::text as age from task_messages",
        );
        expect(messages).toEqual([{ age: 'true' }]);
        const audit = await rows(
          app,
          w.tenant.companyId,
          "select id from audit_events where action = 'test.old'",
        );
        expect(audit).toHaveLength(1);
        // The Task stays: only its old messages go.
        expect(await tasksOf(w)).toHaveLength(1);
      }
      // 6 old messages and 2 old audit events, 2 per call: several calls, then one with 0.
      expect(rt.log.text()).toContain('retention cleanup done');
      await jobs.maintenance({ kind: 'retention' }, new Date());
      for (const w of seeded) {
        expect(await rows(app, w.tenant.companyId, 'select id from task_messages')).toHaveLength(1);
      }
    });
  });

  describe('5.2 probation reminder (design D12)', () => {
    /** 08:00 on Friday 04/12/2026, Vietnam time. */
    const MORNING = DUE;
    const endProbation = (w: World, endsOn: string) =>
      rows(
        app,
        w.tenant.companyId,
        `update workers set probation_started_on = '2026-11-01', probation_ends_on = $1 where id = $2`,
        [endsOn, w.workerId],
      );

    it('one email per end date, again after an extension ends; none without a manager', async () => {
      const w = await world('probation', { status: 'probation' });
      const b = await world('probation-b', { status: 'probation' });
      const alone = await world('probation-alone', { status: 'probation' });
      await endProbation(w, '2026-12-01');
      // Company B's probation has not ended yet.
      await endProbation(b, '2026-12-10');
      await endProbation(alone, '2026-12-01');
      await rows(
        app,
        alone.tenant.companyId,
        'update workers set manager_member_id = null where id = $1',
        [alone.workerId],
      );
      const rt = runtime();
      await rt.jobs.maintenance({ kind: 'probation' }, MORNING);
      await rt.jobs.maintenance({ kind: 'probation' }, MORNING);
      expect(rt.mails).toHaveLength(1);
      const [manager] = await rows<{ email: string }>(
        app,
        w.tenant.companyId,
        'select email from member_profiles where id = $1',
        [w.managerId],
      );
      expect(rt.mails[0]?.to).toBe(manager?.email);
      expect(rt.mails[0]?.text).toContain('01/12/2026');
      expect(rt.mails[0]?.text).toContain(`https://app.dw.test/workers/${w.workerId}`);
      expect(rt.log.text()).toContain('probation reminder: no manager');
      // Extended to 03/12, which has ended too: a second email.
      await endProbation(w, '2026-12-03');
      await rt.jobs.maintenance({ kind: 'probation' }, MORNING);
      expect(rt.mails).toHaveLength(2);
      expect(rt.mails[1]?.text).toContain('03/12/2026');
    });

    it('a send that fails records nothing: the next run sends it', async () => {
      const w = await world('probation-smtp', { status: 'probation' });
      await endProbation(w, '2026-12-01');
      const rt = runtime();
      const sent: string[] = [];
      let down = true;
      const jobs = createScheduleJobs({
        database: app,
        queue: rt.queue,
        schedules: rt.schedules,
        mailer: {
          send: async (mail) => {
            if (down) throw new Error('smtp down');
            sent.push(mail.to);
          },
        },
        webOrigin: 'https://app.dw.test',
        logger: rt.log.logger,
      });
      await jobs.maintenance({ kind: 'probation' }, MORNING);
      expect(sent).toEqual([]);
      expect(rt.log.text()).toContain('probation reminder failed');
      down = false;
      await jobs.maintenance({ kind: 'probation' }, MORNING);
      expect(sent).toHaveLength(1);
    });
  });
});
