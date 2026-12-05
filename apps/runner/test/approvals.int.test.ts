import { randomBytes, randomUUID } from 'node:crypto';
import {
  createTelegramChannel,
  receiveMessage,
  type TelegramChannel,
  tokenAad,
} from '@dw/channels';
import { type FakeTelegram, startFakeTelegram } from '@dw/channels/testing-telegram';
import { workerActions } from '@dw/connectors';
import { type ActionDefinition, demoSend } from '@dw/core';
import { createSecretBox } from '@dw/crypto';
import {
  cancelWorkerApprovals,
  type Database,
  decideApproval,
  insertApprovalRule,
  withCompany,
} from '@dw/db';
import { createRecordingApprovalQueue } from '@dw/db/queue';
import { addMember, addWorker, seedTenant, type TenantFixture } from '@dw/db/testing/fixtures';
import { createMemoryMailer } from '@dw/mail';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApprovalJobs } from '../src/approval-jobs.ts';
import { makeRuntime, rows, startDatabase, taskOf } from './support.ts';

/** Runner side of change add-approval-inbox (tasks 4.1–4.5, 5.2) with fake models and Telegram. */

type Db = Awaited<ReturnType<typeof startDatabase>>;
const secrets = createSecretBox(randomBytes(32));
/** These tests run only the demo action: no connector is ever opened. */
const NO_CONNECTORS = { open: secrets.open, connect: () => null };
const OUTSIDE = {
  to: 'minhphat.dl@gmail.com',
  subject: 'Báo giá bình men lam',
  body: 'Gửi anh Phát: bình men lam 285.000đ / chiếc.',
  amountVnd: 285_000,
};
const demoCall = (input: Record<string, unknown> = OUTSIDE) => ({
  inputTokens: 10,
  outputTokens: 10,
  toolCalls: [{ toolName: 'demo_send', input }],
});

interface World {
  readonly tenant: TenantFixture;
  readonly managerId: string;
  readonly workerId: string;
}

describe('approvals in the runner (add-approval-inbox groups 4–5)', () => {
  let db: Db;
  let app: Database;
  let fake: FakeTelegram;
  let telegram: TelegramChannel;
  let execute: ReturnType<typeof vi.spyOn>;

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

  beforeEach(() => {
    fake.reset();
    execute = vi.spyOn(demoSend, 'execute');
  });
  afterEach(() => execute.mockRestore());

  async function world(label: string, status: 'probation' | 'active' = 'active'): Promise<World> {
    const tenant = await seedTenant(app, label, { balanceVnd: 1_000_000 });
    const managerId = await addMember(app, tenant, 'member', {
      email: `lan-${randomUUID().slice(0, 8)}@gomanphu.vn`,
    });
    const workerId = await addWorker(app, tenant, {
      status,
      managerMemberId: managerId,
      testers: [tenant.ownerMemberId],
    });
    return { tenant, managerId, workerId };
  }

  function runtime(actions: readonly ActionDefinition[] = workerActions({ demo: true })) {
    const approvalQueue = createRecordingApprovalQueue();
    const mail = createMemoryMailer();
    const rt = makeRuntime(app, {
      extra: {
        channels: { telegram },
        approvals: { actions, queue: approvalQueue },
      },
    });
    const jobs = createApprovalJobs({
      database: app,
      channel: rt.channel,
      channels: { telegram },
      mailer: mail.mailer,
      webOrigin: 'https://app.dw.test',
      queue: approvalQueue,
      logger: rt.log.logger,
      connectors: NO_CONNECTORS,
    });
    async function drainApprovals(): Promise<void> {
      for (let round = 0; round < 50; round += 1) {
        const job = approvalQueue.jobs.shift();
        if (!job) return;
        await jobs.handle(job);
      }
      throw new Error('approval jobs did not drain');
    }
    return {
      ...rt,
      approvalQueue,
      jobs,
      drainApprovals,
      sentEmails: mail.sent,
      approvalMailer: mail.mailer,
    };
  }

  async function assign(
    rt: ReturnType<typeof runtime>,
    w: World,
    text: string,
    conversationId?: string,
  ) {
    const { result, conversationId: conversation } = await rt.say(
      w.tenant.companyId,
      w.workerId,
      w.tenant.ownerMemberId,
      text,
      conversationId,
    );
    if (result.kind !== 'stored' || !result.taskId) throw new Error('not accepted');
    await rt.drain();
    return { taskId: result.taskId, conversationId: conversation };
  }

  const approvalsOf = (w: World) =>
    rows<{ id: string; code: string; status: string; task_id: string }>(
      app,
      w.tenant.companyId,
      'select id, code, status, task_id from approvals order by created_at',
    );
  const messagesOf = (w: World, conversationId: string) =>
    rows<{ role: string; content: string }>(
      app,
      w.tenant.companyId,
      'select role, content from task_messages where conversation_id = $1 order by seq',
      [conversationId],
    );

  /** demo.send needs approval only for people outside the company (the mandatory rule). */
  const insideOnlyRule = (w: World) =>
    withCompany(app, w.tenant.companyId, (tx) =>
      insertApprovalRule(tx, {
        workerId: w.workerId,
        input: {
          actionKey: 'demo.send',
          condition: { kind: 'external_recipient' },
          approver: { kind: 'manager' },
        },
        mandatory: true,
        createdByMemberId: w.tenant.ownerMemberId,
      }),
    );
  const managerEmail = async (w: World) =>
    (
      await rows<{ email: string }>(
        app,
        w.tenant.companyId,
        'select email from member_profiles where id = $1',
        [w.managerId],
      )
    )[0]?.email ?? '';
  const actionAudits = (w: World) =>
    rows(
      app,
      w.tenant.companyId,
      "select action, actor_member_id, target_type, target_id, fields from audit_events where action like 'action.%' order by created_at",
    );

  describe('4.1 an action with a rule does not run before approval (required test)', () => {
    it('stops the Task, executes nothing, calls the model once, tells the assigner', async () => {
      const w = await world('required');
      const rt = runtime();
      rt.fake.script.push(demoCall());
      const { taskId, conversationId } = await assign(rt, w, 'Gửi báo giá cho anh Phát nhé');
      expect(execute).not.toHaveBeenCalled();
      expect((await taskOf(app, w.tenant.companyId, taskId)).status).toBe('waiting_approval');
      expect(rt.fake.requests).toHaveLength(1);
      expect(rt.fake.requests[0]?.toolNames).toContain('demo_send');
      const [approval] = await approvalsOf(w);
      expect(approval).toMatchObject({ status: 'pending', task_id: taskId });
      const last = (await messagesOf(w, conversationId)).at(-1);
      expect(last?.role).toBe('notice');
      expect(last?.content).toMatch(/^Việc này cần .+ duyệt\. .+ làm tiếp khi được duyệt\.$/);
      expect(last?.content).not.toContain('minhphat');
      expect(rt.approvalQueue.jobs.map((job) => job.kind)).toEqual(['notify']);
    });

    it('a second action call in the same step is not run (one Approval only)', async () => {
      const w = await world('two-calls');
      const rt = runtime();
      rt.fake.script.push({
        inputTokens: 10,
        outputTokens: 10,
        toolCalls: [
          { toolName: 'demo_send', input: OUTSIDE },
          { toolName: 'demo_send', input: { ...OUTSIDE, subject: 'Thư thứ hai' } },
        ],
      });
      await assign(rt, w, 'Gửi hai thư');
      expect(await approvalsOf(w)).toHaveLength(1);
      expect(execute).not.toHaveBeenCalled();
    });

    it('wrong parameters: no Approval, the model gets an error and goes on', async () => {
      const w = await world('bad-params');
      const rt = runtime();
      rt.fake.script.push(demoCall({ ...OUTSIDE, to: 'anh Phát' }));
      const { taskId } = await assign(rt, w, 'Gửi cho anh Phát');
      expect(await approvalsOf(w)).toHaveLength(0);
      expect(rt.fake.requests).toHaveLength(2);
      expect(JSON.stringify(rt.fake.requests[1]?.prompt)).toContain(
        'Tham số của hành động không hợp lệ',
      );
      expect((await taskOf(app, w.tenant.companyId, taskId)).status).toBe('succeeded');
    });

    it('no rule matches: the action runs at once and the loop goes on', async () => {
      const w = await world('no-rule');
      await withCompany(app, w.tenant.companyId, (tx) =>
        insertApprovalRule(tx, {
          workerId: w.workerId,
          input: {
            actionKey: 'demo.send',
            condition: { kind: 'external_recipient' },
            approver: { kind: 'manager' },
          },
          mandatory: true,
          createdByMemberId: w.tenant.ownerMemberId,
        }),
      );
      const [inside] = await rows<{ email: string }>(
        app,
        w.tenant.companyId,
        'select email from member_profiles where id = $1',
        [w.managerId],
      );
      const rt = runtime();
      rt.fake.script.push(demoCall({ ...OUTSIDE, to: inside?.email ?? '' }));
      const { taskId } = await assign(rt, w, 'Gửi cho chị Lan');
      expect(execute).toHaveBeenCalledTimes(1);
      expect(await approvalsOf(w)).toHaveLength(0);
      expect((await taskOf(app, w.tenant.companyId, taskId)).status).toBe('succeeded');
    });

    it('no approval needed: decided (action.started) in the step, run after it commits, then action.finished', async () => {
      const w = await world('after-commit');
      const rt = runtime();
      await insideOnlyRule(w);
      const seenAtRun: number[] = [];
      execute.mockImplementation(async () => {
        // Another connection sees the committed decision while the action runs.
        seenAtRun.push((await actionAudits(w)).length);
        return { ok: true, text: 'đã gửi (thử)' };
      });
      rt.fake.script.push(demoCall({ ...OUTSIDE, to: await managerEmail(w) }));
      const { taskId } = await assign(rt, w, 'Gửi cho chị Lan');
      expect(seenAtRun).toEqual([1]);
      const row = {
        actor_member_id: null,
        target_type: 'task',
        target_id: taskId,
        fields: ['action:demo.send'],
      };
      expect(await actionAudits(w)).toEqual([
        { action: 'action.started', ...row },
        { action: 'action.finished', ...row },
      ]);
      expect(JSON.stringify(rt.fake.requests[1]?.prompt)).toContain('đã gửi (thử)');
    });

    it('a later tool of the same step fails: the step rolls back, the action never runs, no audit', async () => {
      const w = await world('rollback');
      await insideOnlyRule(w);
      const broken: ActionDefinition = {
        ...(demoSend as unknown as ActionDefinition),
        key: 'demo.broken',
        toolName: 'demo_broken',
        params: {
          safeParse: () => {
            throw new Error('tool broke');
          },
        } as unknown as ActionDefinition['params'],
      };
      const rt = runtime([...workerActions({ demo: true }), broken]);
      rt.fake.script.push({
        inputTokens: 10,
        outputTokens: 10,
        toolCalls: [
          { toolName: 'demo_send', input: { ...OUTSIDE, to: await managerEmail(w) } },
          { toolName: 'demo_broken', input: {} },
        ],
      });
      const { taskId } = await assign(rt, w, 'Gửi cho chị Lan');
      expect(execute).not.toHaveBeenCalled();
      expect(await actionAudits(w)).toEqual([]);
      expect((await taskOf(app, w.tenant.companyId, taskId)).status).toBe('failed');
    });

    it('an action that throws or runs too long: an error result for the model, never re-run', async () => {
      const w = await world('throws');
      const rt = runtime();
      await insideOnlyRule(w);
      execute.mockRejectedValue(new Error('connector down'));
      rt.fake.script.push(demoCall({ ...OUTSIDE, to: await managerEmail(w) }));
      const { taskId } = await assign(rt, w, 'Gửi cho chị Lan');
      expect(execute).toHaveBeenCalledTimes(1);
      expect(JSON.stringify(rt.fake.requests[1]?.prompt)).toContain('không chắc việc đã được làm');
      expect((await actionAudits(w)).map((row) => (row as { action: string }).action)).toEqual([
        'action.started',
        'action.failed',
      ]);
      expect((await taskOf(app, w.tenant.companyId, taskId)).status).toBe('succeeded');
    });

    it('without DEMO_ACTIONS the worker has no demo_send tool', async () => {
      const w = await world('no-demo');
      const rt = makeRuntime(app);
      await rt.say(w.tenant.companyId, w.workerId, w.tenant.ownerMemberId, 'Xin chào');
      await rt.drain();
      expect(rt.fake.requests[0]?.toolNames).not.toContain('demo_send');
    });
  });

  describe('4.1b no duplicate Approval (#194)', () => {
    it('same call again → one Approval, "đã có yêu cầu duyệt <mã>"; the new Task sees the pending code; other parameters → new Approval', async () => {
      const w = await world('dedupe');
      const rt = runtime();
      rt.fake.script.push(demoCall());
      const first = await assign(rt, w, 'Gửi báo giá cho anh Phát nhé');
      const [approval] = await approvalsOf(w);
      // 2.4: the waiting Task does not hold the conversation; the next one runs now.
      rt.fake.script.push(demoCall(), {
        text: 'Dạ, việc đó đang chờ duyệt ạ.',
        inputTokens: 5,
        outputTokens: 5,
      });
      const second = await assign(rt, w, 'Gửi lại báo giá cho anh Phát nhé', first.conversationId);
      expect(await approvalsOf(w)).toHaveLength(1);
      expect(execute).not.toHaveBeenCalled();
      const prompt = JSON.stringify(rt.fake.requests.at(-2));
      expect(prompt).toContain('approvals:pending');
      expect(prompt).toContain(approval?.code ?? '?');
      expect(JSON.stringify(rt.fake.requests.at(-1)?.prompt)).toContain(
        `đã có yêu cầu duyệt ${approval?.code}`,
      );
      expect((await taskOf(app, w.tenant.companyId, second.taskId)).status).toBe('succeeded');

      rt.fake.script.push(demoCall({ ...OUTSIDE, body: 'Nội dung khác' }));
      await assign(rt, w, 'Gửi bản khác', first.conversationId);
      expect(await approvalsOf(w)).toHaveLength(2);
    });
  });

  describe('4.2–4.3 approved → executed exactly once, no model call', () => {
    it('runs once even when execute is delivered twice; Task Xong; fixed sentence; no CostEntry', async () => {
      const w = await world('execute');
      const rt = runtime();
      rt.fake.script.push(demoCall());
      const { taskId, conversationId } = await assign(rt, w, 'Gửi báo giá');
      const [approval] = await approvalsOf(w);
      await rt.drainApprovals();
      const costs = async () =>
        (
          await rows(app, w.tenant.companyId, 'select id from cost_entries where task_id = $1', [
            taskId,
          ])
        ).length;
      const before = await costs();
      const outcome = await withCompany(app, w.tenant.companyId, (tx) =>
        decideApproval(
          tx,
          {
            approvalId: approval?.id ?? '',
            memberId: w.managerId,
            decision: 'approve',
            via: 'web',
          },
          { queue: rt.approvalQueue },
        ),
      );
      expect(outcome).toMatchObject({ kind: 'recorded', status: 'approved' });
      const executeJob = rt.approvalQueue.jobs.find((job) => job.kind === 'execute');
      if (executeJob) rt.approvalQueue.jobs.push({ ...executeJob });
      await rt.drainApprovals();
      expect(execute).toHaveBeenCalledTimes(1);
      expect((await taskOf(app, w.tenant.companyId, taskId)).status).toBe('succeeded');
      expect((await approvalsOf(w))[0]?.status).toBe('done');
      expect(await costs()).toBe(before);
      expect(rt.fake.requests).toHaveLength(1);
      const last = (await messagesOf(w, conversationId)).at(-1);
      expect(last).toMatchObject({ role: 'worker' });
      expect(last?.content).toMatch(
        / đã đồng ý\. Đã gửi \(thử\) tin "Báo giá bình men lam" tới minhphat\.dl@gmail\.com\.$/,
      );
    });

    it('execute failing → Task Lỗi, a notice, never run again', async () => {
      const w = await world('fail');
      const rt = runtime();
      execute.mockResolvedValue({ ok: false, error: 'boom' });
      rt.fake.script.push(demoCall());
      const { taskId, conversationId } = await assign(rt, w, 'Gửi báo giá');
      const [approval] = await approvalsOf(w);
      await withCompany(app, w.tenant.companyId, (tx) =>
        decideApproval(
          tx,
          {
            approvalId: approval?.id ?? '',
            memberId: w.managerId,
            decision: 'approve',
            via: 'web',
          },
          { queue: rt.approvalQueue },
        ),
      );
      await rt.drainApprovals();
      expect((await taskOf(app, w.tenant.companyId, taskId)).status).toBe('failed');
      expect((await approvalsOf(w))[0]?.status).toBe('failed');
      expect((await messagesOf(w, conversationId)).at(-1)?.content).toContain('có lỗi');
      rt.approvalQueue.jobs.push({
        kind: 'execute',
        companyId: w.tenant.companyId,
        approvalId: approval?.id ?? '',
      });
      await rt.drainApprovals();
      expect(execute).toHaveBeenCalledTimes(1);
    });

    it('reject → Task Đã huỷ and the assigner gets "… từ chối: "…"."', async () => {
      const w = await world('reject');
      const rt = runtime();
      rt.fake.script.push(demoCall());
      const { taskId, conversationId } = await assign(rt, w, 'Gửi báo giá');
      const [approval] = await approvalsOf(w);
      await withCompany(app, w.tenant.companyId, (tx) =>
        decideApproval(
          tx,
          {
            approvalId: approval?.id ?? '',
            memberId: w.managerId,
            decision: 'reject',
            via: 'web',
            reason: 'Đã gọi điện rồi',
          },
          { queue: rt.approvalQueue },
        ),
      );
      await rt.drainApprovals();
      expect(await taskOf(app, w.tenant.companyId, taskId)).toMatchObject({
        status: 'cancelled',
        stopReason: 'approval_rejected',
      });
      expect((await messagesOf(w, conversationId)).at(-1)?.content).toMatch(
        /từ chối: "Đã gọi điện rồi"\.$/,
      );
      expect(execute).not.toHaveBeenCalled();
    });
  });

  describe('4.4 the 24 / 72-hour sweep', () => {
    it('after 72 hours the Task is cancelled and the assigner is told (required test)', async () => {
      const w = await world('expire');
      const rt = runtime();
      rt.fake.script.push(demoCall());
      const { taskId, conversationId } = await assign(rt, w, 'Gửi báo giá');
      const [approval] = await approvalsOf(w);
      await rt.drainApprovals();
      await db.owner.pool.query(
        `update approvals set created_at = now() - interval '73 hours',
           remind_at = now() - interval '49 hours', reminded_at = now() - interval '49 hours',
           expires_at = now() - interval '1 hour' where id = $1`,
        [approval?.id],
      );
      await rt.jobs.sweep();
      await rt.jobs.sweep();
      await rt.drainApprovals();
      expect((await approvalsOf(w))[0]?.status).toBe('expired');
      expect(await taskOf(app, w.tenant.companyId, taskId)).toMatchObject({
        status: 'cancelled',
        stopReason: 'approval_expired',
      });
      const notices = (await messagesOf(w, conversationId)).filter(
        (message) => message.content === 'Quá 72 giờ không ai duyệt, việc đã hủy.',
      );
      expect(notices).toHaveLength(1);
      expect(execute).not.toHaveBeenCalled();
      // The manager, told by email, hears that it was cancelled (once, however often it sweeps).
      expect(rt.sentEmails.map((email) => email.subject)).toEqual([
        expect.stringContaining('Cần duyệt việc'),
        expect.stringContaining('đã hủy vì quá 72 giờ'),
      ]);
    });

    it('reminds once after 24 hours, the same way as the first notice, however often it sweeps', async () => {
      const w = await world('remind');
      const rt = runtime();
      rt.fake.script.push(demoCall());
      await assign(rt, w, 'Gửi báo giá');
      const [approval] = await approvalsOf(w);
      await rt.drainApprovals();
      expect(rt.sentEmails).toHaveLength(1);
      await db.owner.pool.query(
        `update approvals set remind_at = now() - interval '1 minute' where id = $1`,
        [approval?.id],
      );
      for (let index = 0; index < 3; index += 1) await rt.jobs.sweep();
      expect(rt.sentEmails).toHaveLength(2);
      expect(rt.sentEmails[1]?.subject).toContain('Nhắc');
      const notices = await rows<{ kind: string; via: string }>(
        app,
        w.tenant.companyId,
        'select kind, via from approval_notifications where approval_id = $1 order by created_at',
        [approval?.id],
      );
      expect(notices).toEqual([
        { kind: 'notify', via: 'email' },
        { kind: 'remind', via: 'email' },
      ]);
    });
  });

  it('4.5 suspending the worker cancels a pending Approval (through the API transaction helper)', async () => {
    // The API calls cancelWorkerApprovals in its transition transaction; covered in apps/api.
    // Here: a click after it gets already_decided and nothing runs.
    const w = await world('suspend');
    const rt = runtime();
    rt.fake.script.push(demoCall());
    await assign(rt, w, 'Gửi báo giá');
    const [approval] = await approvalsOf(w);
    await rows(app, w.tenant.companyId, "update workers set status = 'suspended' where id = $1", [
      w.workerId,
    ]);
    await withCompany(app, w.tenant.companyId, (tx) =>
      cancelWorkerApprovals(tx, w.workerId, 'worker_suspended'),
    );
    const click = await withCompany(app, w.tenant.companyId, (tx) =>
      decideApproval(
        tx,
        {
          approvalId: approval?.id ?? '',
          memberId: w.managerId,
          decision: 'approve',
          via: 'telegram',
        },
        { queue: rt.approvalQueue },
      ),
    );
    expect(click.kind).toBe('already_decided');
    expect(execute).not.toHaveBeenCalled();
  });

  it('a failed email is retried by the job: the claim is released, the manager is told once', async () => {
    const w = await world('mail-retry');
    const rt = runtime();
    rt.fake.script.push(demoCall());
    await assign(rt, w, 'Gửi báo giá');
    const job = rt.approvalQueue.jobs.shift();
    if (!job) throw new Error('no notify job');
    let failures = 1;
    const sent: string[] = [];
    const flaky = createApprovalJobs({
      database: app,
      channel: rt.channel,
      mailer: {
        send: async (email) => {
          if (failures > 0) {
            failures -= 1;
            throw new Error('smtp down');
          }
          sent.push(email.to);
        },
        close: () => {},
      } as Parameters<typeof createApprovalJobs>[0]['mailer'],
      webOrigin: 'https://app.dw.test',
      queue: rt.approvalQueue,
      logger: rt.log.logger,
      connectors: NO_CONNECTORS,
    });
    await expect(flaky.handle(job)).rejects.toThrow('smtp down');
    await flaky.handle(job);
    await flaky.handle(job);
    expect(sent).toHaveLength(1);
    const notices = await rows(
      app,
      w.tenant.companyId,
      "select id from approval_notifications where kind = 'notify'",
    );
    expect(notices).toHaveLength(1);
  });

  describe('5.2 telling approvers (design D8)', () => {
    async function withBot(w: World, managerTelegram: string | null) {
      const botId = 100_000 + Math.floor(Math.random() * 900_000);
      const token = `${botId}:${randomBytes(27).toString('base64url')}`;
      fake.addBot(token, {
        id: botId,
        username: `Bot${botId}`,
        firstName: 'An',
        canReadAllGroupMessages: true,
      });
      const channelId = randomUUID();
      await rows(
        app,
        w.tenant.companyId,
        `insert into worker_channels (id, company_id, worker_id, kind, status, bot_external_id, bot_username, bot_name,
           token_ciphertext, webhook_secret_hash, connected_by_member_id, connected_at)
         values ($1, $2, $3, 'telegram', 'active', $4, $5, 'An', $6, '\\x00', $7, now())`,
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
      if (managerTelegram) {
        await rows(
          app,
          w.tenant.companyId,
          `insert into channel_identities (company_id, member_id, kind, external_user_id, display_name)
           values ($1, $2, 'telegram', $3, 'Lan')`,
          [w.tenant.companyId, w.managerId, managerTelegram],
        );
      }
      return { channelId, token };
    }

    it('worker Thử việc → email with code and link, no Telegram (#146)', async () => {
      const w = await world('probation', 'probation');
      await withBot(w, '7001');
      const rt = runtime();
      rt.fake.script.push(demoCall());
      await assign(rt, w, 'Gửi báo giá');
      await rt.drainApprovals();
      expect(fake.callsOf('sendMessage')).toHaveLength(0);
      expect(rt.sentEmails).toHaveLength(1);
      const [approval] = await approvalsOf(w);
      expect(rt.sentEmails[0]?.text).toContain(approval?.code ?? '?');
      expect(rt.sentEmails[0]?.text).toContain(`https://app.dw.test/approvals/${approval?.id}`);
      expect(rt.sentEmails[0]?.text).not.toContain('minhphat');
    });

    it('active worker with a bot: the manager gets a private message with buttons holding only ids', async () => {
      const w = await world('telegram');
      await withBot(w, '7002');
      const rt = runtime();
      rt.fake.script.push(demoCall());
      await assign(rt, w, 'Gửi báo giá');
      await rt.drainApprovals();
      const [message] = fake.callsOf('sendMessage');
      expect(message?.payload.chat_id).toBe('7002');
      const [approval] = await approvalsOf(w);
      expect(String(message?.payload.text)).toContain(approval?.code ?? '?');
      const keyboard = JSON.stringify(message?.payload.reply_markup);
      expect(keyboard).toContain(`ap:${approval?.id}:a`);
      expect(keyboard).toContain(`ap:${approval?.id}:r`);
      expect(keyboard).not.toContain('minhphat');
      expect(rt.sentEmails).toHaveLength(0);
    });

    it('delivered on Telegram, then the job fails: the claim is kept, the retry never sends twice (#164)', async () => {
      const w = await world('telegram-kept');
      await withBot(w, '7005');
      const rt = runtime();
      rt.fake.script.push(demoCall());
      await assign(rt, w, 'Gửi báo giá');
      const job = rt.approvalQueue.jobs.shift();
      if (!job) throw new Error('no notify job');
      // The first transaction after the message went out (storing its id) fails once.
      let broken = false;
      const database = {
        db: {
          transaction: ((fn: never) => {
            if (!broken && fake.callsOf('sendMessage').length > 0) {
              broken = true;
              return Promise.reject(new Error('db blip'));
            }
            return app.db.transaction(fn);
          }) as typeof app.db.transaction,
        },
      } as unknown as Database;
      const jobs = createApprovalJobs({
        database,
        channel: rt.channel,
        channels: { telegram },
        mailer: rt.approvalMailer,
        webOrigin: 'https://app.dw.test',
        queue: rt.approvalQueue,
        logger: rt.log.logger,
        connectors: NO_CONNECTORS,
      });
      await expect(jobs.handle(job)).rejects.toThrow('db blip');
      await jobs.handle(job);
      expect(fake.callsOf('sendMessage')).toHaveLength(1);
      expect(rt.sentEmails).toHaveLength(0);
    });

    it('Telegram refuses (403: never wrote to the bot) → email, and the reminder goes by email too', async () => {
      const w = await world('tg-403');
      await withBot(w, '7003');
      const rt = runtime();
      rt.fake.script.push(demoCall());
      await assign(rt, w, 'Gửi báo giá');
      fake.failNext('sendMessage', {
        errorCode: 403,
        description: "Forbidden: bot can't initiate conversation with a user",
      });
      await rt.drainApprovals();
      expect(rt.sentEmails).toHaveLength(1);
      const [approval] = await approvalsOf(w);
      await db.owner.pool.query(
        `update approvals set remind_at = now() - interval '1 minute' where id = $1`,
        [approval?.id],
      );
      await rt.jobs.sweep();
      expect(rt.sentEmails).toHaveLength(2);
      expect(fake.callsOf('sendMessage')).toHaveLength(1);
    });

    it('after approval on the web, the Telegram request is edited to "Đã đồng ý · <mã>" without buttons', async () => {
      const w = await world('sync');
      await withBot(w, '7004');
      const rt = runtime();
      rt.fake.script.push(demoCall());
      await assign(rt, w, 'Gửi báo giá');
      await rt.drainApprovals();
      const [approval] = await approvalsOf(w);
      await withCompany(app, w.tenant.companyId, (tx) =>
        decideApproval(
          tx,
          {
            approvalId: approval?.id ?? '',
            memberId: w.managerId,
            decision: 'approve',
            via: 'web',
          },
          { queue: rt.approvalQueue },
        ),
      );
      await rt.drainApprovals();
      const edits = fake.callsOf('editMessageText');
      expect(edits.length).toBeGreaterThanOrEqual(1);
      expect(String(edits.at(-1)?.payload.text)).toMatch(
        new RegExp(`^Đã đồng ý · ${approval?.code}`),
      );
      expect(edits.at(-1)?.payload.reply_markup).toEqual({ inline_keyboard: [] });
    });

    it('a Task given in a Telegram group: the group hears only "Việc này cần … duyệt", no content', async () => {
      const w = await world('group');
      const { channelId } = await withBot(w, '7005');
      const [group] = await rows<{ id: string }>(
        app,
        w.tenant.companyId,
        `insert into chat_groups (company_id, worker_channel_id, external_chat_id, title, status)
         values ($1, $2, '-1007', 'Kinh doanh', 'registered') returning id`,
        [w.tenant.companyId, channelId],
      );
      const [conversation] = await rows<{ id: string }>(
        app,
        w.tenant.companyId,
        `insert into chat_conversations (company_id, worker_id, kind, worker_channel_id, external_chat_id, chat_group_id)
         values ($1, $2, 'telegram', $3, '-1007', $4) returning id`,
        [w.tenant.companyId, w.workerId, channelId, group?.id],
      );
      const rt = runtime();
      rt.fake.script.push(demoCall());
      await receiveMessage(
        { database: app, queue: rt.queue, window: { gapMs: 0, maxMs: 0, maxMessages: 20 } },
        {
          companyId: w.tenant.companyId,
          workerId: w.workerId,
          memberId: w.tenant.ownerMemberId,
          conversationId: conversation?.id ?? '',
          text: '@bot gửi báo giá cho anh Phát',
          clientMessageId: randomUUID(),
          source: 'telegram',
          channel: 'real',
          senderMemberId: w.tenant.ownerMemberId,
          externalMessageId: '55',
        },
      );
      await rt.drain();
      await rt.drainApprovals();
      const toGroup = fake
        .callsOf('sendMessage')
        .filter((call) => String(call.payload.chat_id) === '-1007');
      expect(toGroup).toHaveLength(1);
      expect(String(toGroup[0]?.payload.text)).toMatch(/^Việc này cần .+ duyệt\./);
      expect(String(toGroup[0]?.payload.text)).not.toContain('minhphat');
      expect(toGroup[0]?.payload.reply_markup).toBeUndefined();
      const toManager = fake
        .callsOf('sendMessage')
        .filter((call) => String(call.payload.chat_id) === '7005');
      expect(toManager).toHaveLength(1);
      expect(JSON.stringify(toManager[0]?.payload.reply_markup)).toContain('ap:');
    });
  });
});
