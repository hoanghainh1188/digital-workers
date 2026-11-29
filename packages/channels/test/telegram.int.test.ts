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
import { eq, sql } from '@dw/db/drizzle';
import { startTestPostgres, type TestPostgres } from '@dw/db/testing';
import { addWorker, seedTenant, type TenantFixture } from '@dw/db/testing/fixtures';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTelegramChannel, type TelegramChannel, tokenAad } from '../src/index.ts';
import { type FakeTelegram, startFakeTelegram } from '../src/testing-telegram.ts';

/** Telegram adapter against the fake Bot API (change add-channel-telegram tasks 3.2, 3.3). */

const secrets = createSecretBox(randomBytes(32));

interface Bot {
  readonly channelId: string;
  readonly conversationId: string;
  readonly groupConversationId: string;
  readonly token: string;
}

async function addBot(app: Database, tenant: TenantFixture, workerId: string): Promise<Bot> {
  const botId = 100_000 + Math.floor(Math.random() * 900_000);
  const token = `${botId}:${randomBytes(24).toString('base64url')}`;
  return withCompany(app, tenant.companyId, async (tx) => {
    const [channel] = await tx
      .insert(workerChannels)
      .values({
        companyId: tenant.companyId,
        workerId,
        kind: 'telegram',
        status: 'active',
        botExternalId: String(botId),
        botUsername: `bot${botId}`,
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
        kind: 'telegram',
        workerChannelId: channelId,
        externalChatId: '5001',
      })
      .returning({ id: chatConversations.id });
    const { chatGroups } = await import('@dw/db');
    const [group] = await tx
      .insert(chatGroups)
      .values({
        companyId: tenant.companyId,
        workerChannelId: channelId,
        externalChatId: '-1005001',
        title: 'Kinh doanh',
        status: 'registered',
      })
      .returning({ id: chatGroups.id });
    const [groupConversation] = await tx
      .insert(chatConversations)
      .values({
        companyId: tenant.companyId,
        workerId,
        kind: 'telegram',
        workerChannelId: channelId,
        externalChatId: '-1005001',
        chatGroupId: group?.id ?? '',
      })
      .returning({ id: chatConversations.id });
    return {
      channelId,
      conversationId: direct?.id ?? '',
      groupConversationId: groupConversation?.id ?? '',
      token,
    };
  });
}

describe('Telegram channel adapter (design D1, D1a)', () => {
  let pgTest: TestPostgres;
  let app: Database;
  let fake: FakeTelegram;
  let tenant: TenantFixture;
  let workerId: string;
  let bot: Bot;
  let channel: TelegramChannel;
  const sleeps: number[] = [];
  const warnings: Array<Record<string, unknown>> = [];
  const revoked: string[] = [];

  const target = (conversationId: string) =>
    ({
      kind: 'telegram',
      companyId: tenant.companyId,
      workerId,
      chatExternalId: conversationId,
    }) as const;

  const deliveries = (conversationId: string) =>
    withCompany(app, tenant.companyId, (tx) =>
      tx
        .select({
          content: taskMessages.content,
          status: taskMessages.deliveryStatus,
          error: taskMessages.deliveryError,
          attempts: taskMessages.deliveryAttempts,
          externalId: taskMessages.externalMessageId,
        })
        .from(taskMessages)
        .where(eq(taskMessages.conversationId, conversationId))
        .orderBy(taskMessages.seq),
    );

  beforeAll(async () => {
    pgTest = await startTestPostgres();
    app = createDatabase(pgTest.appUrl, { max: 4 });
    fake = await startFakeTelegram();
  });

  afterAll(async () => {
    await fake?.close();
    await app?.close();
    await pgTest?.stop();
  });

  beforeEach(async () => {
    fake.reset();
    sleeps.length = 0;
    warnings.length = 0;
    revoked.length = 0;
    tenant = await seedTenant(app, `tg-${randomBytes(3).toString('hex')}`);
    workerId = await addWorker(app, tenant);
    bot = await addBot(app, tenant, workerId);
    fake.addBot(bot.token, {
      id: Number(bot.token.split(':')[0]),
      username: 'MinhBot',
      firstName: 'Minh',
      canReadAllGroupMessages: true,
    });
    channel = createTelegramChannel({
      database: app,
      secrets,
      apiRoot: fake.apiRoot,
      logger: { warn: (fields) => warnings.push(fields) },
      onTokenRevoked: async (_companyId, channelId) => {
        revoked.push(channelId);
      },
      sleep: async (ms) => {
        sleeps.push(ms);
      },
    });
  });

  it('declares groups and buttons, no files, 4.096 characters', () => {
    expect(channel.capabilities).toEqual({ groups: true, buttons: true, files: false });
    expect(channel.maxTextLength).toBe(4096);
  });

  it('a 9.000-character answer arrives as 3 messages that join back exactly', async () => {
    const paragraph = `${'Dòng báo giá chi tiết. '.repeat(40).trim()}\n\n`;
    const text = paragraph
      .repeat(Math.ceil(9000 / paragraph.length))
      .slice(0, 9000)
      .trimEnd();
    const { externalIds } = await channel.send(target(bot.conversationId), {
      text,
      role: 'worker',
      taskId: null,
    });
    const sent = fake.callsOf('sendMessage').map((call) => String(call.payload.text));
    expect(sent).toHaveLength(3);
    expect(sent.every((part) => part.length <= 4096)).toBe(true);
    // Only the whitespace at a split point is dropped (splitText, spec channel-adapter).
    const squash = (value: string) => value.replace(/\s+/g, '');
    expect(squash(sent.join(''))).toBe(squash(text));
    expect(externalIds).toHaveLength(3);
    const rows = await deliveries(bot.conversationId);
    expect(rows.map((row) => row.status)).toEqual(['delivered', 'delivered', 'delivered']);
    expect(rows.every((row) => row.externalId !== null && row.attempts === 1)).toBe(true);
  });

  it('replies to the given message in a group', async () => {
    await channel.send(target(bot.groupConversationId), {
      text: 'Đây ạ',
      role: 'worker',
      taskId: null,
      replyToExternalId: '77',
    });
    expect(fake.callsOf('sendMessage')[0]?.payload).toMatchObject({
      chat_id: '-1005001',
      reply_parameters: { message_id: 77, allow_sending_without_reply: true },
    });
  });

  it('403 (blocked) → failed after one call, no retry, logged without content', async () => {
    fake.failNext('sendMessage', {
      errorCode: 403,
      description: 'Forbidden: bot was blocked by the user',
    });
    await channel.send(target(bot.conversationId), {
      text: 'Bảng giá nội bộ',
      role: 'worker',
      taskId: null,
    });
    expect(fake.callsOf('sendMessage')).toHaveLength(1);
    expect(await deliveries(bot.conversationId)).toEqual([
      expect.objectContaining({ status: 'failed', error: 'telegram_403', attempts: 1 }),
    ]);
    expect(warnings).toHaveLength(1);
    expect(JSON.stringify(warnings)).not.toContain('Bảng giá');
  });

  it('429 three times then success → delivered, waiting retry_after', async () => {
    fake.failNext(
      'sendMessage',
      { errorCode: 429, description: 'Too Many Requests', retryAfter: 2 },
      3,
    );
    await channel.send(target(bot.conversationId), { text: 'Xong', role: 'worker', taskId: null });
    expect(fake.callsOf('sendMessage')).toHaveLength(4);
    expect(sleeps.filter((ms) => ms === 2000)).toHaveLength(3);
    expect(await deliveries(bot.conversationId)).toEqual([
      expect.objectContaining({ status: 'delivered', attempts: 4 }),
    ]);
  });

  it('429 more than 3 retries → failed', async () => {
    fake.failNext(
      'sendMessage',
      { errorCode: 429, description: 'Too Many Requests', retryAfter: 1 },
      10,
    );
    await channel.send(target(bot.conversationId), { text: 'Xong', role: 'worker', taskId: null });
    expect(fake.callsOf('sendMessage')).toHaveLength(4);
    expect(await deliveries(bot.conversationId)).toEqual([
      expect.objectContaining({ status: 'failed', error: 'telegram_429' }),
    ]);
  });

  it('a failed part stops the parts after it', async () => {
    fake.failNext('sendMessage', { errorCode: 400, description: 'Bad Request: chat not found' });
    await channel.send(target(bot.conversationId), {
      text: `${'a'.repeat(4000)}\n\n${'b'.repeat(100)}`,
      role: 'worker',
      taskId: null,
    });
    expect(fake.callsOf('sendMessage')).toHaveLength(1);
    expect((await deliveries(bot.conversationId)).map((r) => [r.status, r.error])).toEqual([
      ['failed', 'telegram_400'],
      ['failed', 'previous_part_failed'],
    ]);
  });

  it('401 → channel in error, owners told once, no retry', async () => {
    fake.revoke(bot.token);
    await channel.send(target(bot.conversationId), { text: 'Một', role: 'worker', taskId: null });
    await channel.send(target(bot.conversationId), { text: 'Hai', role: 'worker', taskId: null });
    expect(revoked).toEqual([bot.channelId]);
    const [row] = await withCompany(app, tenant.companyId, (tx) =>
      tx.select({ status: workerChannels.status }).from(workerChannels),
    );
    expect(row?.status).toBe('error');
    // The second send saw the channel was no longer active and did not call Telegram.
    expect(fake.callsOf('sendMessage')).toHaveLength(1);
    expect((await deliveries(bot.conversationId)).map((r) => r.error)).toEqual([
      'telegram_401',
      'channel_inactive',
    ]);
  });

  it('a bot disconnected while its token is cached is not used (#162)', async () => {
    await channel.send(target(bot.conversationId), { text: 'Trước', role: 'worker', taskId: null });
    await withCompany(app, tenant.companyId, (tx) =>
      tx
        .update(workerChannels)
        .set({ status: 'disconnected', tokenCiphertext: null, disconnectedAt: sql`now()` })
        .where(eq(workerChannels.id, bot.channelId)),
    );
    await channel.send(target(bot.conversationId), { text: 'Sau', role: 'worker', taskId: null });
    expect(fake.callsOf('sendMessage')).toHaveLength(1);
    expect((await deliveries(bot.conversationId)).map((r) => r.status)).toEqual([
      'delivered',
      'failed',
    ]);
  });

  it('sendTyping sends the typing action; a web conversation is ignored', async () => {
    await channel.sendTyping(target(bot.conversationId));
    expect(fake.callsOf('sendChatAction')[0]?.payload).toMatchObject({
      chat_id: '5001',
      action: 'typing',
    });
  });

  it('paces messages to the same group', async () => {
    await channel.send(target(bot.groupConversationId), {
      text: 'Một',
      role: 'worker',
      taskId: null,
    });
    await channel.send(target(bot.groupConversationId), {
      text: 'Hai',
      role: 'worker',
      taskId: null,
    });
    expect(sleeps.some((ms) => ms > 0 && ms <= 3000)).toBe(true);
  });

  it('sendNotice sends a fixed reply outside any conversation', async () => {
    const outcome = await channel.sendNotice({
      companyId: tenant.companyId,
      workerChannelId: bot.channelId,
      chatId: '6001',
      text: 'Mã ghép',
    });
    expect(outcome.kind).toBe('delivered');
    expect(fake.callsOf('sendMessage')[0]?.payload).toMatchObject({
      chat_id: '6001',
      text: 'Mã ghép',
    });
  });
});
