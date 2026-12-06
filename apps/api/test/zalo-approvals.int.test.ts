import { randomBytes, randomUUID } from 'node:crypto';
import { type FakeZalo, startFakeZalo } from '@dw/channels/testing-zalo';
import { DEFAULT_COALESCE_WINDOW, type RequiredGroup } from '@dw/core';
import {
  createApproval,
  insertMessage,
  joinOrCreateTask,
  lockConversation,
  openConversation,
  tasks,
  withCompany,
} from '@dw/db';
import { eq, sql } from '@dw/db/drizzle';
import { createRecordingApprovalQueue } from '@dw/db/queue';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { auditEventsOf, type Harness, makeApp, startHarness } from './support/harness.ts';
import { call, type OrgTenant, seedOrg, sqlIn } from './support/org.ts';
import { workerIn } from './support/workers.ts';

/** Approval commands on Zalo (change add-channel-zalo-dm task 5.3, design D7). */

const PUBLIC = 'https://dw.test';
const MANAGER: RequiredGroup = { approver: { kind: 'manager' }, reasons: [{ kind: 'probation' }] };
const OWNER_ADMIN: RequiredGroup = {
  approver: { kind: 'owner_admin' },
  reasons: [{ kind: 'probation' }],
};
type App = ReturnType<typeof makeApp>;

interface Bot {
  readonly workerId: string;
  readonly channelId: string;
  readonly token: string;
  readonly botId: string;
  readonly secret: string;
}

let nextMessage = 1;
const zid = (n: number) => `u${String(n).padStart(19, '0')}`;
const text = (from: number, value: string) => {
  nextMessage += 1;
  return {
    event_name: 'message.text.received',
    message: {
      date: Date.now(),
      chat: { chat_type: 'PRIVATE', id: zid(from) },
      message_id: `c${String(nextMessage).padStart(19, '0')}`,
      from: { id: zid(from), is_bot: false, display_name: 'Lan' },
      message_type: 'CHAT_TEXT',
      text: value,
    },
  };
};

describe('approval commands on Zalo (add-channel-zalo-dm 5.3)', () => {
  let harness: Harness;
  let fake: FakeZalo;
  let t: App;
  let a: OrgTenant;
  let b: OrgTenant;
  const approvalQueue = createRecordingApprovalQueue();

  const newApp = () =>
    makeApp(harness, {
      approvalQueue,
      demoActions: true,
      channels: { publicBaseUrl: PUBLIC, zaloApiBase: fake.apiBase, linkReplyGapMs: 0 },
    });

  async function connect(org: OrgTenant, managerId: string): Promise<Bot> {
    const workerId = await workerIn(t, org, 'active');
    await sqlIn(harness, org.companyId, 'update workers set manager_member_id = $1 where id = $2', [
      managerId,
      workerId,
    ]);
    const token = `${1000 + Math.floor(Math.random() * 9_000_000)}:${randomBytes(30).toString('base64url')}`;
    const botId = `zbot${randomBytes(6).toString('hex')}`;
    fake.addBot(token, { id: botId, accountName: 'bot.ABCDEFGH', displayName: 'Minh' });
    const res = await call(
      t.app,
      'PUT',
      `/api/workers/${workerId}/channels/zalo`,
      org.owner.cookie,
      { token },
    );
    if (res.statusCode !== 201) throw new Error(`connect: ${res.statusCode} ${res.body}`);
    const hook = fake.webhookOf(token);
    return {
      workerId,
      channelId: hook?.url.split('/').at(-1) ?? '',
      token,
      botId,
      secret: hook?.secretToken ?? '',
    };
  }

  async function link(org: OrgTenant, bot: Bot, memberId: string, from: number) {
    await sqlIn(
      harness,
      org.companyId,
      `insert into channel_identities (company_id, member_id, kind, external_user_id, display_name, bot_external_id)
       values ($1, $2, 'zalo', $3, 'Tên', $4)`,
      [org.companyId, memberId, zid(from), bot.botId],
    );
  }

  /** A pending Approval as the runner leaves it (Task waiting for approval). */
  async function pending(
    org: OrgTenant,
    workerId: string,
    groups: readonly RequiredGroup[] = [MANAGER],
  ): Promise<{ id: string; code: string }> {
    return withCompany(harness.database, org.companyId, async (tx) => {
      const conversation = await openConversation(tx, org.companyId, workerId, org.member.memberId);
      await lockConversation(tx, conversation.id);
      const { task } = await joinOrCreateTask(tx, {
        companyId: org.companyId,
        workerId,
        conversationId: conversation.id,
        memberId: org.member.memberId,
        source: 'web',
        window: DEFAULT_COALESCE_WINDOW,
      });
      await insertMessage(tx, {
        companyId: org.companyId,
        conversationId: conversation.id,
        taskId: task.id,
        role: 'user',
        content: 'Gửi báo giá cho anh Phát',
      });
      await tx
        .update(tasks)
        .set({ status: 'running', startedAt: sql`now()` })
        .where(eq(tasks.id, task.id));
      const created = await createApproval(tx, {
        taskId: task.id,
        workerId,
        assignerMemberId: org.member.memberId,
        actionKey: 'demo.send',
        payload: {
          to: 'minhphat.dl@gmail.com',
          subject: 'Báo giá',
          body: `Bình men lam ${randomUUID()}`,
          amountVnd: 285_000,
        },
        groups,
      });
      if (created.kind !== 'created') throw new Error(created.kind);
      return { id: created.approval.id, code: created.approval.code };
    });
  }

  const say = async (bot: Bot, from: number, value: string, target: App = t) => {
    const res = await target.app.inject({
      method: 'POST',
      url: `/webhooks/zalo/${bot.channelId}`,
      headers: { 'x-bot-api-secret-token': bot.secret },
      payload: text(from, value),
    });
    expect(res.statusCode).toBe(200);
    return String(
      fake
        .callsOf('sendMessage')
        .filter((c) => c.payload.chat_id === zid(from))
        .at(-1)?.payload.text ?? '',
    );
  };
  const confirmOf = (reply: string) => /"1 [A-Z0-9]{4} (\d{3})"/.exec(reply)?.[1] ?? '';
  const statusOf = async (org: OrgTenant, id: string) =>
    (await sqlIn(harness, org.companyId, 'select status from approvals where id = $1', [id]))[0]
      ?.status;
  const viaOf = async (org: OrgTenant, id: string) =>
    (
      await sqlIn(
        harness,
        org.companyId,
        'select via from approval_requirements where approval_id = $1 and decision is not null',
        [id],
      )
    ).map((row) => row.via);
  const countOf = async (org: OrgTenant, query: string, params: unknown[]) =>
    Number((await sqlIn(harness, org.companyId, query, params))[0]?.n);

  beforeAll(async () => {
    harness = await startHarness();
    fake = await startFakeZalo();
    t = newApp();
    a = await seedOrg(t, harness, 'Gốm An Phú');
    b = await seedOrg(t, harness, 'Công ty Bình Minh');
  });

  afterAll(async () => {
    await t?.app.close();
    await fake?.close();
    await harness?.stop();
  });

  beforeEach(() => {
    approvalQueue.jobs.length = 0;
    t.channelQueue.jobs.length = 0;
    fake.reset();
  });

  it('`1 <mã>` asks to confirm; `1 <mã> <xác nhận>` approves with via zalo, naming code and summary', async () => {
    const bot = await connect(a, a.manager.memberId);
    await link(a, bot, a.manager.memberId, 501);
    const approval = await pending(a, bot.workerId);
    const tasksBefore = await countOf(
      a,
      'select count(*)::int as n from tasks where worker_id = $1',
      [bot.workerId],
    );
    const asked = await say(bot, 501, `1 ${approval.code.toLowerCase()}`);
    expect(asked).toMatch(
      new RegExp(`^Chắc chắn đồng ý ${approval.code}\\? Việc này không lấy lại được\\.`),
    );
    const confirm = confirmOf(asked);
    expect(confirm).toMatch(/^\d{3}$/);
    // Only asking: still waiting, no Task, nothing stored as a chat message.
    expect(await statusOf(a, approval.id)).toBe('pending');
    expect(
      await countOf(a, 'select count(*)::int as n from tasks where worker_id = $1', [bot.workerId]),
    ).toBe(tasksBefore);
    expect(
      await countOf(a, 'select count(*)::int as n from task_messages where content like $1', [
        `%${approval.code}%`,
      ]),
    ).toBe(0);

    const done = await say(bot, 501, `1 ${approval.code} ${confirm}`);
    expect(await statusOf(a, approval.id)).toBe('approved');
    expect(await viaOf(a, approval.id)).toEqual(['zalo']);
    expect(done).toMatch(new RegExp(`^Đã đồng ý · ${approval.code} — .+ muốn .+: `));
    expect(done).toContain('Bình men lam');
    // Other places are updated as for a web decision (change 7): execute + sync jobs.
    expect(approvalQueue.jobs.map((job) => job.kind)).toEqual(['execute', 'sync']);
    const audit = await auditEventsOf(harness, a.companyId);
    expect(
      audit.filter((e) => e.target_id === approval.id && e.action === 'approval.approved'),
    ).toEqual([
      expect.objectContaining({ actor_member_id: a.manager.memberId, fields: ['via:zalo'] }),
    ]);
  });

  it('`2 <mã>` rejects at once, naming code and summary', async () => {
    const bot = await connect(a, a.manager.memberId);
    await link(a, bot, a.manager.memberId, 502);
    const approval = await pending(a, bot.workerId);
    const reply = await say(bot, 502, `  2   ${approval.code} `);
    expect(await statusOf(a, approval.id)).toBe('rejected');
    expect(await viaOf(a, approval.id)).toEqual(['zalo']);
    expect(reply).toMatch(new RegExp(`^Đã từ chối · ${approval.code} — .+ muốn .+: `));
    expect(approvalQueue.jobs.map((job) => job.kind)).toContain('sync');
  });

  it('a wrong confirm code, then the right one after the window', async () => {
    const bot = await connect(a, a.manager.memberId);
    await link(a, bot, a.manager.memberId, 503);
    const approval = await pending(a, bot.workerId);
    const confirm = confirmOf(await say(bot, 503, `1 ${approval.code}`));
    const wrong = String((Number(confirm) + 1) % 1000).padStart(3, '0');
    expect(await say(bot, 503, `1 ${approval.code} ${wrong}`)).toBe(
      `Mã xác nhận không đúng hoặc đã hết hạn. Trả lời "1 ${approval.code}" để lấy mã mới.`,
    );
    expect(await statusOf(a, approval.id)).toBe('pending');
  });

  it('10 wrong codes in an hour lock the member on this bot, across a restart; others are not locked', async () => {
    const bot = await connect(a, a.manager.memberId);
    await link(a, bot, a.owner.memberId, 511);
    await link(a, bot, a.admin.memberId, 512);
    const approval = await pending(a, bot.workerId, [OWNER_ADMIN]);
    const confirm = confirmOf(await say(bot, 511, `1 ${approval.code}`));
    const wrong = String((Number(confirm) + 1) % 1000).padStart(3, '0');
    for (let i = 0; i < 10; i += 1) await say(bot, 511, `1 ${approval.code} ${wrong}`);
    expect(
      await countOf(
        a,
        'select count(*)::int as n from zalo_confirm_failures where worker_channel_id = $1 and member_id = $2',
        [bot.channelId, a.owner.memberId],
      ),
    ).toBe(10);

    // A new process (a deploy): the count lives in the database.
    const restarted = newApp();
    try {
      const fresh = confirmOf(await say(bot, 511, `1 ${approval.code}`, restarted));
      expect(await say(bot, 511, `1 ${approval.code} ${fresh}`, restarted)).toBe(
        'Bạn đã nhập sai quá nhiều lần, thử lại sau một giờ.',
      );
      expect(await statusOf(a, approval.id)).toBe('pending');
      // Blocked attempts are not counted again.
      expect(
        await countOf(
          a,
          'select count(*)::int as n from zalo_confirm_failures where member_id = $1',
          [a.owner.memberId],
        ),
      ).toBe(10);

      // The owner on another bot is not locked.
      const other = await connect(a, a.manager.memberId);
      await link(a, other, a.owner.memberId, 511);
      const second = await pending(a, other.workerId, [OWNER_ADMIN]);
      const code2 = confirmOf(await say(other, 511, `1 ${second.code}`, restarted));
      await say(other, 511, `1 ${second.code} ${code2}`, restarted);
      expect(await statusOf(a, second.id)).toBe('approved');

      // Another member on the same bot is not locked.
      const adminCode = confirmOf(await say(bot, 512, `1 ${approval.code}`, restarted));
      await say(bot, 512, `1 ${approval.code} ${adminCode}`, restarted);
      expect(await statusOf(a, approval.id)).toBe('approved');
    } finally {
      await restarted.app.close();
    }
  });

  it('a burst of parallel wrong codes is counted one by one: at most 10 are compared', async () => {
    const bot = await connect(a, a.manager.memberId);
    await link(a, bot, a.manager.memberId, 521);
    const approval = await pending(a, bot.workerId);
    const confirm = confirmOf(await say(bot, 521, `1 ${approval.code}`));
    const wrong = String((Number(confirm) + 1) % 1000).padStart(3, '0');
    await Promise.all(
      Array.from({ length: 14 }, () =>
        t.app.inject({
          method: 'POST',
          url: `/webhooks/zalo/${bot.channelId}`,
          headers: { 'x-bot-api-secret-token': bot.secret },
          payload: text(521, `1 ${approval.code} ${wrong}`),
        }),
      ),
    );
    expect(
      await countOf(
        a,
        'select count(*)::int as n from zalo_confirm_failures where worker_channel_id = $1',
        [bot.channelId],
      ),
    ).toBe(10);
    expect(await statusOf(a, approval.id)).toBe('pending');
  });

  it('the answer to a command finds the token revoked → channel error, one token_revoked job for the runner', async () => {
    const bot = await connect(a, a.manager.memberId);
    await link(a, bot, a.manager.memberId, 531);
    const approval = await pending(a, bot.workerId);
    t.channelQueue.jobs.length = 0;
    fake.revoke(bot.token);
    await say(bot, 531, `2 ${approval.code}`);
    // The decision itself is committed before the answer is sent.
    expect(await statusOf(a, approval.id)).toBe('rejected');
    const [row] = await sqlIn(
      harness,
      a.companyId,
      'select status from worker_channels where id = $1',
      [bot.channelId],
    );
    expect(row?.status).toBe('error');
    await say(bot, 531, `2 ${approval.code}`);
    expect(t.channelQueue.jobs.filter((job) => job.kind === 'token_revoked')).toEqual([
      { kind: 'token_revoked', companyId: a.companyId, workerChannelId: bot.channelId },
    ]);
  });

  it('a Nhân viên who is not an approver: no right, an AuditEvent, still waiting', async () => {
    const bot = await connect(a, a.manager.memberId);
    await link(a, bot, a.member.memberId, 504);
    const approval = await pending(a, bot.workerId);
    expect(await say(bot, 504, `2 ${approval.code}`)).toBe('Bạn không có quyền duyệt việc này.');
    // No confirm code for someone who may not decide.
    expect(await say(bot, 504, `1 ${approval.code}`)).toBe('Bạn không có quyền duyệt việc này.');
    expect(await statusOf(a, approval.id)).toBe('pending');
    const audit = await auditEventsOf(harness, a.companyId);
    expect(
      audit.filter((e) => e.target_id === approval.id && e.action === 'access.denied'),
    ).toEqual([
      expect.objectContaining({ actor_member_id: a.member.memberId, fields: ['via:zalo'] }),
      expect.objectContaining({ actor_member_id: a.member.memberId, fields: ['via:zalo'] }),
    ]);
  });

  it('someone not linked gets link instructions; the Approval does not change', async () => {
    const bot = await connect(a, a.manager.memberId);
    const approval = await pending(a, bot.workerId);
    await say(bot, 599, `2 ${approval.code}`);
    // The runner sends the instructions (a channel job); nothing about the Approval.
    expect(t.channelQueue.jobs).toContainEqual(
      expect.objectContaining({ kind: 'link_instructions', companyId: a.companyId }),
    );
    expect(await statusOf(a, approval.id)).toBe('pending');
  });

  it('a code of company B, or of another worker, is not found', async () => {
    const bot = await connect(a, a.manager.memberId);
    await link(a, bot, a.manager.memberId, 505);
    const bWorker = await connect(b, b.manager.memberId);
    const ofB = await pending(b, bWorker.workerId);
    const otherWorker = await connect(a, a.manager.memberId);
    const ofOther = await pending(a, otherWorker.workerId);
    const mine = await pending(a, bot.workerId);
    const codes = [ofB.code, ofOther.code].filter((c) => c !== mine.code);
    // Codes are random: a collision with this worker's own code is possible but not both.
    expect(codes.length).toBeGreaterThan(0);
    for (const code of codes) {
      expect(await say(bot, 505, `2 ${code}`)).toBe('Không tìm thấy việc chờ duyệt với mã này.');
    }
    expect(await statusOf(b, ofB.id)).toBe('pending');
    expect(await statusOf(a, ofOther.id)).toBe('pending');
  });

  it('decided on the web first → "Việc này đã được xử lý."', async () => {
    const bot = await connect(a, a.manager.memberId);
    await link(a, bot, a.manager.memberId, 506);
    const approval = await pending(a, bot.workerId);
    await call(t.app, 'POST', `/api/approvals/${approval.id}/approve`, a.manager.cookie, {});
    approvalQueue.jobs.length = 0;
    expect(await say(bot, 506, `2 ${approval.code}`)).toBe('Việc này đã được xử lý.');
    expect(await statusOf(a, approval.id)).toBe('approved');
    expect(approvalQueue.jobs).toEqual([]);
  });

  it('text that is not exactly a command goes to the worker as usual', async () => {
    const bot = await connect(a, a.manager.memberId);
    await link(a, bot, a.manager.memberId, 507);
    const approval = await pending(a, bot.workerId);
    await say(bot, 507, `Anh xem giúp 2 ${approval.code} nhé`);
    expect(await statusOf(a, approval.id)).toBe('pending');
    expect(
      await countOf(a, 'select count(*)::int as n from task_messages where content = $1', [
        `Anh xem giúp 2 ${approval.code} nhé`,
      ]),
    ).toBe(1);
  });
});
