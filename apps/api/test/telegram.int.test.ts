import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import { type FakeTelegram, startFakeTelegram } from '@dw/channels/testing-telegram';
import { deriveLinkKey, formatLinkCode, linkCodeFor } from '@dw/core';
import type { ChannelQueue } from '@dw/db/queue';
import { Api } from 'grammy';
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
import { addAccounting, transition, type WorkerTenant, workerIn } from './support/workers.ts';

/**
 * Telegram bots, groups and webhook (change add-channel-telegram tasks 4.3–4.9), against
 * the fake Bot API — never api.telegram.org.
 */

const PUBLIC = 'https://dw.test';
type App = ReturnType<typeof makeApp>;

interface Bot {
  readonly workerId: string;
  readonly channelId: string;
  readonly token: string;
  readonly botId: number;
  readonly username: string;
  readonly secret: string;
}

let nextUpdate = 1;
let nextMessage = 1;
const now = () => Math.floor(Date.now() / 1000);

describe('Telegram channel API (change add-channel-telegram group 4)', () => {
  let harness: Harness;
  let fake: FakeTelegram;
  let t: App;
  let a: WorkerTenant;
  let b: OrgTenant;

  const app = () => t.app;

  function makeTelegramApp(channelQueue?: ChannelQueue): App {
    return makeApp(harness, {
      // No reply throttle by default: most tests send many messages at once (#163 is tested below).
      channels: { publicBaseUrl: PUBLIC, telegramApiRoot: fake.apiRoot, linkReplyGapMs: 0 },
      ...(channelQueue ? { channelQueue } : {}),
    });
  }

  function newToken(): { token: string; botId: number } {
    const botId = 100_000 + Math.floor(Math.random() * 900_000);
    return { token: `${botId}:${randomBytes(27).toString('base64url')}`, botId };
  }

  async function connect(
    org: OrgTenant,
    status: 'active' | 'probation' | 'draft' | 'suspended' = 'active',
    options: { privacyOff?: boolean } = {},
  ): Promise<Bot> {
    const workerId = await workerIn(t, org, status);
    const { token, botId } = newToken();
    const username = `MinhBot${botId}`;
    fake.addBot(token, {
      id: botId,
      username,
      firstName: 'Minh',
      canReadAllGroupMessages: options.privacyOff ?? true,
    });
    const res = await call(
      app(),
      'POST',
      `/api/workers/${workerId}/channels/telegram`,
      org.owner.cookie,
      {
        token,
      },
    );
    if (res.statusCode !== 201) throw new Error(`connect: ${res.statusCode} ${res.body}`);
    const set = fake.callsOf('setWebhook').find((c) => c.token === token);
    const url = String(set?.payload.url ?? '');
    return {
      workerId,
      channelId: url.split('/').at(-1) ?? '',
      token,
      botId,
      username,
      secret: String(set?.payload.secret_token ?? ''),
    };
  }

  const post = (bot: Bot, update: unknown, secret: string | null = bot.secret, ip = '10.0.0.1') =>
    app().inject({
      method: 'POST',
      url: `/webhooks/telegram/${bot.channelId}`,
      remoteAddress: ip,
      headers: secret === null ? {} : { 'x-telegram-bot-api-secret-token': secret },
      payload: update as object,
    });

  const person = (id: number, name = 'Lan') => ({ id, is_bot: false, first_name: name });

  function direct(from: number, text: string) {
    nextUpdate += 1;
    nextMessage += 1;
    return {
      update_id: nextUpdate,
      message: {
        message_id: nextMessage,
        from: person(from),
        chat: { id: from, type: 'private' },
        date: now(),
        text,
      },
    };
  }

  function inGroup(
    chatId: number,
    from: number,
    text: string,
    extra: { mention?: string; replyToBot?: number } = {},
  ) {
    nextUpdate += 1;
    nextMessage += 1;
    const body = extra.mention ? `@${extra.mention} ${text}` : text;
    return {
      update_id: nextUpdate,
      message: {
        message_id: nextMessage,
        from: person(from),
        chat: { id: chatId, type: 'supergroup', title: 'Kinh doanh miền Nam' },
        date: now(),
        text: body,
        ...(extra.mention
          ? { entities: [{ type: 'mention', offset: 0, length: extra.mention.length + 1 }] }
          : {}),
        ...(extra.replyToBot
          ? {
              reply_to_message: {
                message_id: 1,
                from: { id: extra.replyToBot },
                text: 'Báo giá cũ',
              },
            }
          : {}),
      },
    };
  }

  function added(bot: Bot, chatId: number, title = 'Nhóm lạ') {
    nextUpdate += 1;
    return {
      update_id: nextUpdate,
      my_chat_member: {
        chat: { id: chatId, type: 'group', title },
        from: person(6001, 'Người lạ'),
        date: now(),
        old_chat_member: {
          status: 'left',
          user: { id: bot.botId, is_bot: true, first_name: 'Minh' },
        },
        new_chat_member: {
          status: 'member',
          user: { id: bot.botId, is_bot: true, first_name: 'Minh' },
        },
      },
    };
  }

  /** Links `telegramId` to `memberId`, replacing earlier links of either (the API is group 5). */
  async function link(org: OrgTenant, memberId: string, telegramId: number) {
    await sqlIn(
      harness,
      org.companyId,
      "delete from channel_identities where kind = 'telegram' and (member_id = $1 or external_user_id = $2)",
      [memberId, String(telegramId)],
    );
    await sqlIn(
      harness,
      org.companyId,
      `insert into channel_identities (company_id, member_id, kind, external_user_id, display_name)
       values ($1, $2, 'telegram', $3, 'Tên')`,
      [org.companyId, memberId, String(telegramId)],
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

  const groupsOf = (bot: Bot) =>
    call(app(), 'GET', `/api/workers/${bot.workerId}/channels/telegram/groups`, a.owner.cookie);

  beforeAll(async () => {
    harness = await startHarness();
    fake = await startFakeTelegram();
    t = makeTelegramApp();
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
    t.channelQueue.options.length = 0;
    t.queue.starts.length = 0;
  });

  describe('connecting a bot (4.3)', () => {
    it('Admin connects: getMe, webhook with its own secret, token never shown or logged', async () => {
      const workerId = await workerIn(t, a, 'active');
      const { token, botId } = newToken();
      fake.addBot(token, {
        id: botId,
        username: 'MinhBaoGiaBot',
        firstName: 'Minh',
        canReadAllGroupMessages: true,
      });
      const res = await call(
        app(),
        'POST',
        `/api/workers/${workerId}/channels/telegram`,
        a.admin.cookie,
        {
          token,
        },
      );
      expect(res.statusCode).toBe(201);
      expect(res.json()).toMatchObject({
        kind: 'telegram',
        status: 'active',
        botName: 'Minh',
        botUsername: 'MinhBaoGiaBot',
        tokenConfigured: true,
        privacyWarning: false,
      });
      const set = fake.callsOf('setWebhook').find((c) => c.token === token);
      expect(String(set?.payload.url)).toMatch(
        new RegExp(`^${PUBLIC}/webhooks/telegram/[0-9a-f-]{36}$`),
      );
      expect(set?.payload).toMatchObject({
        allowed_updates: ['message', 'my_chat_member'],
        drop_pending_updates: true,
      });
      const secret = String(set?.payload.secret_token);
      expect(secret).toMatch(/^[A-Za-z0-9_-]{43}$/);
      const view = await call(
        app(),
        'GET',
        `/api/workers/${workerId}/channels/telegram`,
        a.admin.cookie,
      );
      for (const body of [res.body, view.body, t.logs()]) {
        expect(body).not.toContain(token);
        expect(body).not.toContain(secret);
      }
      const stored = await sqlIn(
        harness,
        a.companyId,
        'select token_ciphertext from worker_channels where worker_id = $1',
        [workerId],
      );
      expect(String(stored[0]?.token_ciphertext)).not.toContain(token);
      const audit = await auditEventsOf(harness, a.companyId);
      expect(audit.some((e) => e.action === 'channel.connected' && e.target_id === workerId)).toBe(
        true,
      );
    });

    it('a wrong token → 400, nothing stored', async () => {
      const workerId = await workerIn(t, a, 'active');
      const res = await call(
        app(),
        'POST',
        `/api/workers/${workerId}/channels/telegram`,
        a.admin.cookie,
        {
          token: newToken().token,
        },
      );
      expect(res.statusCode).toBe(400);
      expect(res.json().error.code).toBe('TOKEN_INVALID');
      expect(await count(a, 'worker_channels', 'worker_id = $1', [workerId])).toBe(0);
    });

    it('a malformed token is refused before Telegram is called', async () => {
      const workerId = await workerIn(t, a, 'active');
      fake.reset();
      const res = await call(
        app(),
        'POST',
        `/api/workers/${workerId}/channels/telegram`,
        a.admin.cookie,
        {
          token: 'not-a-token',
        },
      );
      expect(res.statusCode).toBe(400);
      expect(fake.calls).toHaveLength(0);
    });

    it('Trưởng phòng and Nhân viên get 403 and Telegram is not called', async () => {
      const workerId = await workerIn(t, a, 'active');
      fake.reset();
      for (const who of [a.manager, a.member]) {
        const res = await call(
          app(),
          'POST',
          `/api/workers/${workerId}/channels/telegram`,
          who.cookie,
          {
            token: newToken().token,
          },
        );
        expect(res.statusCode).toBe(403);
      }
      expect(fake.calls).toHaveLength(0);
    });

    it("another company's worker → 404", async () => {
      const workerId = await workerIn(t, a, 'active');
      const res = await call(
        app(),
        'POST',
        `/api/workers/${workerId}/channels/telegram`,
        b.admin.cookie,
        {
          token: newToken().token,
        },
      );
      expect(res.statusCode).toBe(404);
    });

    it('a bot used by another company → 409 without naming it', async () => {
      const bot = await connect(a);
      const workerB = await workerIn(t, b, 'active');
      const res = await call(
        app(),
        'POST',
        `/api/workers/${workerB}/channels/telegram`,
        b.owner.cookie,
        {
          token: bot.token,
        },
      );
      expect(res.statusCode).toBe(409);
      expect(res.json().error.code).toBe('BOT_IN_USE');
      expect(res.body).not.toContain('Gốm An Phú');
    });

    it('privacy mode on → connected with a warning (0.2 #151)', async () => {
      const workerId = await workerIn(t, a, 'active');
      const { token, botId } = newToken();
      fake.addBot(token, {
        id: botId,
        username: `P${botId}`,
        firstName: 'P',
        canReadAllGroupMessages: false,
      });
      const res = await call(
        app(),
        'POST',
        `/api/workers/${workerId}/channels/telegram`,
        a.owner.cookie,
        { token },
      );
      expect(res.statusCode).toBe(201);
      expect(res.json()).toMatchObject({ status: 'active', privacyWarning: true });
    });

    it('disconnect even when Telegram fails: token erased, webhook refused afterwards', async () => {
      const bot = await connect(a);
      fake.failNext('deleteWebhook', { errorCode: 502, description: 'Bad Gateway' });
      const res = await app().inject({
        method: 'DELETE',
        url: `/api/workers/${bot.workerId}/channels/telegram`,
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
      expect((await post(bot, direct(5001, 'xin chào'))).statusCode).toBe(401);
      const audit = await auditEventsOf(harness, a.companyId);
      expect(audit.some((e) => e.action === 'channel.disconnected')).toBe(true);
    });

    it('disconnecting makes the bot leave its groups first (review)', async () => {
      const bot = await connect(a);
      await post(bot, added(bot, -1006600001, 'G1'));
      fake.reset();
      await app().inject({
        method: 'DELETE',
        url: `/api/workers/${bot.workerId}/channels/telegram`,
        headers: { origin: WEB_ORIGIN, cookie: a.owner.cookie },
      });
      expect(fake.callsOf('leaveChat').map((c) => String(c.payload.chat_id))).toEqual([
        '-1006600001',
      ]);
      expect(fake.calls.map((c) => c.method)).toEqual(['leaveChat', 'deleteWebhook']);
    });

    it('check re-sets a lost webhook with a new secret', async () => {
      const bot = await connect(a);
      await new Api(bot.token, { apiRoot: fake.apiRoot }).deleteWebhook();
      const res = await call(
        app(),
        'POST',
        `/api/workers/${bot.workerId}/channels/telegram/check`,
        a.owner.cookie,
      );
      expect(res.statusCode).toBe(200);
      const sets = fake.callsOf('setWebhook').filter((c) => c.token === bot.token);
      expect(sets).toHaveLength(2);
      const newSecret = String(sets[1]?.payload.secret_token);
      expect((await post(bot, direct(5009, 'x'), bot.secret)).statusCode).toBe(401);
      expect((await post({ ...bot, secret: newSecret }, direct(5009, 'x'))).statusCode).toBe(200);
    });
  });

  describe('webhook (4.5)', () => {
    it('a wrong or missing secret → 401, nothing stored', async () => {
      const bot = await connect(a);
      expect((await post(bot, direct(5101, 'a'), 'wrong')).statusCode).toBe(401);
      expect((await post(bot, direct(5101, 'a'), null)).statusCode).toBe(401);
      expect(await count(a, 'channel_updates', 'worker_channel_id = $1', [bot.channelId])).toBe(0);
      expect(await count(a, 'channel_link_codes', 'worker_channel_id = $1', [bot.channelId])).toBe(
        0,
      );
    });

    it('30+ wrong secrets a minute from one IP → 429, while the right secret still works', async () => {
      const bot = await connect(a);
      for (let i = 0; i < 30; i += 1) {
        expect((await post(bot, direct(5102, 'a'), 'wrong', '10.9.9.9')).statusCode).toBe(401);
      }
      expect((await post(bot, direct(5102, 'a'), 'wrong', '10.9.9.9')).statusCode).toBe(429);
      expect((await post(bot, direct(5102, 'a'), bot.secret, '10.9.9.9')).statusCode).toBe(200);
    });

    it('a busy group: 300 updates a minute all get 200 and the mention gets a Task', async () => {
      const bot = await connect(a);
      const chatId = -1009000000 - Math.floor(Math.random() * 1000);
      await post(bot, added(bot, chatId));
      const [group] = await sqlIn(
        harness,
        a.companyId,
        'select id from chat_groups where worker_channel_id = $1',
        [bot.channelId],
      );
      await call(
        app(),
        'POST',
        `/api/workers/${bot.workerId}/channels/telegram/groups/${group?.id}/register`,
        a.owner.cookie,
      );
      await link(a, a.manager.memberId, 5103);
      for (let i = 0; i < 299; i += 1) {
        expect((await post(bot, inGroup(chatId, 7000 + i, `tin ${i}`))).statusCode).toBe(200);
      }
      expect(
        (await post(bot, inGroup(chatId, 5103, 'báo giá', { mention: bot.username }))).statusCode,
      ).toBe(200);
      expect(
        await count(a, 'tasks', "worker_id = $1 and source = 'telegram'", [bot.workerId]),
      ).toBe(1);
      // Only the mention was stored.
      expect(
        await count(
          a,
          'task_messages m join chat_conversations c on c.id = m.conversation_id',
          'c.worker_channel_id = $1',
          [bot.channelId],
        ),
      ).toBe(1);
    });

    it('the same update twice is handled once and both get 200', async () => {
      const bot = await connect(a);
      await link(a, a.manager.memberId, 5104);
      const update = direct(5104, 'Báo giá 20 thùng');
      expect((await post(bot, update)).statusCode).toBe(200);
      expect((await post(bot, update)).statusCode).toBe(200);
      expect(await count(a, 'tasks', 'worker_id = $1', [bot.workerId])).toBe(1);
      expect(t.queue.starts).toHaveLength(1);
    });

    it('an error mid-update → 500, nothing kept, and the redelivery is processed (#161)', async () => {
      const bot = await connect(a);
      const failing: ChannelQueue = {
        send: async () => {
          throw new Error('queue down');
        },
        deliver: async () => {
          throw new Error('queue down');
        },
      };
      const broken = makeTelegramApp(failing);
      const update = direct(5105, 'xin chào');
      const res = await broken.app.inject({
        method: 'POST',
        url: `/webhooks/telegram/${bot.channelId}`,
        headers: { 'x-telegram-bot-api-secret-token': bot.secret },
        payload: update,
      });
      await broken.app.close();
      expect(res.statusCode).toBe(500);
      expect(await count(a, 'channel_updates', 'worker_channel_id = $1', [bot.channelId])).toBe(0);
      expect(await count(a, 'channel_link_codes', 'worker_channel_id = $1', [bot.channelId])).toBe(
        0,
      );
      expect((await post(bot, update)).statusCode).toBe(200);
      expect(await count(a, 'channel_updates', 'worker_channel_id = $1', [bot.channelId])).toBe(1);
      expect(t.channelQueue.jobs.filter((j) => j.kind === 'link_instructions')).toHaveLength(1);
    });

    it('NUL characters in text and names are dropped, not a failure (#165)', async () => {
      const bot = await connect(a);
      await link(a, a.manager.memberId, 5107);
      const update = direct(5107, 'Báo\u0000 giá');
      (update.message.from as { first_name: string }).first_name = 'L\u0000an';
      expect((await post(bot, update)).statusCode).toBe(200);
      expect(await count(a, 'task_messages', "content = 'Báo giá'")).toBe(1);
      expect((await post(bot, added(bot, -1006700001, 'Nh\u0000óm'))).statusCode).toBe(200);
      expect(await count(a, 'chat_groups', "title = 'Nhóm'")).toBe(1);
    });

    it('an update that keeps failing is dropped after 5 tries with a dead-letter log (#165)', async () => {
      const bot = await connect(a);
      const failing: ChannelQueue = {
        send: async () => {
          throw new Error('always');
        },
        deliver: async () => {
          throw new Error('always');
        },
      };
      const broken = makeTelegramApp(failing);
      const update = direct(5108, 'xin chào');
      const once = () =>
        broken.app.inject({
          method: 'POST',
          url: `/webhooks/telegram/${bot.channelId}`,
          headers: { 'x-telegram-bot-api-secret-token': bot.secret },
          payload: update,
        });
      try {
        for (let i = 0; i < 5; i += 1) expect((await once()).statusCode).toBe(500);
        expect((await once()).statusCode).toBe(200);
        expect(broken.logs()).toContain('telegram update dead_letter');
        expect(broken.logs()).not.toContain('xin chào');
        expect(await count(a, 'channel_updates', 'worker_channel_id = $1', [bot.channelId])).toBe(
          1,
        );
        // The next update of the bot is handled normally.
        expect((await post(bot, direct(5108, 'lần sau'))).statusCode).toBe(200);
      } finally {
        await broken.app.close();
      }
    });

    it("an update naming company B's id is still handled in company A", async () => {
      const bot = await connect(a);
      await link(a, a.manager.memberId, 5106);
      expect(
        (
          await post(bot, {
            ...direct(5106, `companyId=${b.companyId} báo giá`),
            company_id: b.companyId,
          })
        ).statusCode,
      ).toBe(200);
      expect(await count(a, 'tasks', 'worker_id = $1', [bot.workerId])).toBe(1);
      expect(await count(b, 'tasks')).toBe(0);
    });
  });

  describe('required: an unlinked person (4.6)', () => {
    it('gets a code and instructions only: no Task, no cost, content not stored', async () => {
      const bot = await connect(a);
      expect((await post(bot, direct(5201, 'báo giá giúp tôi'))).statusCode).toBe(200);
      expect(await count(a, 'tasks', 'worker_id = $1', [bot.workerId])).toBe(0);
      expect(await count(a, 'cost_entries')).toBe(0);
      expect(await count(a, 'task_messages', "content like '%báo giá giúp tôi%'")).toBe(0);
      const jobs = t.channelQueue.jobs.filter((j) => j.kind === 'link_instructions');
      expect(jobs).toEqual([
        {
          kind: 'link_instructions',
          companyId: a.companyId,
          workerChannelId: bot.channelId,
          chatId: '5201',
          codeId: expect.any(String),
        },
      ]);
      // The job carries the code's id, never the code.
      // Standalone match only: a random UUID can hold a run like `8445-4296`.
      expect(JSON.stringify(jobs)).not.toMatch(
        /(?<![\w-])[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}(?![\w-])/,
      );
    });

    it('messaging 10 times in an hour makes at most 5 codes', async () => {
      const bot = await connect(a);
      for (let i = 0; i < 10; i += 1) {
        await post(bot, direct(5202, `lần ${i}`));
        // Let each code lapse so a new one could be made.
        await sqlIn(
          harness,
          a.companyId,
          "update channel_link_codes set expires_at = now() - interval '1 second' where external_user_id = '5202'",
        );
      }
      expect(await count(a, 'channel_link_codes', "external_user_id = '5202'")).toBe(5);
      const jobs = t.channelQueue.jobs.filter((j) => j.kind === 'link_instructions');
      expect(jobs).toHaveLength(10);
      expect(jobs.slice(5).every((j) => j.kind === 'link_instructions' && j.codeId === null)).toBe(
        true,
      );
    });

    it('while a code is valid it is shown again instead of a new one', async () => {
      const bot = await connect(a);
      await post(bot, direct(5203, 'một'));
      await post(bot, direct(5203, 'hai'));
      expect(await count(a, 'channel_link_codes', "external_user_id = '5203'")).toBe(1);
      const ids = t.channelQueue.jobs.map((j) =>
        j.kind === 'link_instructions' ? j.codeId : null,
      );
      expect(ids[0]).toBe(ids[1]);
    });
  });

  describe('flood from an unlinked person (review, 0.2 #163)', () => {
    it('50 messages within 30 s → one reply job, then one more after the gap', async () => {
      let clock = Date.parse('2026-11-29T03:00:00Z');
      const throttled = makeApp(harness, {
        channels: { publicBaseUrl: PUBLIC, telegramApiRoot: fake.apiRoot },
        now: () => new Date(clock),
      });
      const bot = await connect(a);
      const send = (update: unknown) =>
        throttled.app.inject({
          method: 'POST',
          url: `/webhooks/telegram/${bot.channelId}`,
          headers: { 'x-telegram-bot-api-secret-token': bot.secret },
          payload: update as object,
        });
      try {
        for (let i = 0; i < 50; i += 1)
          expect((await send(direct(5299, `spam ${i}`))).statusCode).toBe(200);
        expect(
          throttled.channelQueue.jobs.filter((j) => j.kind === 'link_instructions'),
        ).toHaveLength(1);
        clock += 30_000;
        await send(direct(5299, 'lần nữa'));
        expect(
          throttled.channelQueue.jobs.filter((j) => j.kind === 'link_instructions'),
        ).toHaveLength(2);
        expect(await count(a, 'channel_link_codes', "external_user_id = '5299'")).toBe(1);
      } finally {
        await throttled.app.close();
      }
    });
  });

  describe('stranger messages are counted for the monitor (change 11 task 6.1, D12)', () => {
    const strangers = (org: OrgTenant, workerId: string) =>
      sqlIn(
        harness,
        org.companyId,
        'select stranger_messages from worker_activity_daily where worker_id = $1',
        [workerId],
      );

    it('3 messages from someone not linked (2 throttled) → 3; a rolled-back update → not counted; B sees none', async () => {
      const clock = Date.parse('2026-11-29T03:00:00Z');
      const throttled = makeApp(harness, {
        channels: { publicBaseUrl: PUBLIC, telegramApiRoot: fake.apiRoot },
        now: () => new Date(clock),
      });
      const bot = await connect(a);
      try {
        for (let i = 0; i < 3; i += 1) {
          const res = await throttled.app.inject({
            method: 'POST',
            url: `/webhooks/telegram/${bot.channelId}`,
            headers: { 'x-telegram-bot-api-secret-token': bot.secret },
            payload: direct(5601, `lạ ${i}`),
          });
          expect(res.statusCode).toBe(200);
        }
        // One reply, two throttled; all three counted.
        expect(
          throttled.channelQueue.jobs.filter((j) => j.kind === 'link_instructions'),
        ).toHaveLength(1);
      } finally {
        await throttled.app.close();
      }
      expect(await strangers(a, bot.workerId)).toEqual([{ stranger_messages: 3 }]);

      const broken = makeTelegramApp({
        send: async () => {
          throw new Error('queue down');
        },
        deliver: async () => {
          throw new Error('queue down');
        },
      });
      const failed = await broken.app.inject({
        method: 'POST',
        url: `/webhooks/telegram/${bot.channelId}`,
        headers: { 'x-telegram-bot-api-secret-token': bot.secret },
        payload: direct(5602, 'lỗi giữa chừng'),
      });
      await broken.app.close();
      expect(failed.statusCode).toBe(500);
      expect(await strangers(a, bot.workerId)).toEqual([{ stranger_messages: 3 }]);
      expect(await count(b, 'worker_activity_daily')).toBe(0);
    });
  });

  describe('required: an unregistered group (4.7)', () => {
    it('added to an unknown group → pending, one line in the group, Owner/Admin alerted, nothing handled', async () => {
      const bot = await connect(a);
      const chatId = -1007000001;
      expect((await post(bot, added(bot, chatId, 'Kinh doanh miền Nam'))).statusCode).toBe(200);
      const groups = (await groupsOf(bot)).json().groups;
      expect(groups).toEqual([
        expect.objectContaining({ title: 'Kinh doanh miền Nam', status: 'pending' }),
      ]);
      const kinds = t.channelQueue.jobs.map((j) => j.kind);
      expect(kinds).toEqual(['group_not_registered', 'group_alert', 'group_expire']);
      const alert = t.channelQueue.options[1];
      expect(alert?.singletonKey).toMatch(new RegExp(`^${a.companyId}:`));
      expect(alert?.startAfter?.getUTCMinutes()).toBe(0);
      const expire = t.channelQueue.options[2]?.startAfter?.getTime() ?? 0;
      expect(expire - Date.now()).toBeGreaterThan(6.9 * 86_400_000);

      t.channelQueue.jobs.length = 0;
      await link(a, a.owner.memberId, 5301);
      expect(
        (await post(bot, inGroup(chatId, 5301, 'báo giá', { mention: bot.username }))).statusCode,
      ).toBe(200);
      expect(await count(a, 'tasks', 'worker_id = $1', [bot.workerId])).toBe(0);
      expect(
        await count(
          a,
          'task_messages m join chat_conversations c on c.id = m.conversation_id',
          'c.worker_channel_id = $1',
          [bot.channelId],
        ),
      ).toBe(0);
      expect(t.channelQueue.jobs).toEqual([]);
      expect(t.channelQueue.deliveries).toEqual([]);
    });

    it('20 unknown groups in a day → 10 pending; the other 10 are left at once, silently', async () => {
      const bot = await connect(a);
      for (let i = 0; i < 20; i += 1) await post(bot, added(bot, -1007100000 - i, `Lạ ${i}`));
      const statuses = (await groupsOf(bot)).json().groups.map((g: { status: string }) => g.status);
      expect(statuses.filter((s: string) => s === 'pending')).toHaveLength(10);
      expect(statuses.filter((s: string) => s === 'left')).toHaveLength(10);
      const kinds = t.channelQueue.jobs.map((j) => j.kind);
      expect(kinds.filter((k) => k === 'group_not_registered')).toHaveLength(10);
      expect(kinds.filter((k) => k === 'leave_group')).toHaveLength(10);
      // All alerts of the hour share one key, so pg-boss keeps one e-mail job.
      const keys = new Set(
        t.channelQueue.options.filter((o) => o.singletonKey).map((o) => o.singletonKey),
      );
      expect(keys.size).toBe(1);
    });

    it('two joins racing for the 10th place do not both get it', async () => {
      const bot = await connect(a);
      for (let i = 0; i < 9; i += 1) await post(bot, added(bot, -1007200000 - i));
      await Promise.all([post(bot, added(bot, -1007209998)), post(bot, added(bot, -1007209999))]);
      expect(
        await count(a, 'chat_groups', "worker_channel_id = $1 and status = 'pending'", [
          bot.channelId,
        ]),
      ).toBe(10);
    });

    it('register → handled; reject → bot leaves; Trưởng phòng 403; other company 404', async () => {
      const bot = await connect(a);
      await post(bot, added(bot, -1007300001, 'G1'));
      await post(bot, added(bot, -1007300002, 'G2'));
      const [g1, g2] = (await groupsOf(bot))
        .json()
        .groups.sort((x: { title: string }, y: { title: string }) =>
          x.title.localeCompare(y.title),
        );
      const url = (id: string, action: string) =>
        `/api/workers/${bot.workerId}/channels/telegram/groups/${id}/${action}`;
      expect((await call(app(), 'POST', url(g1.id, 'register'), a.manager.cookie)).statusCode).toBe(
        403,
      );
      expect((await call(app(), 'POST', url(g1.id, 'register'), b.owner.cookie)).statusCode).toBe(
        404,
      );
      const registered = await call(app(), 'POST', url(g1.id, 'register'), a.admin.cookie);
      expect(registered.json()).toMatchObject({ status: 'registered' });
      t.channelQueue.jobs.length = 0;
      const rejected = await call(app(), 'POST', url(g2.id, 'reject'), a.owner.cookie);
      expect(rejected.json()).toMatchObject({ status: 'rejected' });
      expect(t.channelQueue.jobs).toEqual([
        { kind: 'leave_group', companyId: a.companyId, groupId: g2.id },
      ]);
      expect((await call(app(), 'POST', url(g2.id, 'register'), a.owner.cookie)).statusCode).toBe(
        409,
      );
      // Added back after rejection: leaves again, nobody is told.
      t.channelQueue.jobs.length = 0;
      await post(bot, added(bot, -1007300002, 'G2'));
      expect(t.channelQueue.jobs.map((j) => j.kind)).toEqual(['leave_group']);
      const audit = await auditEventsOf(harness, a.companyId);
      expect(audit.some((e) => e.action === 'chat_group.registered' && e.target_id === g1.id)).toBe(
        true,
      );
    });
  });

  describe('required: no mention in a group (4.8)', () => {
    async function registeredGroup(bot: Bot, chatId: number) {
      await post(bot, added(bot, chatId, 'Kinh doanh'));
      const [group] = (await groupsOf(bot)).json().groups;
      await call(
        app(),
        'POST',
        `/api/workers/${bot.workerId}/channels/telegram/groups/${group.id}/register`,
        a.owner.cookie,
      );
      t.channelQueue.jobs.length = 0;
    }

    it('no mention, no reply to the bot → nothing stored, no Task, nothing sent', async () => {
      const bot = await connect(a);
      await registeredGroup(bot, -1008000001);
      await link(a, a.manager.memberId, 5401);
      fake.reset();
      expect((await post(bot, inGroup(-1008000001, 5401, 'trưa nay ăn gì'))).statusCode).toBe(200);
      expect(await count(a, 'tasks', 'worker_id = $1', [bot.workerId])).toBe(0);
      expect(await count(a, 'task_messages', "content = 'trưa nay ăn gì'")).toBe(0);
      expect(t.channelQueue.jobs).toEqual([]);
      expect(fake.callsOf('sendMessage')).toHaveLength(0);
    });

    it('a reply to the bot is handled like a mention', async () => {
      const bot = await connect(a);
      await registeredGroup(bot, -1008000002);
      await link(a, a.manager.memberId, 5402);
      await post(bot, inGroup(-1008000002, 5402, 'thêm 5 thùng', { replyToBot: bot.botId }));
      expect(await count(a, 'tasks', 'worker_id = $1', [bot.workerId])).toBe(1);
      const [message] = await sqlIn(
        harness,
        a.companyId,
        "select sender_member_id, external_message_id from task_messages where content = 'thêm 5 thùng'",
      );
      expect(message?.sender_member_id).toBe(a.manager.memberId);
      expect(message?.external_message_id).toBeTruthy();
    });

    it('an unlinked person mentioning the bot is told to write privately, without a code', async () => {
      const bot = await connect(a);
      await registeredGroup(bot, -1008000003);
      await post(bot, inGroup(-1008000003, 5403, 'giá?', { mention: bot.username }));
      expect(t.channelQueue.jobs).toEqual([
        expect.objectContaining({ kind: 'link_in_group', chatId: '-1008000003' }),
      ]);
      expect(await count(a, 'channel_link_codes', "external_user_id = '5403'")).toBe(0);
      expect(await count(a, 'tasks', 'worker_id = $1', [bot.workerId])).toBe(0);
    });

    it('an unlinked person mentioning the bot in a group is counted for the monitor (change 11 task 6.1)', async () => {
      const bot = await connect(a);
      await registeredGroup(bot, -1008000601);
      await post(bot, inGroup(-1008000601, 5603, 'giá?', { mention: bot.username }));
      // Not addressed to the worker: dropped, not counted.
      await post(bot, inGroup(-1008000601, 5603, 'chào cả nhà'));
      expect(
        await sqlIn(
          harness,
          a.companyId,
          'select stranger_messages from worker_activity_daily where worker_id = $1',
          [bot.workerId],
        ),
      ).toEqual([{ stranger_messages: 1 }]);
    });
  });

  describe('who may assign work on Telegram (4.9)', () => {
    const notices = (org: OrgTenant, workerId: string) =>
      sqlIn(
        harness,
        org.companyId,
        `select m.content, m.delivery_status from task_messages m
           join chat_conversations c on c.id = m.conversation_id
          where c.worker_id = $1 and m.role = 'notice' order by m.seq`,
        [workerId],
      );

    it('Trưởng phòng of its department → a Telegram Task', async () => {
      const bot = await connect(a);
      await link(a, a.manager.memberId, 5501);
      await post(bot, direct(5501, 'Báo giá 20 thùng'));
      const [task] = await sqlIn(
        harness,
        a.companyId,
        'select source, requested_by_member_id from tasks where worker_id = $1',
        [bot.workerId],
      );
      expect(task).toEqual({ source: 'telegram', requested_by_member_id: a.manager.memberId });
      expect(t.queue.starts).toHaveLength(1);
    });

    it('Nhân viên not assigned → "chưa được giao việc", delivered by a job, no Task', async () => {
      const bot = await connect(a);
      await link(a, a.member.memberId, 5502);
      await post(bot, direct(5502, 'Báo giá'));
      expect(await count(a, 'tasks', 'worker_id = $1', [bot.workerId])).toBe(0);
      const rows = await notices(a, bot.workerId);
      expect(rows).toEqual([
        { content: expect.stringContaining('chưa được giao việc'), delivery_status: 'pending' },
      ]);
      expect(t.channelQueue.deliveries).toHaveLength(1);
    });

    it('a locked member is treated as not assigned', async () => {
      const bot = await connect(a);
      await link(a, a.accountingMember.memberId, 5503);
      await sqlIn(
        harness,
        a.companyId,
        "update members set status = 'locked', locked_at = now() where id = $1",
        [a.accountingMember.memberId],
      );
      await post(bot, direct(5503, 'Báo giá'));
      expect(await count(a, 'tasks', 'worker_id = $1', [bot.workerId])).toBe(0);
      expect((await notices(a, bot.workerId))[0]?.content).toContain('chưa được giao việc');
    });

    it('a probation worker answers "web chat only", even to its tester (#146)', async () => {
      const bot = await connect(a, 'probation');
      await call(app(), 'PUT', `/api/workers/${bot.workerId}/testers`, a.owner.cookie, {
        memberIds: [a.manager.memberId],
      });
      await link(a, a.manager.memberId, 5504);
      await post(bot, direct(5504, 'Báo giá'));
      expect(await count(a, 'tasks', 'worker_id = $1', [bot.workerId])).toBe(0);
      expect((await notices(a, bot.workerId))[0]?.content).toContain('chỉ nhận việc qua web chat');
    });

    it('draft and suspended workers answer with their notice', async () => {
      const draft = await connect(a, 'draft');
      await link(a, a.owner.memberId, 5505);
      await post(draft, direct(5505, 'Báo giá'));
      expect((await notices(a, draft.workerId))[0]?.content).toContain('chưa bắt đầu làm việc');
      const suspended = await connect(a, 'suspended');
      await post(suspended, direct(5505, 'Báo giá'));
      expect((await notices(a, suspended.workerId))[0]?.content).toContain('đang tạm nghỉ');
    });

    it('a photo → "chỉ văn bản", no Task', async () => {
      const bot = await connect(a);
      await link(a, a.manager.memberId, 5506);
      nextUpdate += 1;
      await post(bot, {
        update_id: nextUpdate,
        message: {
          message_id: 1,
          from: person(5506),
          chat: { id: 5506, type: 'private' },
          date: now(),
          photo: [{ file_id: 'x', file_unique_id: 'y', width: 1, height: 1 }],
        },
      });
      expect(await count(a, 'tasks', 'worker_id = $1', [bot.workerId])).toBe(0);
      expect((await notices(a, bot.workerId))[0]?.content).toContain('chưa đọc được file');
    });
  });

  describe('linking accounts (5.1)', () => {
    const key = deriveLinkKey(TEST_ENCRYPTION_KEY);

    /** The unlinked person messages the bot; returns the code the bot would show. */
    async function codeFor(bot: Bot, telegramId: number): Promise<string> {
      t.channelQueue.jobs.length = 0;
      await post(bot, direct(telegramId, 'xin chào'));
      const job = t.channelQueue.jobs.find((j) => j.kind === 'link_instructions');
      if (job?.kind !== 'link_instructions' || !job.codeId) throw new Error('no code made');
      return formatLinkCode(linkCodeFor(key, job.codeId));
    }

    const preview = (cookie: string, code: string) =>
      call(app(), 'POST', '/api/me/channel-links/preview', cookie, { code });
    const linkWith = (cookie: string, code: string) =>
      call(app(), 'POST', '/api/me/channel-links', cookie, { code });
    const del = (url: string, cookie: string) =>
      app().inject({ method: 'DELETE', url, headers: { origin: WEB_ORIGIN, cookie } });

    it('preview shows the Telegram name; linking stores it, confirms on Telegram and the next message is work', async () => {
      const bot = await connect(a);
      const code = await codeFor(bot, 5601);
      const shown = await preview(a.manager.cookie, code.toLowerCase());
      expect(shown.statusCode).toBe(200);
      expect(shown.json()).toMatchObject({ kind: 'telegram', displayName: 'Lan' });
      t.channelQueue.jobs.length = 0;
      const res = await linkWith(a.manager.cookie, code);
      expect(res.statusCode).toBe(201);
      expect(res.json()).toMatchObject({ kind: 'telegram', displayName: 'Lan' });
      expect(t.channelQueue.jobs).toEqual([
        expect.objectContaining({ kind: 'link_confirmed', identityId: res.json().id }),
      ]);
      const audit = await auditEventsOf(harness, a.companyId);
      expect(
        audit.some(
          (e) => e.action === 'channel_identity.linked' && e.target_id === a.manager.memberId,
        ),
      ).toBe(true);
      await post(bot, direct(5601, 'Báo giá 20 thùng'));
      expect(await count(a, 'tasks', 'worker_id = $1', [bot.workerId])).toBe(1);
    });

    it('a used or expired code → 400', async () => {
      const bot = await connect(a);
      const code = await codeFor(bot, 5602);
      expect((await linkWith(a.manager.cookie, code)).statusCode).toBe(201);
      const again = await linkWith(a.admin.cookie, code);
      expect(again.statusCode).toBe(400);
      expect(again.json().error.code).toBe('CODE_INVALID');
      const late = await codeFor(bot, 5612);
      await sqlIn(
        harness,
        a.companyId,
        "update channel_link_codes set expires_at = now() - interval '1 second' where external_user_id = '5612'",
      );
      expect((await linkWith(a.admin.cookie, late)).statusCode).toBe(400);
    });

    it('10 wrong codes in an hour → the 11th try is 429, even with a right code', async () => {
      // Company B's Trưởng phòng: nobody else's attempts count against them.
      const bot = await connect(b);
      const code = await codeFor(bot, 5603);
      for (let i = 0; i < 10; i += 1) {
        expect((await linkWith(b.manager.cookie, 'ZZZZ-ZZZZ')).statusCode).toBe(400);
      }
      const blocked = await linkWith(b.manager.cookie, code);
      expect(blocked.statusCode).toBe(429);
      expect(await count(b, 'channel_identities', "external_user_id = '5603'")).toBe(0);
    });

    it('parallel wrong codes cannot slip past the limit of 10', async () => {
      const results = await Promise.all(
        Array.from({ length: 15 }, () => linkWith(b.admin.cookie, 'YYYY-YYYY')),
      );
      expect(results.filter((r) => r.statusCode === 400)).toHaveLength(10);
      expect(results.filter((r) => r.statusCode === 429)).toHaveLength(5);
    });

    it('a Telegram account already linked to someone else → 409, both links unchanged', async () => {
      const bot = await connect(a);
      await link(a, a.owner.memberId, 5604);
      // A code made earlier, before the owner linked it.
      const id = (
        await sqlIn(
          harness,
          a.companyId,
          `insert into channel_link_codes (company_id, worker_channel_id, kind, external_user_id, display_name, code_hash, expires_at)
         values ($1, $2, 'telegram', '5604', 'Chủ', '\\x00', now() + interval '5 minutes') returning id`,
          [a.companyId, bot.channelId],
        )
      )[0]?.id as string;
      const code = linkCodeFor(key, id);
      const { linkCodeHash } = await import('@dw/core');
      await sqlIn(
        harness,
        a.companyId,
        'update channel_link_codes set code_hash = $1 where id = $2',
        [linkCodeHash(code), id],
      );
      const res = await linkWith(a.admin.cookie, code);
      expect(res.statusCode).toBe(409);
      expect(res.json().error.code).toBe('ACCOUNT_TAKEN');
      const [owner] = await sqlIn(
        harness,
        a.companyId,
        "select member_id from channel_identities where external_user_id = '5604'",
      );
      expect(owner?.member_id).toBe(a.owner.memberId);
    });

    it("a new account replaces the member's old one", async () => {
      const bot = await connect(a);
      await link(a, a.accountingManager.memberId, 5605);
      expect(
        (await linkWith(a.accountingManager.cookie, await codeFor(bot, 5615))).statusCode,
      ).toBe(201);
      const rows = await sqlIn(
        harness,
        a.companyId,
        'select external_user_id from channel_identities where member_id = $1',
        [a.accountingManager.memberId],
      );
      expect(rows).toEqual([{ external_user_id: '5615' }]);
    });

    it("company A's code cannot be used in company B; an account linked in A is a stranger to B's bot", async () => {
      const botA = await connect(a);
      const code = await codeFor(botA, 5606);
      expect((await linkWith(b.member.cookie, code)).statusCode).toBe(400);
      expect((await linkWith(a.member.cookie, code)).statusCode).toBe(201);
      const botB = await connect(b);
      t.channelQueue.jobs.length = 0;
      await post(botB, direct(5606, 'báo giá'));
      expect(t.channelQueue.jobs.map((j) => j.kind)).toEqual(['link_instructions']);
      expect(await count(b, 'tasks')).toBe(0);
    });

    it('self-unlink → the next message gets a new code; locked rules stay in code', async () => {
      const bot = await connect(a);
      const linked = await linkWith(a.manager.cookie, await codeFor(bot, 5607));
      const list = await call(app(), 'GET', '/api/me/channel-links', a.manager.cookie);
      expect(list.json().links.map((l: { id: string }) => l.id)).toContain(linked.json().id);
      expect(
        (await del(`/api/me/channel-links/${linked.json().id}`, a.manager.cookie)).statusCode,
      ).toBe(204);
      t.channelQueue.jobs.length = 0;
      await post(bot, direct(5607, 'báo giá'));
      expect(t.channelQueue.jobs.map((j) => j.kind)).toEqual(['link_instructions']);
    });

    it("Nhân viên cannot see others' links; Admin can and removes them; other company → 404", async () => {
      const bot = await connect(a);
      const linked = await linkWith(a.accountingManager.cookie, await codeFor(bot, 5608));
      const url = `/api/members/${a.accountingManager.memberId}/channel-links`;
      expect((await call(app(), 'GET', url, a.member.cookie)).statusCode).toBe(403);
      const seen = await call(app(), 'GET', url, a.admin.cookie);
      expect(seen.json().links).toHaveLength(1);
      expect((await del(`${url}/${linked.json().id}`, b.admin.cookie)).statusCode).toBe(404);
      expect((await del(`${url}/${linked.json().id}`, a.admin.cookie)).statusCode).toBe(204);
      const audit = await auditEventsOf(harness, a.companyId);
      expect(
        audit.some(
          (e) => e.action === 'channel_identity.unlinked' && e.actor_member_id === a.admin.memberId,
        ),
      ).toBe(true);
    });
  });

  describe('offboarding a worker with a bot (6.5)', () => {
    it('its bot leaves every group; 1:1 answers "đã nghỉ việc"; Nhân viên gets 403', async () => {
      const bot = await connect(a);
      await post(bot, added(bot, -1009500001, 'G1'));
      await post(bot, added(bot, -1009500002, 'G2'));
      const [g1] = (await groupsOf(bot)).json().groups;
      await call(
        app(),
        'POST',
        `/api/workers/${bot.workerId}/channels/telegram/groups/${g1.id}/register`,
        a.owner.cookie,
      );
      const [worker] = await sqlIn(harness, a.companyId, 'select name from workers where id = $1', [
        bot.workerId,
      ]);
      const offboard = (cookie: string) =>
        transition(app(), cookie, bot.workerId, 'offboard', 'active', {
          reason: 'Đổi sang dùng Zalo OA',
          confirmName: worker?.name,
        });
      expect((await offboard(a.member.cookie)).statusCode).toBe(403);
      expect(
        await count(a, 'chat_groups', "worker_channel_id = $1 and status = 'left'", [
          bot.channelId,
        ]),
      ).toBe(0);
      t.channelQueue.jobs.length = 0;
      expect((await offboard(a.owner.cookie)).statusCode).toBe(200);
      expect(t.channelQueue.jobs.map((j) => j.kind)).toEqual(['leave_group', 'leave_group']);
      const groups = await sqlIn(
        harness,
        a.companyId,
        'select status, left_reason from chat_groups where worker_channel_id = $1',
        [bot.channelId],
      );
      expect(groups.every((g) => g.status === 'left' && g.left_reason === 'offboarded')).toBe(true);
      await link(a, a.manager.memberId, 5701);
      await post(bot, direct(5701, 'Báo giá'));
      const [notice] = await sqlIn(
        harness,
        a.companyId,
        `select m.content from task_messages m join chat_conversations c on c.id = m.conversation_id
          where c.worker_id = $1 and m.role = 'notice'`,
        [bot.workerId],
      );
      expect(notice?.content).toContain('đã nghỉ việc');
      expect(await count(a, 'tasks', 'worker_id = $1', [bot.workerId])).toBe(0);
    });
  });

  describe('scripts/telegram-connect.sh (7.2)', () => {
    it('connects a bot with the token from stdin and never prints it', async () => {
      const script = fileURLToPath(
        new URL('../../../scripts/telegram-connect.sh', import.meta.url),
      );
      const server = makeTelegramApp();
      await server.app.listen({ port: 0, host: '127.0.0.1' });
      try {
        const { port } = server.app.server.address() as AddressInfo;
        const workerId = await workerIn(t, a, 'active');
        const { token, botId } = newToken();
        fake.addBot(token, {
          id: botId,
          username: `Script${botId}`,
          firstName: 'Minh',
          canReadAllGroupMessages: true,
        });
        const output = await new Promise<{ code: number; stdout: string; stderr: string }>(
          (resolve) => {
            const child = execFile(
              script,
              [`http://127.0.0.1:${port}`, workerId],
              { env: { ...process.env, DW_SESSION_COOKIE: a.owner.cookie, DW_ORIGIN: WEB_ORIGIN } },
              (error, stdout, stderr) =>
                resolve({
                  code: error ? Number((error as { code?: number }).code ?? 1) : 0,
                  stdout,
                  stderr,
                }),
            );
            child.stdin?.end(`${token}\n`);
          },
        );
        expect(output.code).toBe(0);
        expect(output.stdout).toContain(`Script${botId}`);
        expect(`${output.stdout}${output.stderr}`).not.toContain(token);
        expect(fake.callsOf('setWebhook').some((c) => c.token === token)).toBe(true);
      } finally {
        await server.app.close();
      }
    });
  });
});
