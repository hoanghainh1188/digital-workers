import { randomBytes, randomUUID } from 'node:crypto';
import { createZaloChannel, receiveMessage, tokenAad, type ZaloChannel } from '@dw/channels';
import { type FakeZalo, startFakeZalo } from '@dw/channels/testing-zalo';
import { workerActions } from '@dw/connectors';
import { demoSend, deriveLinkKey, formatLinkCode, linkCodeFor, linkCodeHash } from '@dw/core';
import { createSecretBox } from '@dw/crypto';
import { type Database, insertApprovalRule, withCompany } from '@dw/db';
import { createRecordingApprovalQueue } from '@dw/db/queue';
import { addMember, addWorker, seedTenant, type TenantFixture } from '@dw/db/testing/fixtures';
import { createMemoryMailer } from '@dw/mail';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { type ChannelJobHandlers, createChannelJobHandlers } from '../src/channel-jobs.ts';
import {
  addScriptSkill,
  answerWithFileLink,
  makeRuntime,
  memoryLogger,
  outputLinks,
  rows,
  scriptDeps,
  startDatabase,
} from './support.ts';

/** Runner side of change add-channel-zalo-dm (tasks 2.2, 2.3), against the fake Zalo. */

type Db = Awaited<ReturnType<typeof startDatabase>>;
const key = randomBytes(32);
const secrets = createSecretBox(key);
const linkKey = deriveLinkKey(key);
const OWNER_ZALO = 'a1b2c3d4e5f6a7b8c9d0';

interface Setup {
  readonly tenant: TenantFixture;
  readonly workerId: string;
  readonly channelId: string;
  readonly token: string;
  readonly directId: string;
}

async function setUp(app: Database, fake: FakeZalo, label: string): Promise<Setup> {
  const tenant = await seedTenant(app, label);
  const workerId = await addWorker(app, tenant);
  const token = `${randomBytes(4).toString('hex')}:${randomBytes(24).toString('base64url')}`;
  const botId = `zbot-${randomBytes(4).toString('hex')}`;
  fake.addBot(token, { id: botId, accountName: 'bot.ABCDEFGH', displayName: 'Minh' });
  const channelId = randomUUID();
  const [direct] = await rows<{ id: string }>(
    app,
    tenant.companyId,
    `
    with ch as (
      insert into worker_channels (id, company_id, worker_id, kind, status, bot_external_id, bot_username, bot_name,
        token_ciphertext, webhook_secret_hash, connected_by_member_id, connected_at)
      values ($1, $2, $3, 'zalo', 'active', $4, 'bot.ABCDEFGH', 'Minh', $5, '\\x00', $6, now()) returning id
    ), ident as (
      insert into channel_identities (company_id, member_id, kind, external_user_id, display_name, bot_external_id)
      values ($2, $6, 'zalo', '${OWNER_ZALO}', 'Chủ', $4) returning id
    )
    insert into chat_conversations (company_id, worker_id, member_id, kind, worker_channel_id, external_chat_id)
    select $2, $3, $6, 'zalo', id, '${OWNER_ZALO}' from ch returning id`,
    [
      channelId,
      tenant.companyId,
      workerId,
      botId,
      secrets.seal(token, tokenAad(channelId)),
      tenant.ownerMemberId,
    ],
  );
  return { tenant, workerId, channelId, token, directId: direct?.id ?? '' };
}

describe('runner on Zalo (change add-channel-zalo-dm group 2)', () => {
  let db: Db;
  let fake: FakeZalo;
  let zalo: ZaloChannel;
  let jobs: ChannelJobHandlers;
  let allEmails: ReturnType<typeof createMemoryMailer>['sent'];
  let seen = 0;
  /** E-mails sent since the test started. */
  const newEmails = () => allEmails.slice(seen);

  beforeAll(async () => {
    db = await startDatabase();
    fake = await startFakeZalo();
    const mail = createMemoryMailer();
    allEmails = mail.sent;
    let handlers: ChannelJobHandlers | null = null;
    zalo = createZaloChannel({
      database: db.app,
      secrets,
      apiBase: fake.apiBase,
      logger: { warn: () => {} },
      onTokenRevoked: (companyId, channelId) =>
        handlers?.tokenRevoked(companyId, channelId) ?? Promise.resolve(),
      onQuotaExhausted: (companyId, channelId) =>
        handlers?.zaloQuotaExhausted(companyId, channelId) ?? Promise.resolve(),
      sleep: async () => {},
    });
    handlers = createChannelJobHandlers({
      database: db.app,
      telegram: {} as never,
      zalo,
      secrets,
      mailer: mail.mailer,
      webOrigin: 'https://app.dw.test',
      linkKey,
      apiRoot: 'http://127.0.0.1:9',
      logger: memoryLogger().logger,
    });
    jobs = handlers;
  });

  afterAll(async () => {
    await fake?.close();
    await db?.stop();
  });

  beforeEach(() => {
    fake.reset();
    seen = allEmails.length;
  });

  function runtime() {
    return makeRuntime(db.app, { extra: { channels: { zalo }, typingRepeatMs: 20 } });
  }

  async function say(rt: ReturnType<typeof runtime>, s: Setup, text: string) {
    return receiveMessage(
      { database: db.app, queue: rt.queue, window: { gapMs: 0, maxMs: 0, maxMessages: 20 } },
      {
        companyId: s.tenant.companyId,
        workerId: s.workerId,
        memberId: s.tenant.ownerMemberId,
        conversationId: s.directId,
        text,
        clientMessageId: randomUUID(),
        source: 'zalo',
        channel: 'real',
        externalMessageId: randomBytes(10).toString('hex'),
      },
    );
  }

  const sent = () =>
    fake
      .callsOf('sendMessage')
      .map((call) => ({ chat: String(call.payload.chat_id), text: String(call.payload.text) }));

  const channelStatus = async (s: Setup) =>
    (
      await rows<{ status: string }>(
        db.app,
        s.tenant.companyId,
        'select status from worker_channels where id = $1',
        [s.channelId],
      )
    )[0]?.status;

  it('a Zalo Task is answered by the bot to the right chat_id, not in web chat (2.3)', async () => {
    const s = await setUp(db.app, fake, 'zl-direct');
    const rt = runtime();
    rt.fake.reply = { text: 'Dạ, giá 2.400.000đ.', inputTokens: 10, outputTokens: 10 };
    await say(rt, s, 'Báo giá 20 thùng');
    await rt.drain();
    expect(sent()).toEqual([{ chat: OWNER_ZALO, text: 'Dạ, giá 2.400.000đ.' }]);
    expect(fake.calls.every((call) => call.token === s.token)).toBe(true);
    const answers = await rows<{ delivery_status: string; conversation_id: string }>(
      db.app,
      s.tenant.companyId,
      "select delivery_status, conversation_id from task_messages where role = 'worker'",
    );
    expect(answers).toEqual([{ delivery_status: 'delivered', conversation_id: s.directId }]);
    const [task] = await rows<{ source: string }>(
      db.app,
      s.tenant.companyId,
      'select source from tasks',
    );
    expect(task?.source).toBe('zalo');
  });

  it('a Zalo Task that ran a script gets the download link (skill scripts 5.2)', async () => {
    const s = await setUp(db.app, fake, 'zl-script');
    const skill = await addScriptSkill(db.app, s.tenant, s.workerId);
    const rt = makeRuntime(db.app, {
      extra: { channels: { zalo }, typingRepeatMs: 20, scripts: scriptDeps(db.app) },
    });
    answerWithFileLink(rt.fake, skill);
    await say(rt, s, 'Lập phiếu');
    await rt.drain();
    const [link] = await outputLinks(db.app, s.tenant.companyId);
    expect(sent()).toEqual([{ chat: OWNER_ZALO, text: `Phiếu đây: ${link}` }]);
  });

  it('a Zalo Task that hits an approval rule → "Việc này cần … duyệt" on Zalo, the action has not run (3.3)', async () => {
    const s = await setUp(db.app, fake, 'zl-rule');
    await withCompany(db.app, s.tenant.companyId, (tx) =>
      insertApprovalRule(tx, {
        workerId: s.workerId,
        input: {
          actionKey: 'demo.send',
          condition: { kind: 'always' },
          approver: { kind: 'owner_admin' },
        },
        mandatory: false,
        createdByMemberId: s.tenant.ownerMemberId,
      }),
    );
    const execute = vi.spyOn(demoSend, 'execute');
    try {
      const rt = makeRuntime(db.app, {
        extra: {
          channels: { zalo },
          typingRepeatMs: 20,
          approvals: {
            actions: workerActions({ demo: true }),
            queue: createRecordingApprovalQueue(),
          },
        },
      });
      rt.fake.script.push({
        inputTokens: 10,
        outputTokens: 10,
        toolCalls: [
          {
            toolName: 'demo_send',
            input: {
              to: 'minhphat.dl@gmail.com',
              subject: 'Báo giá',
              body: 'Bình men lam 285.000đ',
              amountVnd: 285_000,
            },
          },
        ],
      });
      await say(rt, s, 'Gửi báo giá cho anh Phát');
      await rt.drain();
      expect(execute).not.toHaveBeenCalled();
      const toOwner = sent().filter((m) => m.chat === OWNER_ZALO);
      expect(toOwner.some((m) => m.text.startsWith('Việc này cần Owner hoặc Admin duyệt.'))).toBe(
        true,
      );
      expect(toOwner.every((m) => !m.text.includes('Bình men lam'))).toBe(true);
    } finally {
      execute.mockRestore();
    }
  });

  it('20 sends refused with 429 in one month → one e-mail per Owner / Admin, channel still active (2.2)', async () => {
    const s = await setUp(db.app, fake, 'zl-quota');
    await addMember(db.app, s.tenant, 'admin');
    await addMember(db.app, s.tenant, 'member');
    fake.failNext('sendMessage', { errorCode: 429 }, 20);
    for (let i = 0; i < 20; i += 1) {
      await zalo.send(
        {
          kind: 'zalo',
          companyId: s.tenant.companyId,
          workerId: s.workerId,
          chatExternalId: s.directId,
        },
        { text: `Tin ${i}`, role: 'worker', taskId: null },
      );
    }
    expect(fake.callsOf('sendMessage')).toHaveLength(20);
    expect(newEmails()).toHaveLength(2);
    expect(newEmails()[0]?.subject).toContain('đã hết lượt gửi tin tháng này');
    expect(await channelStatus(s)).toBe('active');
    const notices = await rows(
      db.app,
      s.tenant.companyId,
      'select month_key from zalo_quota_notices',
    );
    expect(notices).toHaveLength(1);
  });

  it('401 → channel error, one e-mail, the Task is not run again (2.2)', async () => {
    const s = await setUp(db.app, fake, 'zl-revoked');
    fake.revoke(s.token);
    const rt = runtime();
    rt.fake.reply = { text: 'Dạ', inputTokens: 1, outputTokens: 1 };
    await say(rt, s, 'Báo giá');
    await rt.drain();
    expect(fake.callsOf('sendMessage')).toHaveLength(1);
    expect(await channelStatus(s)).toBe('error');
    expect(newEmails()).toHaveLength(1);
    expect(newEmails()[0]?.subject).toMatch(/^Bot Zalo của .+ ngừng hoạt động/);
    expect(newEmails()[0]?.text).toContain('Zalo Bot Creator');
    const tasks = await rows<{ status: string }>(
      db.app,
      s.tenant.companyId,
      'select status from tasks',
    );
    expect(tasks).toHaveLength(1);
    expect(rt.fake.calls).toHaveLength(1);
  });

  it('token_revoked / zalo_quota_exhausted jobs sent by the api → the e-mails, quota once a month', async () => {
    const s = await setUp(db.app, fake, 'zl-api-alerts');
    const ids = { companyId: s.tenant.companyId, workerChannelId: s.channelId };
    await jobs.handle({ kind: 'token_revoked', ...ids });
    expect(newEmails()).toHaveLength(1);
    expect(newEmails()[0]?.subject).toMatch(/^Bot Zalo của .+ ngừng hoạt động/);
    await jobs.handle({ kind: 'zalo_quota_exhausted', ...ids });
    await jobs.handle({ kind: 'zalo_quota_exhausted', ...ids });
    expect(newEmails()).toHaveLength(2);
    expect(newEmails()[1]?.subject).toContain('đã hết lượt gửi tin tháng này');
  });

  it('channel jobs reach Zalo: link instructions and stored fixed replies', async () => {
    const s = await setUp(db.app, fake, 'zl-jobs');
    const codeId = randomUUID();
    const code = linkCodeFor(linkKey, codeId);
    await rows(
      db.app,
      s.tenant.companyId,
      `insert into channel_link_codes (id, company_id, worker_channel_id, kind, external_user_id, display_name, code_hash, expires_at)
       values ($1, $2, $3, 'zalo', 'stranger1', 'Lạ', $4, now() + interval '10 minutes')`,
      [codeId, s.tenant.companyId, s.channelId, linkCodeHash(code)],
    );
    await jobs.handle({
      kind: 'link_instructions',
      companyId: s.tenant.companyId,
      workerChannelId: s.channelId,
      chatId: 'stranger1',
      codeId,
    });
    expect(sent()[0]?.chat).toBe('stranger1');
    expect(sent()[0]?.text).toContain(formatLinkCode(code));
    const [stored] = await rows<{ id: string }>(
      db.app,
      s.tenant.companyId,
      `insert into task_messages (company_id, conversation_id, role, content, delivery_status)
       values ($1, $2, 'notice', 'Chưa đọc được file', 'pending') returning id`,
      [s.tenant.companyId, s.directId],
    );
    await jobs.deliver({ companyId: s.tenant.companyId, messageIds: [stored?.id ?? ''] } as never);
    expect(sent()[1]).toEqual({ chat: OWNER_ZALO, text: 'Chưa đọc được file' });
  });
});
