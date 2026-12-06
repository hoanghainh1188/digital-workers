import { randomBytes } from 'node:crypto';
import { type FakeZalo, startFakeZalo } from '@dw/channels/testing-zalo';
import { deriveLinkKey, formatLinkCode, linkCodeFor, linkCodeHash } from '@dw/core';
import type { ChannelQueue } from '@dw/db/queue';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  auditEventsOf,
  type Harness,
  makeApp,
  startHarness,
  TEST_ENCRYPTION_KEY,
  WEB_ORIGIN,
} from './support/harness.ts';
import { call, type OrgTenant, seedOrg, sqlIn } from './support/org.ts';
import { giveCredit } from './support/platform.ts';
import { addAccounting, type WorkerTenant, workerIn } from './support/workers.ts';

/**
 * Zalo bots and webhook (change add-channel-zalo-dm tasks 3.1–3.3), against the fake Zalo —
 * never bot-api.zaloplatforms.com.
 */

const PUBLIC = 'https://dw.test';
type App = ReturnType<typeof makeApp>;

interface Bot {
  readonly workerId: string;
  readonly channelId: string;
  readonly token: string;
  readonly botId: string;
  readonly secret: string;
}

let nextMessage = 1;

/** Zalo-shaped ids: 20 characters. */
const zid = (n: number) => `u${String(n).padStart(19, '0')}`;

function body(
  eventName: string,
  from: number,
  extra: Record<string, unknown> = {},
  chatType = 'PRIVATE',
) {
  nextMessage += 1;
  return {
    event_name: eventName,
    message: {
      date: Date.now(),
      chat: {
        chat_type: chatType,
        id: chatType === 'PRIVATE' ? zid(from) : 'g0000000000000000001',
      },
      message_id: `m${String(nextMessage).padStart(19, '0')}`,
      from: { id: zid(from), is_bot: false, display_name: 'Lan' },
      ...extra,
    },
  };
}

const text = (from: number, value: string, chatType = 'PRIVATE') =>
  body('message.text.received', from, { message_type: 'CHAT_TEXT', text: value }, chatType);

describe('Zalo channel API (change add-channel-zalo-dm group 3)', () => {
  let harness: Harness;
  let fake: FakeZalo;
  let t: App;
  let a: WorkerTenant;
  let b: OrgTenant;

  const app = () => t.app;

  function makeZaloApp(
    overrides: { channelQueue?: ChannelQueue; publicBaseUrl?: string; now?: () => Date } = {},
  ): App {
    return makeApp(harness, {
      channels: {
        publicBaseUrl: overrides.publicBaseUrl ?? PUBLIC,
        zaloApiBase: fake.apiBase,
        linkReplyGapMs: overrides.now ? 30_000 : 0,
      },
      ...(overrides.channelQueue ? { channelQueue: overrides.channelQueue } : {}),
      ...(overrides.now ? { now: overrides.now } : {}),
    });
  }

  function newToken(): string {
    return `${1000 + Math.floor(Math.random() * 9_000_000)}:${randomBytes(30).toString('base64url')}`;
  }

  async function connect(
    org: OrgTenant,
    status: 'active' | 'probation' | 'draft' | 'suspended' = 'active',
  ): Promise<Bot> {
    const workerId = await workerIn(t, org, status);
    const token = newToken();
    const botId = `zbot${randomBytes(6).toString('hex')}`;
    fake.addBot(token, { id: botId, accountName: 'bot.ABCDEFGH', displayName: 'Minh Báo Giá' });
    const res = await call(
      app(),
      'PUT',
      `/api/workers/${workerId}/channels/zalo`,
      org.owner.cookie,
      {
        token,
      },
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

  const post = (
    bot: Bot,
    update: unknown,
    secret: string | null = bot.secret,
    ip = '10.0.0.1',
    target: App = t,
  ) =>
    target.app.inject({
      method: 'POST',
      url: `/webhooks/zalo/${bot.channelId}`,
      remoteAddress: ip,
      headers: secret === null ? {} : { 'x-bot-api-secret-token': secret },
      payload: update as object,
    });

  /** Links a Zalo user id with `memberId` through this bot (the link API is group 4). */
  async function link(org: OrgTenant, bot: Bot, memberId: string, from: number) {
    await sqlIn(
      harness,
      org.companyId,
      `delete from channel_identities where kind = 'zalo' and bot_external_id = $1
         and (member_id = $2 or external_user_id = $3)`,
      [bot.botId, memberId, zid(from)],
    );
    await sqlIn(
      harness,
      org.companyId,
      `insert into channel_identities (company_id, member_id, kind, external_user_id, display_name, bot_external_id)
       values ($1, $2, 'zalo', $3, 'Tên', $4)`,
      [org.companyId, memberId, zid(from), bot.botId],
    );
  }

  const count = async (org: OrgTenant, table: string, where = 'true', params: unknown[] = []) =>
    Number(
      (
        await sqlIn(
          harness,
          org.companyId,
          `select count(*)::int as n from ${table} where ${where}`,
          params,
        )
      )[0]?.n,
    );

  const notices = (org: OrgTenant, workerId: string) =>
    sqlIn(
      harness,
      org.companyId,
      `select m.content from task_messages m
         join chat_conversations c on c.id = m.conversation_id
        where c.worker_id = $1 and m.role = 'notice' order by m.seq`,
      [workerId],
    );

  const sendsTo = (bot: Bot) => fake.callsOf('sendMessage').filter((c) => c.token === bot.token);

  beforeAll(async () => {
    harness = await startHarness();
    fake = await startFakeZalo();
    t = makeZaloApp();
    a = await addAccounting(t, harness, await seedOrg(t, harness, 'Gốm An Phú'));
    b = await seedOrg(t, harness, 'Công ty Bình Minh');
    await giveCredit(harness, a.companyId, 500_000);
  });

  afterAll(async () => {
    await t?.app.close();
    await fake?.close();
    await harness?.stop();
  });

  beforeEach(() => {
    t.channelQueue.jobs.length = 0;
    t.channelQueue.deliveries.length = 0;
    t.queue.starts.length = 0;
  });

  describe('connecting a bot (3.1)', () => {
    it('Admin connects: getMe, webhook with its own secret, display_name as the name', async () => {
      const workerId = await workerIn(t, a, 'active');
      const token = newToken();
      fake.addBot(token, {
        id: 'zbot-main',
        accountName: 'bot.QWERTYUI',
        displayName: 'Bot thu ngân',
      });
      const res = await call(
        app(),
        'PUT',
        `/api/workers/${workerId}/channels/zalo`,
        a.admin.cookie,
        {
          token,
        },
      );
      expect(res.statusCode).toBe(201);
      expect(res.json()).toMatchObject({
        kind: 'zalo',
        status: 'active',
        botName: 'Bot thu ngân',
        botUsername: 'bot.QWERTYUI',
        tokenConfigured: true,
        privacyWarning: false,
        // The fake could not reach https://dw.test, like Zalo with an unreachable endpoint.
        warning: 'webhook_unverified',
      });
      const hook = fake.webhookOf(token);
      expect(hook?.url).toMatch(new RegExp(`^${PUBLIC}/webhooks/zalo/[0-9a-f-]{36}$`));
      expect(hook?.secretToken).toMatch(/^[A-Za-z0-9]{48}$/);
      const view = await call(
        app(),
        'GET',
        `/api/workers/${workerId}/channels/zalo`,
        a.admin.cookie,
      );
      expect(view.json()).toMatchObject({
        zalo: { botName: 'Bot thu ngân', tokenConfigured: true },
      });
      for (const text of [res.body, view.body, t.logs()]) {
        expect(text).not.toContain(token);
        expect(text).not.toContain(hook?.secretToken ?? 'x');
      }
      const audit = await auditEventsOf(harness, a.companyId);
      expect(audit.some((e) => e.action === 'channel.connected' && e.target_id === workerId)).toBe(
        true,
      );
      // Zalo's own test call (as it sends right after setWebhook) is accepted and ignored.
      const bot = {
        workerId,
        channelId: hook?.url.split('/').at(-1) ?? '',
        token,
        botId: 'zbot-main',
        secret: hook?.secretToken ?? '',
      };
      const before = await count(a, 'channel_updates');
      const test = await post(bot, {
        event_name: 'webhook.test',
        message: { date: 1796564810, message_id: 'webhook-test', text: 'test' },
      });
      expect(test.statusCode).toBe(200);
      expect(await count(a, 'channel_updates')).toBe(before);
      expect(sendsTo(bot)).toHaveLength(0);
    });

    it('an http:// public URL → configuration error, setWebhook never called', async () => {
      const plain = makeZaloApp({ publicBaseUrl: 'http://dw.test' });
      try {
        const workerId = await workerIn(t, a, 'active');
        const token = newToken();
        fake.addBot(token, { id: 'zbot-http', accountName: 'bot.H', displayName: 'H' });
        const res = await call(
          plain.app,
          'PUT',
          `/api/workers/${workerId}/channels/zalo`,
          a.owner.cookie,
          { token },
        );
        expect(res.statusCode).toBe(500);
        expect(res.json().error.code).toBe('PUBLIC_URL_NOT_HTTPS');
        expect(fake.calls.filter((c) => c.token === token)).toHaveLength(0);
        expect(await count(a, 'worker_channels', 'worker_id = $1', [workerId])).toBe(0);
      } finally {
        await plain.app.close();
      }
    });

    it('a wrong token → 400, nothing stored; a malformed one is refused before Zalo', async () => {
      const workerId = await workerIn(t, a, 'active');
      const res = await call(
        app(),
        'PUT',
        `/api/workers/${workerId}/channels/zalo`,
        a.owner.cookie,
        {
          token: newToken(),
        },
      );
      expect(res.statusCode).toBe(400);
      expect(res.json().error.code).toBe('TOKEN_INVALID');
      expect(await count(a, 'worker_channels', 'worker_id = $1', [workerId])).toBe(0);
      const calls = fake.calls.length;
      const bad = await call(
        app(),
        'PUT',
        `/api/workers/${workerId}/channels/zalo`,
        a.owner.cookie,
        {
          token: 'not a token',
        },
      );
      expect(bad.statusCode).toBe(400);
      expect(fake.calls).toHaveLength(calls);
    });

    it('Trưởng phòng and Nhân viên get 403 and Zalo is not called', async () => {
      const workerId = await workerIn(t, a, 'active');
      const calls = fake.calls.length;
      for (const cookie of [a.manager.cookie, a.member.cookie]) {
        const res = await call(app(), 'PUT', `/api/workers/${workerId}/channels/zalo`, cookie, {
          token: newToken(),
        });
        expect(res.statusCode).toBe(403);
      }
      expect(fake.calls).toHaveLength(calls);
    });

    it("another company's worker → 404", async () => {
      const workerId = await workerIn(t, a, 'active');
      const res = await call(
        app(),
        'PUT',
        `/api/workers/${workerId}/channels/zalo`,
        b.owner.cookie,
        {
          token: newToken(),
        },
      );
      expect(res.statusCode).toBe(404);
    });

    it('a bot used by another company → 409 without naming it', async () => {
      const bot = await connect(a);
      const otherWorker = await workerIn(t, b, 'active');
      const res = await call(
        app(),
        'PUT',
        `/api/workers/${otherWorker}/channels/zalo`,
        b.owner.cookie,
        {
          token: bot.token,
        },
      );
      expect(res.statusCode).toBe(409);
      expect(res.json().error.code).toBe('BOT_IN_USE');
      expect(res.body).not.toContain('Gốm An Phú');
    });

    it('disconnect even when Zalo fails: token erased, webhook refused afterwards', async () => {
      const bot = await connect(a);
      fake.failNext('deleteWebhook', { disconnect: true });
      const res = await app().inject({
        method: 'DELETE',
        url: `/api/workers/${bot.workerId}/channels/zalo`,
        headers: { origin: WEB_ORIGIN, cookie: a.owner.cookie },
      });
      expect(res.statusCode).toBe(204);
      const [row] = await sqlIn(
        harness,
        a.companyId,
        'select status, token_ciphertext from worker_channels where id = $1',
        [bot.channelId],
      );
      expect(row).toEqual({ status: 'disconnected', token_ciphertext: null });
      expect((await post(bot, text(5001, 'xin chào'))).statusCode).toBe(401);
      expect(sendsTo(bot)).toHaveLength(0);
    });

    it('check re-sets a lost webhook with a new secret', async () => {
      const bot = await connect(a);
      fake.reset();
      fake.addBot(bot.token, {
        id: bot.botId,
        accountName: 'bot.ABCDEFGH',
        displayName: 'Tên mới',
      });
      const res = await call(
        app(),
        'POST',
        `/api/workers/${bot.workerId}/channels/zalo/check`,
        a.owner.cookie,
      );
      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({ botName: 'Tên mới', status: 'active' });
      const newSecret = fake.webhookOf(bot.token)?.secretToken ?? '';
      expect(newSecret).not.toBe(bot.secret);
      expect((await post(bot, text(5009, 'x'))).statusCode).toBe(401);
      expect((await post({ ...bot, secret: newSecret }, text(5009, 'x'))).statusCode).toBe(200);
    });
  });

  describe('webhook (3.2)', () => {
    it('a wrong, missing or other-kind secret → 401, nothing stored, Zalo never called', async () => {
      const bot = await connect(a);
      expect((await post(bot, text(5101, 'a'), 'wrong')).statusCode).toBe(401);
      expect((await post(bot, text(5101, 'a'), null)).statusCode).toBe(401);
      expect(await count(a, 'channel_updates', 'worker_channel_id = $1', [bot.channelId])).toBe(0);
      expect(sendsTo(bot)).toHaveLength(0);
      // A Telegram channel id on the Zalo URL.
      const [telegram] = await sqlIn(
        harness,
        a.companyId,
        `insert into worker_channels (company_id, worker_id, kind, status, bot_external_id, bot_username, bot_name,
           token_ciphertext, webhook_secret_hash, connected_by_member_id, connected_at)
         values ($1, $2, 'telegram', 'active', $3, 'tg', 'tg', 'x', sha256(convert_to($4, 'UTF8')), $5, now())
         returning id`,
        [
          a.companyId,
          await workerIn(t, a, 'active'),
          `${Date.now()}`,
          bot.secret,
          a.owner.memberId,
        ],
      );
      expect(
        (await post({ ...bot, channelId: String(telegram?.id) }, text(5101, 'a'))).statusCode,
      ).toBe(401);
    });

    it('30+ wrong secrets a minute from one IP → 429, while the right secret still works', async () => {
      const bot = await connect(a);
      for (let i = 0; i < 30; i += 1) {
        expect((await post(bot, text(5102, 'a'), 'wrong', '10.8.8.8')).statusCode).toBe(401);
      }
      expect((await post(bot, text(5102, 'a'), 'wrong', '10.8.8.8')).statusCode).toBe(429);
      expect((await post(bot, text(5102, 'a'), bot.secret, '10.8.8.8')).statusCode).toBe(200);
    });

    it('the same message_id twice → one message, both 200', async () => {
      const bot = await connect(a);
      await link(a, bot, a.manager.memberId, 5104);
      const update = text(5104, 'Báo giá 20 thùng');
      expect((await post(bot, update)).statusCode).toBe(200);
      expect((await post(bot, update)).statusCode).toBe(200);
      expect(await count(a, 'tasks', 'worker_id = $1', [bot.workerId])).toBe(1);
      expect(t.queue.starts).toHaveLength(1);
    });

    it('an error mid-update → 500, nothing kept, one "send again" reply a minute, no content', async () => {
      const bot = await connect(a);
      const broken = makeZaloApp({
        channelQueue: {
          send: async () => {
            throw new Error('queue down');
          },
          deliver: async () => {
            throw new Error('queue down');
          },
        },
      });
      try {
        const first = await post(
          bot,
          text(5105, 'nội dung bí mật'),
          bot.secret,
          '10.0.0.1',
          broken,
        );
        const second = await post(bot, text(5105, 'lần hai'), bot.secret, '10.0.0.1', broken);
        expect([first.statusCode, second.statusCode]).toEqual([500, 500]);
        await expect.poll(() => sendsTo(bot).length).toBe(1);
        expect(sendsTo(bot)[0]?.payload).toEqual({
          chat_id: zid(5105),
          text: 'Có lỗi khi nhận tin, vui lòng gửi lại.',
        });
        expect(await count(a, 'channel_updates', 'worker_channel_id = $1', [bot.channelId])).toBe(
          0,
        );
        expect(
          await count(a, 'channel_link_codes', 'worker_channel_id = $1', [bot.channelId]),
        ).toBe(0);
        expect(
          await count(a, 'channel_update_failures', 'worker_channel_id = $1', [bot.channelId]),
        ).toBe(0);
      } finally {
        await broken.app.close();
      }
    });

    it("a message naming company B's id is still handled in company A", async () => {
      const bot = await connect(a);
      await link(a, bot, a.manager.memberId, 5106);
      const update = text(5106, 'Báo giá');
      await post(bot, {
        ...update,
        company_id: b.companyId,
        message: { ...update.message, company_id: b.companyId },
      });
      expect(await count(a, 'tasks', 'worker_id = $1', [bot.workerId])).toBe(1);
      expect(await count(b, 'tasks')).toBe(0);
    });
  });

  describe('what a message becomes (3.3)', () => {
    it('a group message, even from a linked Trưởng phòng → 200, nothing stored, Zalo not called', async () => {
      const bot = await connect(a);
      await link(a, bot, a.manager.memberId, 5301);
      const calls = fake.calls.length;
      const res = await post(bot, text(5301, 'Báo giá', 'GROUP'));
      expect(res.statusCode).toBe(200);
      expect(await count(a, 'channel_updates', 'worker_channel_id = $1', [bot.channelId])).toBe(0);
      expect(await count(a, 'tasks', 'worker_id = $1', [bot.workerId])).toBe(0);
      expect(fake.calls).toHaveLength(calls);
    });

    it('a photo → "chưa đọc được file"; a link → the fixed link reply, nothing of the link kept', async () => {
      const bot = await connect(a);
      await link(a, bot, a.manager.memberId, 5302);
      await post(
        bot,
        body('message.image.received', 5302, { photo_url: 'https://x/p.jpg', caption: 'c' }),
      );
      await post(
        bot,
        body('message.link.received', 5302, {
          link_url: 'https://vnexpress.net/',
          title: 'Tiêu đề bí mật',
          description: 'Mô tả',
        }),
      );
      expect(await count(a, 'tasks', 'worker_id = $1', [bot.workerId])).toBe(0);
      const rows = await notices(a, bot.workerId);
      expect(rows.map((r) => r.content)).toEqual([
        expect.stringContaining('chưa đọc được file'),
        'Zalo không gửi kèm lời nhắn khi tin có link. Vui lòng gõ yêu cầu không kèm link, hoặc gửi qua web chat.',
      ]);
      expect(
        await count(
          a,
          'task_messages',
          "content like '%vnexpress%' or content like '%Tiêu đề bí mật%'",
        ),
      ).toBe(0);
    });

    it('an unsupported message is dropped silently', async () => {
      const bot = await connect(a);
      await link(a, bot, a.manager.memberId, 5303);
      expect((await post(bot, body('message.unsupported.received', 5303))).statusCode).toBe(200);
      expect(await count(a, 'channel_updates', 'worker_channel_id = $1', [bot.channelId])).toBe(0);
      expect(t.channelQueue.deliveries).toHaveLength(0);
    });

    it('probation, draft and suspended workers answer with their notice, no model call', async () => {
      for (const [status, words] of [
        ['probation', 'chỉ nhận việc qua web chat'],
        ['draft', 'chưa bắt đầu làm việc'],
        ['suspended', 'đang tạm nghỉ'],
      ] as const) {
        const bot = await connect(a, status);
        await link(a, bot, a.owner.memberId, 5304);
        await post(bot, text(5304, 'Báo giá'));
        expect(await count(a, 'tasks', 'worker_id = $1', [bot.workerId])).toBe(0);
        expect((await notices(a, bot.workerId))[0]?.content).toContain(words);
      }
      expect(t.queue.starts).toHaveLength(0);
    });

    it('an offboarded worker answers "đã nghỉ việc"', async () => {
      const bot = await connect(a);
      await link(a, bot, a.owner.memberId, 5309);
      await sqlIn(
        harness,
        a.companyId,
        "update workers set status = 'offboarded', offboarded_at = now() where id = $1",
        [bot.workerId],
      );
      await post(bot, text(5309, 'Báo giá'));
      expect((await notices(a, bot.workerId))[0]?.content).toContain('nghỉ việc');
    });

    it('Nhân viên not assigned → "chưa được giao việc", no Task', async () => {
      const bot = await connect(a);
      await link(a, bot, a.member.memberId, 5305);
      await post(bot, text(5305, 'Báo giá'));
      expect(await count(a, 'tasks', 'worker_id = $1', [bot.workerId])).toBe(0);
      expect((await notices(a, bot.workerId))[0]?.content).toContain('chưa được giao việc');
    });

    it('an unlinked person: 3 messages in 10 s → counted 3, one link reply; groups not counted', async () => {
      const clock = Date.parse('2026-12-06T03:00:00Z');
      const throttled = makeZaloApp({ now: () => new Date(clock) });
      const bot = await connect(a);
      try {
        for (let i = 0; i < 3; i += 1) {
          expect(
            (await post(bot, text(5306, `lạ ${i}`), bot.secret, '10.0.0.1', throttled)).statusCode,
          ).toBe(200);
        }
        await post(bot, text(5306, 'nhóm', 'GROUP'), bot.secret, '10.0.0.1', throttled);
        const jobs = throttled.channelQueue.jobs.filter((j) => j.kind === 'link_instructions');
        expect(jobs).toEqual([
          {
            kind: 'link_instructions',
            companyId: a.companyId,
            workerChannelId: bot.channelId,
            chatId: zid(5306),
            codeId: expect.any(String),
          },
        ]);
      } finally {
        await throttled.app.close();
      }
      const [row] = await sqlIn(
        harness,
        a.companyId,
        'select stranger_messages from worker_activity_daily where worker_id = $1',
        [bot.workerId],
      );
      expect(row).toEqual({ stranger_messages: 3 });
      expect(await count(a, 'task_messages', "content like 'lạ %'")).toBe(0);
      const [code] = await sqlIn(
        harness,
        a.companyId,
        'select kind, worker_channel_id from channel_link_codes where external_user_id = $1',
        [zid(5306)],
      );
      expect(code).toEqual({ kind: 'zalo', worker_channel_id: bot.channelId });
    });

    it('a link with another bot of the same company does not count for this bot', async () => {
      const first = await connect(a);
      const second = await connect(a);
      await link(a, first, a.manager.memberId, 5307);
      await post(second, text(5307, 'Báo giá'));
      expect(await count(a, 'tasks', 'worker_id = $1', [second.workerId])).toBe(0);
      expect(t.channelQueue.jobs.filter((j) => j.kind === 'link_instructions')).toHaveLength(1);
    });

    it('Trưởng phòng of its department → a Zalo Task', async () => {
      const bot = await connect(a);
      await link(a, bot, a.manager.memberId, 5308);
      await post(bot, text(5308, 'Báo giá 20 thùng'));
      const [task] = await sqlIn(
        harness,
        a.companyId,
        'select source, requested_by_member_id from tasks where worker_id = $1',
        [bot.workerId],
      );
      expect(task).toEqual({ source: 'zalo', requested_by_member_id: a.manager.memberId });
      expect(t.queue.starts).toHaveLength(1);
      const [conversation] = await sqlIn(
        harness,
        a.companyId,
        'select kind, external_chat_id from chat_conversations where worker_id = $1',
        [bot.workerId],
      );
      expect(conversation).toEqual({ kind: 'zalo', external_chat_id: zid(5308) });
    });
  });

  describe('linking Zalo accounts, per bot (4.1)', () => {
    const key = deriveLinkKey(TEST_ENCRYPTION_KEY);

    /** The unlinked person messages the bot; returns the code the bot would show. */
    async function codeFor(bot: Bot, from: number): Promise<string> {
      t.channelQueue.jobs.length = 0;
      await post(bot, text(from, 'báo giá giúp tôi'));
      const job = t.channelQueue.jobs.find((j) => j.kind === 'link_instructions');
      if (job?.kind !== 'link_instructions' || !job.codeId) throw new Error('no code made');
      return formatLinkCode(linkCodeFor(key, job.codeId));
    }

    const preview = (cookie: string, code: string) =>
      call(app(), 'POST', '/api/me/channel-links/preview', cookie, { code });
    const linkWith = (cookie: string, code: string) =>
      call(app(), 'POST', '/api/me/channel-links', cookie, { code });
    const links = (memberId: string) =>
      sqlIn(
        harness,
        a.companyId,
        'select kind, external_user_id, bot_external_id from channel_identities where member_id = $1 order by kind, bot_external_id',
        [memberId],
      );

    it('a stranger gets a code, no Task, nothing stored; preview names the worker; linking keeps Telegram', async () => {
      const bot = await connect(a);
      await sqlIn(
        harness,
        a.companyId,
        `insert into channel_identities (company_id, member_id, kind, external_user_id, display_name)
         values ($1, $2, 'telegram', '777001', 'Tele')`,
        [a.companyId, a.manager.memberId],
      );
      const code = await codeFor(bot, 5701);
      expect(await count(a, 'tasks', 'worker_id = $1', [bot.workerId])).toBe(0);
      expect(await count(a, 'task_messages', "content like '%báo giá giúp tôi%'")).toBe(0);
      const [worker] = await sqlIn(harness, a.companyId, 'select name from workers where id = $1', [
        bot.workerId,
      ]);
      const shown = await preview(a.manager.cookie, code);
      expect(shown.json()).toMatchObject({
        kind: 'zalo',
        displayName: 'Lan',
        username: null,
        workerName: worker?.name,
      });
      t.channelQueue.jobs.length = 0;
      const res = await linkWith(a.manager.cookie, code);
      expect(res.statusCode).toBe(201);
      expect(t.channelQueue.jobs).toEqual([
        expect.objectContaining({ kind: 'link_confirmed', workerChannelId: bot.channelId }),
      ]);
      expect(
        (await links(a.manager.memberId)).filter(
          (r) => r.kind === 'telegram' || r.bot_external_id === bot.botId,
        ),
      ).toEqual([
        { kind: 'telegram', external_user_id: '777001', bot_external_id: null },
        { kind: 'zalo', external_user_id: zid(5701), bot_external_id: bot.botId },
      ]);
      await post(bot, text(5701, 'Báo giá 20 thùng'));
      expect(await count(a, 'tasks', 'worker_id = $1', [bot.workerId])).toBe(1);
      const listed = await call(app(), 'GET', '/api/me/channel-links', a.manager.cookie);
      expect(listed.json().links).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ kind: 'zalo', workerName: worker?.name }),
        ]),
      );
    });

    it("linked with bot A, messaging bot B → a new code; after linking B, A's link stays; relinking A replaces only A", async () => {
      const botA = await connect(a);
      const botB = await connect(a);
      expect((await linkWith(a.owner.cookie, await codeFor(botA, 5702))).statusCode).toBe(201);
      // Zalo gives the same person another id on bot B.
      expect((await linkWith(a.owner.cookie, await codeFor(botB, 5712))).statusCode).toBe(201);
      const ofTheseBots = async () =>
        (await links(a.owner.memberId)).filter((r) =>
          [botA.botId, botB.botId].includes(String(r.bot_external_id)),
        );
      expect(await ofTheseBots()).toHaveLength(2);
      expect((await linkWith(a.owner.cookie, await codeFor(botA, 5722))).statusCode).toBe(201);
      const zalo = await ofTheseBots();
      expect(zalo).toEqual(
        expect.arrayContaining([
          { kind: 'zalo', external_user_id: zid(5722), bot_external_id: botA.botId },
          { kind: 'zalo', external_user_id: zid(5712), bot_external_id: botB.botId },
        ]),
      );
      expect(zalo).toHaveLength(2);
    });

    it('disconnecting and reconnecting the same bot keeps the links: no new code', async () => {
      const bot = await connect(a);
      expect((await linkWith(a.manager.cookie, await codeFor(bot, 5703))).statusCode).toBe(201);
      await app().inject({
        method: 'DELETE',
        url: `/api/workers/${bot.workerId}/channels/zalo`,
        headers: { origin: WEB_ORIGIN, cookie: a.owner.cookie },
      });
      const listed = await call(app(), 'GET', '/api/me/channel-links', a.manager.cookie);
      expect(listed.json().links).toEqual(
        expect.arrayContaining([expect.objectContaining({ kind: 'zalo', workerName: null })]),
      );
      const again = await call(
        app(),
        'PUT',
        `/api/workers/${bot.workerId}/channels/zalo`,
        a.owner.cookie,
        {
          token: bot.token,
        },
      );
      expect(again.statusCode).toBe(201);
      const hook = fake.webhookOf(bot.token);
      const reconnected = {
        ...bot,
        channelId: hook?.url.split('/').at(-1) ?? '',
        secret: hook?.secretToken ?? '',
      };
      expect(reconnected.channelId).not.toBe(bot.channelId);
      t.channelQueue.jobs.length = 0;
      await post(reconnected, text(5703, 'Báo giá 20 thùng'));
      expect(t.channelQueue.jobs.filter((j) => j.kind === 'link_instructions')).toHaveLength(0);
      expect(await count(a, 'tasks', 'worker_id = $1', [bot.workerId])).toBe(1);
    });

    it('an account linked with another member on the same bot → 409; the same id on another bot is not blocked', async () => {
      const bot = await connect(a);
      const other = await connect(a);
      await link(a, bot, a.owner.memberId, 5704);
      const made = async (target: Bot) => {
        const id = (
          await sqlIn(
            harness,
            a.companyId,
            `insert into channel_link_codes (company_id, worker_channel_id, kind, external_user_id, display_name, code_hash, expires_at)
             values ($1, $2, 'zalo', $3, 'Chủ', '\\x00', now() + interval '5 minutes') returning id`,
            [a.companyId, target.channelId, zid(5704)],
          )
        )[0]?.id as string;
        const code = linkCodeFor(key, id);
        await sqlIn(
          harness,
          a.companyId,
          'update channel_link_codes set code_hash = $1 where id = $2',
          [linkCodeHash(code), id],
        );
        return code;
      };
      const taken = await linkWith(a.admin.cookie, await made(bot));
      expect(taken.statusCode).toBe(409);
      expect(taken.json().error.code).toBe('ACCOUNT_TAKEN');
      expect((await linkWith(a.admin.cookie, await made(other))).statusCode).toBe(201);
    });

    it("a Zalo code of company A is refused in B; an account linked in A is a stranger to B's bot", async () => {
      const botA = await connect(a);
      const code = await codeFor(botA, 5705);
      expect((await linkWith(b.member.cookie, code)).statusCode).toBe(400);
      expect((await linkWith(a.member.cookie, code)).statusCode).toBe(201);
      const botB = await connect(b);
      t.channelQueue.jobs.length = 0;
      await post(botB, text(5705, 'báo giá'));
      expect(t.channelQueue.jobs.map((j) => j.kind)).toEqual(['link_instructions']);
      expect(await count(b, 'tasks')).toBe(0);
    });
  });
});
