import { randomBytes } from 'node:crypto';
import { type FakeTelegram, startFakeTelegram } from '@dw/channels/testing-telegram';
import { type FakeZalo, startFakeZalo } from '@dw/channels/testing-zalo';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Harness, makeApp, startHarness } from './support/harness.ts';
import { call, type OrgTenant, seedOrg } from './support/org.ts';
import { addAccounting, type WorkerTenant, workerIn } from './support/workers.ts';

/**
 * Read-only bots of a worker (change add-channel-telegram-ui task 1.1, spec channel-telegram
 * "Xem gọn kênh chat của worker"), against the fake Telegram and Zalo APIs.
 */

const PUBLIC = 'https://dw.test';

describe('GET /api/workers/:id/channels (change add-channel-telegram-ui 1.1)', () => {
  let harness: Harness;
  let telegram: FakeTelegram;
  let zalo: FakeZalo;
  let t: ReturnType<typeof makeApp>;
  let a: WorkerTenant;
  let b: OrgTenant;

  const briefs = (cookie: string, workerId: string) =>
    call(t.app, 'GET', `/api/workers/${workerId}/channels`, cookie);

  async function connectTelegram(org: OrgTenant, workerId: string): Promise<string> {
    const botId = 100_000 + Math.floor(Math.random() * 900_000);
    const token = `${botId}:${randomBytes(27).toString('base64url')}`;
    const username = `AnBot${botId}`;
    telegram.addBot(token, {
      id: botId,
      username,
      firstName: 'An – Gốm An Phú',
      canReadAllGroupMessages: true,
    });
    const res = await call(
      t.app,
      'POST',
      `/api/workers/${workerId}/channels/telegram`,
      org.owner.cookie,
      { token },
    );
    if (res.statusCode !== 201) throw new Error(`telegram: ${res.statusCode} ${res.body}`);
    return username;
  }

  async function connectZalo(org: OrgTenant, workerId: string): Promise<void> {
    const token = `${1000 + Math.floor(Math.random() * 9_000_000)}:${randomBytes(30).toString('base64url')}`;
    zalo.addBot(token, {
      id: `zbot${randomBytes(6).toString('hex')}`,
      accountName: 'bot.ANGOMANP',
      displayName: 'An Zalo',
    });
    const res = await call(
      t.app,
      'PUT',
      `/api/workers/${workerId}/channels/zalo`,
      org.owner.cookie,
      { token },
    );
    if (res.statusCode !== 201) throw new Error(`zalo: ${res.statusCode} ${res.body}`);
  }

  beforeAll(async () => {
    harness = await startHarness();
    telegram = await startFakeTelegram();
    zalo = await startFakeZalo();
    t = makeApp(harness, {
      channels: {
        publicBaseUrl: PUBLIC,
        telegramApiRoot: telegram.apiRoot,
        zaloApiBase: zalo.apiBase,
        linkReplyGapMs: 0,
      },
    });
    a = await addAccounting(t, harness, await seedOrg(t, harness, 'Gốm An Phú'));
    b = await seedOrg(t, harness, 'Công ty Bình Minh');
  });

  afterAll(async () => {
    await t?.app.close();
    await telegram?.close();
    await zalo?.close();
    await harness?.stop();
  });

  it('a Member of the worker department sees name, username and status only', async () => {
    const workerId = await workerIn(t, a, 'active');
    const username = await connectTelegram(a, workerId);

    const res = await briefs(a.member.cookie, workerId);

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      telegram: { status: 'active', botName: 'An – Gốm An Phú', botUsername: username },
      zalo: null,
    });
  });

  it('carries no token, connected time, groups or error codes for either channel', async () => {
    const workerId = await workerIn(t, a, 'active');
    await connectTelegram(a, workerId);
    await connectZalo(a, workerId);

    const res = await briefs(a.owner.cookie, workerId);
    const body = res.json() as Record<string, Record<string, unknown>>;

    expect(Object.keys(body).sort()).toEqual(['telegram', 'zalo']);
    for (const kind of ['telegram', 'zalo']) {
      expect(Object.keys(body[kind] ?? {}).sort()).toEqual(['botName', 'botUsername', 'status']);
    }
    expect(res.body).not.toMatch(/token|connected|group|secret/i);
  });

  it('a removed bot reads as null', async () => {
    const workerId = await workerIn(t, a, 'active');
    await connectTelegram(a, workerId);
    const off = await call(
      t.app,
      'DELETE',
      `/api/workers/${workerId}/channels/telegram`,
      a.owner.cookie,
    );
    expect(off.statusCode).toBe(204);

    const res = await briefs(a.manager.cookie, workerId);

    expect(res.json()).toEqual({ telegram: null, zalo: null });
  });

  it('a Member of another department gets 404', async () => {
    const workerId = await workerIn(t, a, 'active');
    await connectTelegram(a, workerId);

    const res = await briefs(a.accountingMember.cookie, workerId);

    expect(res.statusCode).toBe(404);
    expect(res.body).not.toContain('AnBot');
  });

  it('a worker of another company gets 404 and leaks nothing', async () => {
    const workerId = await workerIn(t, a, 'active');
    const username = await connectTelegram(a, workerId);

    const res = await briefs(b.owner.cookie, workerId);

    expect(res.statusCode).toBe(404);
    expect(res.body).not.toContain(username);
  });

  it('a malformed id gets 404', async () => {
    const res = await briefs(a.owner.cookie, 'not-a-uuid');
    expect(res.statusCode).toBe(404);
  });
});
