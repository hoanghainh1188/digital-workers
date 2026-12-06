import { randomBytes, randomUUID } from 'node:crypto';
import {
  createTelegramChannel,
  createZaloChannel,
  type TelegramChannel,
  tokenAad,
  type ZaloChannel,
} from '@dw/channels';
import { type FakeTelegram, startFakeTelegram } from '@dw/channels/testing-telegram';
import { type FakeZalo, startFakeZalo } from '@dw/channels/testing-zalo';
import { workerActions } from '@dw/connectors';
import { createSecretBox } from '@dw/crypto';
import { type Database, decideApproval, insertApprovalRule, withCompany } from '@dw/db';
import { createRecordingApprovalQueue } from '@dw/db/queue';
import { addMember, addWorker, seedTenant, type TenantFixture } from '@dw/db/testing/fixtures';
import { createMemoryMailer } from '@dw/mail';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApprovalJobs } from '../src/approval-jobs.ts';
import { makeRuntime, rows, startDatabase } from './support.ts';

/** Approvers told on Zalo (change add-channel-zalo-dm task 5.2, design D8). */

type Db = Awaited<ReturnType<typeof startDatabase>>;
const secrets = createSecretBox(randomBytes(32));
const NO_CONNECTORS = { open: secrets.open, connect: () => null };
const demoCall = () => ({
  inputTokens: 10,
  outputTokens: 10,
  toolCalls: [
    {
      toolName: 'demo_send',
      input: {
        to: 'minhphat.dl@gmail.com',
        subject: 'Báo giá bình men lam',
        body: 'Gửi anh Phát: bình men lam 285.000đ / chiếc.',
        amountVnd: 285_000,
      },
    },
  ],
});

interface World {
  readonly tenant: TenantFixture;
  readonly managerId: string;
  readonly workerId: string;
}

describe('approval requests on Zalo (add-channel-zalo-dm 5.2)', () => {
  let db: Db;
  let app: Database;
  let tg: FakeTelegram;
  let zf: FakeZalo;
  let telegram: TelegramChannel;
  let zalo: ZaloChannel;

  beforeAll(async () => {
    db = await startDatabase();
    app = db.app;
    tg = await startFakeTelegram();
    zf = await startFakeZalo();
    telegram = createTelegramChannel({
      database: app,
      secrets,
      apiRoot: tg.apiRoot,
      logger: { warn: () => {} },
      sleep: async () => {},
    });
    zalo = createZaloChannel({
      database: app,
      secrets,
      apiBase: zf.apiBase,
      logger: { warn: () => {} },
      sleep: async () => {},
    });
  });

  afterAll(async () => {
    await tg?.close();
    await zf?.close();
    await db?.stop();
  });

  beforeEach(() => {
    tg.reset();
    zf.reset();
  });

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
    await withCompany(app, tenant.companyId, (tx) =>
      insertApprovalRule(tx, {
        workerId,
        input: {
          actionKey: 'demo.send',
          condition: { kind: 'external_recipient' },
          approver: { kind: 'manager' },
        },
        mandatory: true,
        createdByMemberId: tenant.ownerMemberId,
      }),
    );
    return { tenant, managerId, workerId };
  }

  async function bot(
    w: World,
    kind: 'telegram' | 'zalo',
    workerId = w.workerId,
  ): Promise<{ readonly botId: string }> {
    const channelId = randomUUID();
    let botId: string;
    let token: string;
    if (kind === 'telegram') {
      const id = 100_000 + Math.floor(Math.random() * 900_000);
      botId = String(id);
      token = `${id}:${randomBytes(27).toString('base64url')}`;
      tg.addBot(token, {
        id,
        username: `Bot${id}`,
        firstName: 'An',
        canReadAllGroupMessages: true,
      });
    } else {
      botId = `zbot-${randomBytes(4).toString('hex')}`;
      token = `${randomBytes(4).toString('hex')}:${randomBytes(24).toString('base64url')}`;
      zf.addBot(token, { id: botId, accountName: 'bot.ABCDEFGH', displayName: 'An' });
    }
    await rows(
      app,
      w.tenant.companyId,
      `insert into worker_channels (id, company_id, worker_id, kind, status, bot_external_id, bot_username, bot_name,
         token_ciphertext, webhook_secret_hash, connected_by_member_id, connected_at)
       values ($1, $2, $3, $4, 'active', $5, $6, 'An', $7, '\\x00', $8, now())`,
      [
        channelId,
        w.tenant.companyId,
        workerId,
        kind,
        botId,
        `Bot${botId}`,
        secrets.seal(token, tokenAad(channelId)),
        w.tenant.ownerMemberId,
      ],
    );
    return { botId };
  }

  async function link(w: World, kind: 'telegram' | 'zalo', userId: string, botId?: string) {
    await rows(
      app,
      w.tenant.companyId,
      `insert into channel_identities (company_id, member_id, kind, external_user_id, display_name, bot_external_id)
       values ($1, $2, $3, $4, 'Lan', $5)`,
      [w.tenant.companyId, w.managerId, kind, userId, botId ?? null],
    );
  }

  function runtime() {
    const approvalQueue = createRecordingApprovalQueue();
    const mail = createMemoryMailer();
    const rt = makeRuntime(app, {
      extra: {
        channels: { telegram, zalo },
        approvals: { actions: workerActions({ demo: true }), queue: approvalQueue },
      },
    });
    const jobs = createApprovalJobs({
      database: app,
      channel: rt.channel,
      channels: { telegram, zalo },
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
    return { ...rt, approvalQueue, jobs, drainApprovals, sentEmails: mail.sent };
  }

  async function ask(rt: ReturnType<typeof runtime>, w: World) {
    rt.fake.script.push(demoCall());
    const { result } = await rt.say(
      w.tenant.companyId,
      w.workerId,
      w.tenant.ownerMemberId,
      'Gửi báo giá',
    );
    if (result.kind !== 'stored' || !result.taskId) throw new Error('not accepted');
    await rt.drain();
    await rt.drainApprovals();
    const [approval] = await rows<{ id: string; code: string }>(
      app,
      w.tenant.companyId,
      'select id, code from approvals order by created_at',
    );
    if (!approval) throw new Error('no approval');
    return approval;
  }

  const notices = (w: World) =>
    rows<{ kind: string; via: string; external_chat_id: string | null }>(
      app,
      w.tenant.companyId,
      'select kind, via, external_chat_id from approval_notifications order by created_at',
    );

  const remindNow = async (rt: ReturnType<typeof runtime>, approvalId: string) => {
    await db.owner.pool.query(
      `update approvals set remind_at = now() - interval '1 minute' where id = $1`,
      [approvalId],
    );
    await rt.jobs.sweep();
  };

  it('linked to Zalo with this worker’s bot only → a Zalo request with the short code, no email', async () => {
    const w = await world('zalo-only');
    await bot(w, 'telegram');
    const { botId } = await bot(w, 'zalo');
    await link(w, 'zalo', 'zu-lan-1', botId);
    const rt = runtime();
    const approval = await ask(rt, w);
    const [message] = zf.callsOf('sendMessage');
    expect(message?.payload.chat_id).toBe('zu-lan-1');
    const text = String(message?.payload.text);
    expect(text).toContain(`Cần anh/chị duyệt · ${approval.code}`);
    expect(text).toContain(`"1 ${approval.code}"`);
    expect(text).toContain(`"2 ${approval.code}"`);
    expect(text).toContain(`https://app.dw.test/approvals/${approval.id}`);
    expect(tg.callsOf('sendMessage')).toHaveLength(0);
    expect(rt.sentEmails).toHaveLength(0);
    expect(await notices(w)).toEqual([
      { kind: 'notify', via: 'zalo', external_chat_id: 'zu-lan-1' },
    ]);
    // The 24-hour reminder follows on Zalo, marked as one.
    await remindNow(rt, approval.id);
    expect(zf.callsOf('sendMessage')).toHaveLength(2);
    expect(String(zf.callsOf('sendMessage')[1]?.payload.text)).toMatch(/^Nhắc lại: cần anh\/chị/);
    expect(rt.sentEmails).toHaveLength(0);
  });

  it('linked to Zalo with another worker’s bot only → email, no Zalo message', async () => {
    const w = await world('zalo-other-bot');
    await bot(w, 'zalo');
    const otherWorker = await addWorker(app, w.tenant, { status: 'active' });
    const { botId: otherBot } = await bot(w, 'zalo', otherWorker);
    await link(w, 'zalo', 'zu-lan-2', otherBot);
    const rt = runtime();
    await ask(rt, w);
    expect(zf.callsOf('sendMessage')).toHaveLength(0);
    expect(rt.sentEmails).toHaveLength(1);
  });

  it('linked to both → only Telegram, with buttons', async () => {
    const w = await world('zalo-both');
    await bot(w, 'telegram');
    const { botId } = await bot(w, 'zalo');
    await link(w, 'telegram', '8101');
    await link(w, 'zalo', 'zu-lan-3', botId);
    const rt = runtime();
    await ask(rt, w);
    expect(tg.callsOf('sendMessage')).toHaveLength(1);
    expect(zf.callsOf('sendMessage')).toHaveLength(0);
    expect(rt.sentEmails).toHaveLength(0);
  });

  it('Zalo refuses (410) → email, and the 24-hour reminder goes by email', async () => {
    const w = await world('zalo-410');
    const { botId } = await bot(w, 'zalo');
    await link(w, 'zalo', 'zu-lan-4', botId);
    const rt = runtime();
    zf.failNext('sendMessage', { errorCode: 410 });
    const approval = await ask(rt, w);
    expect(zf.callsOf('sendMessage')).toHaveLength(1);
    expect(rt.sentEmails).toHaveLength(1);
    await remindNow(rt, approval.id);
    expect(zf.callsOf('sendMessage')).toHaveLength(1);
    expect(rt.sentEmails).toHaveLength(2);
    expect((await notices(w)).map((n) => `${n.kind}:${n.via}`)).toEqual([
      'notify:email',
      'remind:email',
    ]);
  });

  it('worker Thử việc → email, even when linked to its Zalo bot (#146)', async () => {
    const w = await world('zalo-probation', 'probation');
    const { botId } = await bot(w, 'zalo');
    await link(w, 'zalo', 'zu-lan-5', botId);
    const rt = runtime();
    await ask(rt, w);
    expect(zf.callsOf('sendMessage')).toHaveLength(0);
    expect(rt.sentEmails).toHaveLength(1);
  });

  it('after the bot is removed and connected again, the approver still gets Zalo (D9)', async () => {
    const w = await world('zalo-reconnect');
    const { botId } = await bot(w, 'zalo');
    await link(w, 'zalo', 'zu-lan-6', botId);
    // The old attachment is removed; the same bot is attached again as a new row.
    await rows(
      app,
      w.tenant.companyId,
      `update worker_channels set status = 'disconnected', disconnected_at = now(), token_ciphertext = null
       where worker_id = $1 and kind = 'zalo'`,
      [w.workerId],
    );
    const channelId = randomUUID();
    const token = `${randomBytes(4).toString('hex')}:${randomBytes(24).toString('base64url')}`;
    zf.addBot(token, { id: botId, accountName: 'bot.ABCDEFGH', displayName: 'An' });
    await rows(
      app,
      w.tenant.companyId,
      `insert into worker_channels (id, company_id, worker_id, kind, status, bot_external_id, bot_username, bot_name,
         token_ciphertext, webhook_secret_hash, connected_by_member_id, connected_at)
       values ($1, $2, $3, 'zalo', 'active', $4, 'bot.ABCDEFGH', 'An', $5, '\\x00', $6, now())`,
      [
        channelId,
        w.tenant.companyId,
        w.workerId,
        botId,
        secrets.seal(token, tokenAad(channelId)),
        w.tenant.ownerMemberId,
      ],
    );
    const rt = runtime();
    await ask(rt, w);
    expect(zf.callsOf('sendMessage')).toHaveLength(1);
    expect(zf.callsOf('sendMessage')[0]?.token).toBe(token);
    expect(rt.sentEmails).toHaveLength(0);
  });

  it('a decision made on Zalo edits the Telegram request (change 7 sync)', async () => {
    const w = await world('zalo-sync');
    await bot(w, 'telegram');
    await link(w, 'telegram', '8102');
    const rt = runtime();
    const approval = await ask(rt, w);
    expect(tg.callsOf('sendMessage')).toHaveLength(1);
    await withCompany(app, w.tenant.companyId, (tx) =>
      decideApproval(
        tx,
        { approvalId: approval.id, memberId: w.managerId, decision: 'reject', via: 'zalo' },
        { queue: rt.approvalQueue },
      ),
    );
    await rt.drainApprovals();
    const edit = tg.callsOf('editMessageText').at(-1);
    expect(String(edit?.payload.text)).toBe(`Đã từ chối · ${approval.code}`);
    expect(edit?.payload.reply_markup).toEqual({ inline_keyboard: [] });
  });

  it('the link is gone before the 24-hour reminder → the reminder goes by e-mail and says so', async () => {
    const w = await world('zalo-unlinked-remind');
    const { botId } = await bot(w, 'zalo');
    await link(w, 'zalo', 'zu-lan-7', botId);
    const rt = runtime();
    const approval = await ask(rt, w);
    expect(zf.callsOf('sendMessage')).toHaveLength(1);
    await rows(app, w.tenant.companyId, 'delete from channel_identities where member_id = $1', [
      w.managerId,
    ]);
    await remindNow(rt, approval.id);
    expect(zf.callsOf('sendMessage')).toHaveLength(1);
    expect(rt.sentEmails).toHaveLength(1);
    expect((await notices(w)).map((n) => `${n.kind}:${n.via}`)).toEqual([
      'notify:zalo',
      'remind:email',
    ]);
  });
});
