import { Api, GrammyError } from 'grammy';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { type FakeTelegram, startFakeTelegram } from './testing-telegram.ts';

const TOKEN = '123456:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';

describe('fake Telegram Bot API (design D13)', () => {
  let fake: FakeTelegram;
  let api: Api;

  beforeAll(async () => {
    fake = await startFakeTelegram();
    api = new Api(TOKEN, { apiRoot: fake.apiRoot });
  });
  afterAll(() => fake.close());
  beforeEach(() => {
    fake.reset();
    fake.addBot(TOKEN, {
      id: 123456,
      username: 'MinhBot',
      firstName: 'Minh',
      canReadAllGroupMessages: true,
    });
  });

  it('answers getMe for a known bot and records the call', async () => {
    const me = await api.getMe();
    expect(me).toMatchObject({
      id: 123456,
      username: 'MinhBot',
      can_read_all_group_messages: true,
    });
    expect(fake.callsOf('getMe')).toHaveLength(1);
  });

  it('records sendMessage payloads and gives message ids', async () => {
    const sent = await api.sendMessage(42, 'Chào anh');
    expect(sent.message_id).toBeGreaterThan(1000);
    expect(fake.callsOf('sendMessage')[0]?.payload).toMatchObject({
      chat_id: 42,
      text: 'Chào anh',
    });
  });

  it('keeps the webhook set until deleted', async () => {
    await api.setWebhook('https://x.vn/webhooks/telegram/1', { secret_token: 's' });
    expect((await api.getWebhookInfo()).url).toBe('https://x.vn/webhooks/telegram/1');
    await api.deleteWebhook();
    expect((await api.getWebhookInfo()).url).toBe('');
  });

  it('fails a method on request with a Telegram error', async () => {
    fake.failNext('sendMessage', {
      errorCode: 429,
      description: 'Too Many Requests',
      retryAfter: 3,
    });
    const error = await api.sendMessage(1, 'x').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(GrammyError);
    expect((error as GrammyError).error_code).toBe(429);
    expect((error as GrammyError).parameters.retry_after).toBe(3);
    await expect(api.sendMessage(1, 'x')).resolves.toBeTruthy();
  });

  it('a revoked or unknown token gets 401', async () => {
    fake.revoke(TOKEN);
    const error = await api.getMe().catch((e: unknown) => e);
    expect((error as GrammyError).error_code).toBe(401);
  });
});
