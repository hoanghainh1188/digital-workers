import { randomBytes } from 'node:crypto';
import { createSecretBox } from '@dw/crypto';
import {
  chatConversations,
  createDatabase,
  type Database,
  taskMessages,
  withCompany,
  workerChannels,
} from '@dw/db';
import { eq } from '@dw/db/drizzle';
import { startTestPostgres, type TestPostgres } from '@dw/db/testing';
import { addWorker, seedTenant, type TenantFixture } from '@dw/db/testing/fixtures';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createZaloChannel, createZaloClient, tokenAad, type ZaloChannel } from '../src/index.ts';
import { type FakeZalo, startFakeZalo } from '../src/testing-zalo.ts';

/** Zalo adapter against the fake Zalo (change add-channel-zalo-dm task 2.1, design D5). */

const secrets = createSecretBox(randomBytes(32));
const CHAT = '9a1b2c3d4e5f6a7b8c9d';

interface Bot {
  readonly channelId: string;
  readonly conversationId: string;
  readonly token: string;
}

async function addBot(app: Database, tenant: TenantFixture, workerId: string): Promise<Bot> {
  const token = `${randomBytes(4).toString('hex')}:${randomBytes(24).toString('base64url')}`;
  return withCompany(app, tenant.companyId, async (tx) => {
    const [channel] = await tx
      .insert(workerChannels)
      .values({
        companyId: tenant.companyId,
        workerId,
        kind: 'zalo',
        status: 'active',
        botExternalId: `zbot-${randomBytes(4).toString('hex')}`,
        botUsername: 'bot.ABCDEFGH',
        botName: 'Minh',
        tokenCiphertext: 'placeholder',
        webhookSecretHash: Buffer.alloc(32),
        connectedByMemberId: tenant.ownerMemberId,
        connectedAt: new Date(),
      })
      .returning({ id: workerChannels.id });
    const channelId = channel?.id ?? '';
    await tx
      .update(workerChannels)
      .set({ tokenCiphertext: secrets.seal(token, tokenAad(channelId)) })
      .where(eq(workerChannels.id, channelId));
    const [direct] = await tx
      .insert(chatConversations)
      .values({
        companyId: tenant.companyId,
        workerId,
        memberId: tenant.ownerMemberId,
        kind: 'zalo',
        workerChannelId: channelId,
        externalChatId: CHAT,
      })
      .returning({ id: chatConversations.id });
    return { channelId, conversationId: direct?.id ?? '', token };
  });
}

describe('Zalo channel adapter (design D5, D10)', () => {
  let pgTest: TestPostgres;
  let app: Database;
  let fake: FakeZalo;
  let tenant: TenantFixture;
  let workerId: string;
  let bot: Bot;
  let channel: ZaloChannel;
  const sleeps: number[] = [];
  const revoked: string[] = [];
  const quota: string[] = [];

  const target = () =>
    ({
      kind: 'zalo',
      companyId: tenant.companyId,
      workerId,
      chatExternalId: bot.conversationId,
    }) as const;

  const deliveries = () =>
    withCompany(app, tenant.companyId, (tx) =>
      tx
        .select({
          content: taskMessages.content,
          status: taskMessages.deliveryStatus,
          error: taskMessages.deliveryError,
          attempts: taskMessages.deliveryAttempts,
        })
        .from(taskMessages)
        .where(eq(taskMessages.conversationId, bot.conversationId))
        .orderBy(taskMessages.seq),
    );

  const answer = (text: string) => channel.send(target(), { text, role: 'worker', taskId: null });

  beforeAll(async () => {
    pgTest = await startTestPostgres();
    app = createDatabase(pgTest.appUrl, { max: 4 });
    fake = await startFakeZalo();
  });

  afterAll(async () => {
    await fake?.close();
    await app?.close();
    await pgTest?.stop();
  });

  beforeEach(async () => {
    fake.reset();
    sleeps.length = 0;
    revoked.length = 0;
    quota.length = 0;
    tenant = await seedTenant(app, `zl-${randomBytes(3).toString('hex')}`);
    workerId = await addWorker(app, tenant);
    bot = await addBot(app, tenant, workerId);
    fake.addBot(bot.token, { id: 'zbot', accountName: 'bot.ABCDEFGH', displayName: 'Minh' });
    channel = createZaloChannel({
      database: app,
      secrets,
      apiBase: fake.apiBase,
      logger: { warn: () => undefined },
      onTokenRevoked: async (_companyId, channelId) => {
        revoked.push(channelId);
      },
      onQuotaExhausted: async (_companyId, channelId) => {
        quota.push(channelId);
      },
      sleep: async (ms) => {
        sleeps.push(ms);
      },
    });
  });

  it('is 1:1 text only, 2.000 characters', () => {
    expect(channel.capabilities).toEqual({ groups: false, buttons: false, files: false });
    expect(channel.maxTextLength).toBe(2000);
  });

  it('a 4.500-character answer arrives as 3 messages of at most 2.000 that join back exactly', async () => {
    const paragraph = `${'Dòng báo giá chi tiết. '.repeat(20).trim()}\n\n`;
    const text = paragraph
      .repeat(Math.ceil(4500 / paragraph.length))
      .slice(0, 4500)
      .trimEnd();
    const { externalIds, delivered } = await answer(text);
    const sent = fake.callsOf('sendMessage').map((call) => String(call.payload.text));
    expect(sent).toHaveLength(3);
    expect(sent.every((part) => part.length <= 2000)).toBe(true);
    const squash = (value: string) => value.replace(/\s+/g, '');
    expect(squash(sent.join(''))).toBe(squash(text));
    expect(fake.callsOf('sendMessage')[0]?.payload).toEqual({ chat_id: CHAT, text: sent[0] });
    expect(delivered).toBe(true);
    expect(externalIds).toHaveLength(3);
    expect((await deliveries()).map((row) => row.status)).toEqual([
      'delivered',
      'delivered',
      'delivered',
    ]);
  });

  it('keeps an emoji or a combined letter whole at the split point', async () => {
    const text = `${'a'.repeat(1999)}👍🏽${'b'.repeat(10)}é${'c'.repeat(1990)}`;
    await answer(text);
    const sent = fake.callsOf('sendMessage').map((call) => String(call.payload.text));
    expect(sent.every((part) => part.length <= 2000)).toBe(true);
    expect(sent.join('')).toBe(text);
    expect(sent.some((part) => part.includes('👍🏽'))).toBe(true);
    expect(sent.some((part) => part.includes('é'))).toBe(true);
  });

  it('a fixed notice over 2,000 characters is cut where splitText cuts, never inside an emoji', async () => {
    const text = `${'a'.repeat(1999)}👍🏽 và thêm chữ`;
    await channel.sendNotice({
      companyId: tenant.companyId,
      workerChannelId: bot.channelId,
      chatId: CHAT,
      text,
    });
    const [sent] = fake.callsOf('sendMessage').map((call) => String(call.payload.text));
    expect(sent?.length).toBeLessThanOrEqual(2000);
    expect(sent).not.toMatch(/[\uD800-\uDBFF]$/);
    expect(text.startsWith(sent ?? '?')).toBe(true);
  });

  it('502 fails after exactly one call', async () => {
    fake.failNext('sendMessage', { errorCode: 502 });
    expect((await answer('Chào anh')).delivered).toBe(false);
    expect(fake.callsOf('sendMessage')).toHaveLength(1);
    expect(await deliveries()).toEqual([
      { content: 'Chào anh', status: 'failed', error: 'zalo_502', attempts: 1 },
    ]);
  });

  it('429 fails without a retry and reports the exhausted quota; the channel stays active', async () => {
    fake.failNext('sendMessage', { errorCode: 429 });
    await answer('Chào anh');
    expect(fake.callsOf('sendMessage')).toHaveLength(1);
    expect(quota).toEqual([bot.channelId]);
    expect((await deliveries())[0]).toMatchObject({ status: 'failed', error: 'zalo_429' });
    const [row] = await withCompany(app, tenant.companyId, (tx) =>
      tx
        .select({ status: workerChannels.status })
        .from(workerChannels)
        .where(eq(workerChannels.id, bot.channelId)),
    );
    expect(row?.status).toBe('active');
  });

  it('a refused connection is retried, then delivered', async () => {
    let refused = 0;
    const real = fetch;
    channel = createZaloChannel({
      database: app,
      secrets,
      logger: { warn: () => undefined },
      client: createZaloClient({
        apiBase: fake.apiBase,
        fetch: (async (url: string, init: RequestInit) => {
          if (refused === 0) {
            refused += 1;
            throw new TypeError('fetch failed', {
              cause: Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }),
            });
          }
          return real(url, init);
        }) as unknown as typeof fetch,
      }),
      sleep: async (ms) => {
        sleeps.push(ms);
      },
    });
    expect((await answer('Chào anh')).delivered).toBe(true);
    expect(fake.callsOf('sendMessage')).toHaveLength(1);
    expect(sleeps).toContain(1000);
    expect((await deliveries())[0]).toMatchObject({ status: 'delivered', attempts: 2 });
  });

  it('a connection dropped mid-request is not resent (it may have arrived)', async () => {
    fake.failNext('sendMessage', { disconnect: true });
    expect((await answer('Chào anh')).delivered).toBe(false);
    expect(fake.callsOf('sendMessage')).toHaveLength(1);
    expect((await deliveries())[0]).toMatchObject({ status: 'failed', error: 'zalo_timeout' });
  });

  it('401 marks the channel error once and stops later parts', async () => {
    fake.revoke(bot.token);
    await answer('Một\n\n'.concat('x'.repeat(2100)));
    expect(revoked).toEqual([bot.channelId]);
    expect((await deliveries()).map((row) => row.error)).toEqual([
      'zalo_401',
      'previous_part_failed',
    ]);
    const [row] = await withCompany(app, tenant.companyId, (tx) =>
      tx
        .select({ status: workerChannels.status })
        .from(workerChannels)
        .where(eq(workerChannels.id, bot.channelId)),
    );
    expect(row?.status).toBe('error');
  });

  it('a bot just disconnected is never called', async () => {
    await withCompany(app, tenant.companyId, (tx) =>
      tx
        .update(workerChannels)
        .set({ status: 'disconnected', disconnectedAt: new Date(), tokenCiphertext: null })
        .where(eq(workerChannels.id, bot.channelId)),
    );
    await answer('Chào anh');
    expect(fake.calls).toHaveLength(0);
    expect((await deliveries())[0]).toMatchObject({ status: 'failed', error: 'channel_inactive' });
  });

  it('typing goes to the chat; a typing failure is ignored', async () => {
    await channel.sendTyping(target());
    fake.failNext('sendChatAction', { errorCode: 502 });
    await channel.sendTyping(target());
    expect(fake.callsOf('sendChatAction').map((call) => call.payload)).toEqual([
      { chat_id: CHAT, action: 'typing' },
      { chat_id: CHAT, action: 'typing' },
    ]);
  });

  it('a plain-text approval request goes to the approver through the bot', async () => {
    const result = await channel.sendApproval(
      { companyId: tenant.companyId, chatExternalId: 'approver-1', workerChannelId: bot.channelId },
      { approvalId: 'a1', text: 'Việc K7Q2 cần duyệt', buttons: 'decide' },
    );
    expect(result).toMatchObject({ delivered: true });
    expect(fake.callsOf('sendMessage')[0]?.payload).toEqual({
      chat_id: 'approver-1',
      text: 'Việc K7Q2 cần duyệt',
    });
  });
});
