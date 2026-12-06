import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { type FakeZalo, startFakeZalo } from './testing-zalo.ts';
import { createZaloClient, type ZaloClient } from './zalo-client.ts';

const TOKEN = '1111:fake-zalo-token';

describe('fake Zalo Bot Platform (task 1.5)', () => {
  let fake: FakeZalo;
  let client: ZaloClient;
  let receiver: Server;
  let receiverUrl: string;
  const received: { secret: string | undefined; body: unknown }[] = [];

  beforeAll(async () => {
    fake = await startFakeZalo();
    client = createZaloClient({ apiBase: fake.apiBase, timeoutMs: 2000 });
    receiver = createServer((request, response) => {
      const chunks: Buffer[] = [];
      request.on('data', (chunk: Buffer) => chunks.push(chunk));
      request.on('end', () => {
        received.push({
          secret: request.headers['x-bot-api-secret-token'] as string | undefined,
          body: JSON.parse(Buffer.concat(chunks).toString('utf8')),
        });
        response.writeHead(200).end();
      });
    });
    await new Promise<void>((resolve) => receiver.listen(0, '127.0.0.1', resolve));
    receiverUrl = `http://127.0.0.1:${(receiver.address() as AddressInfo).port}/webhooks/zalo/c1`;
  });
  afterAll(async () => {
    await fake.close();
    await new Promise((resolve) => receiver.close(resolve));
  });
  beforeEach(() => {
    fake.reset();
    received.length = 0;
    fake.addBot(TOKEN, { id: 'zbot-1', accountName: 'bot.ABCDEFGH', displayName: 'Bot Minh' });
  });

  it('answers getMe and records the call', async () => {
    expect(await client.getMe(TOKEN)).toEqual({
      ok: true,
      result: { id: 'zbot-1', accountName: 'bot.ABCDEFGH', displayName: 'Bot Minh' },
    });
    expect(fake.callsOf('getMe')).toHaveLength(1);
  });

  it('setWebhook posts webhook.test with the secret header, like Zalo', async () => {
    expect(
      await client.setWebhook(TOKEN, { url: receiverUrl, secretToken: 'abcDEF123456' }),
    ).toEqual({
      ok: true,
      result: { verified: true },
    });
    expect(received).toHaveLength(1);
    expect(received[0]).toMatchObject({
      secret: 'abcDEF123456',
      body: { event_name: 'webhook.test', message: { message_id: 'webhook-test' } },
    });
    expect(fake.webhookOf(TOKEN)).toEqual({ url: receiverUrl, secretToken: 'abcDEF123456' });
    expect(await client.getWebhookInfo(TOKEN)).toEqual({ ok: true, result: { url: receiverUrl } });
    expect(await fake.deliver(TOKEN, { event_name: 'x' })).toBe(200);
    await client.deleteWebhook(TOKEN);
    expect(fake.webhookOf(TOKEN)).toBeNull();
    // Zalo answers 404 when no webhook is set: the client reads it as no URL.
    expect(await client.getWebhookInfo(TOKEN)).toEqual({ ok: true, result: { url: '' } });
  });

  it('an unreachable webhook is stored but not verified, as on Zalo', async () => {
    expect(
      await client.setWebhook(TOKEN, { url: 'http://127.0.0.1:9/x', secretToken: 'abcDEF123456' }),
    ).toEqual({ ok: true, result: { verified: false } });
    expect(fake.webhookOf(TOKEN)?.url).toBe('http://127.0.0.1:9/x');
  });

  it('sends messages and refuses empty or over-long text', async () => {
    expect(await client.sendMessage(TOKEN, { chatId: 'u1', text: 'Chào' })).toMatchObject({
      ok: true,
    });
    expect(await client.sendMessage(TOKEN, { chatId: 'u1', text: 'x'.repeat(2001) })).toEqual({
      ok: false,
      kind: 'rejected',
      code: 400,
    });
    expect(fake.callsOf('sendMessage')[0]?.payload).toEqual({ chat_id: 'u1', text: 'Chào' });
  });

  it.each([
    [401, 'invalid_token'],
    [410, 'forbidden_chat'],
    [429, 'quota'],
    [502, 'server'],
  ] as const)('fails a method with error_code %i inside HTTP 200 → %s', async (code, kind) => {
    fake.failNext('sendMessage', { errorCode: code });
    expect(await client.sendMessage(TOKEN, { chatId: 'u1', text: 'a' })).toEqual({
      ok: false,
      kind,
      code,
    });
    expect(await client.sendMessage(TOKEN, { chatId: 'u1', text: 'a' })).toMatchObject({
      ok: true,
    });
  });

  it('a revoked token answers 401; a dropped connection and a gateway page fail too', async () => {
    fake.failNext('sendChatAction', { disconnect: true });
    expect(await client.sendChatAction(TOKEN, { chatId: 'u1', action: 'typing' })).toEqual({
      ok: false,
      kind: 'timeout',
      code: null,
    });
    fake.failNext('sendChatAction', { httpStatus: 502 });
    expect(await client.sendChatAction(TOKEN, { chatId: 'u1', action: 'typing' })).toEqual({
      ok: false,
      kind: 'server',
      code: 502,
    });
    fake.revoke(TOKEN);
    expect(await client.getMe(TOKEN)).toEqual({ ok: false, kind: 'invalid_token', code: 401 });
  });
});
