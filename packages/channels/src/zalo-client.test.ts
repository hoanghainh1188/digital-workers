import { describe, expect, it } from 'vitest';
import { classifyZaloError, createZaloClient } from './zalo-client.ts';

const TOKEN = '1234567890:secret-token-value';

function reply(status: number, body: unknown): typeof fetch {
  return (async () =>
    new Response(typeof body === 'string' ? body : JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    })) as typeof fetch;
}

function capture() {
  const lines: string[] = [];
  return {
    lines,
    logger: {
      warn: (fields: Record<string, unknown>, message: string) =>
        lines.push(`${message} ${JSON.stringify(fields)}`),
    },
  };
}

describe('zalo client (design D1)', () => {
  it('reads getMe from the envelope', async () => {
    const client = createZaloClient({
      fetch: reply(200, {
        ok: true,
        result: {
          id: '42',
          account_name: 'bot.ABC',
          account_type: 'BASIC',
          display_name: 'Bot thu',
        },
        error_code: 0,
      }),
    });
    expect(await client.getMe(TOKEN)).toEqual({
      ok: true,
      result: { id: '42', accountName: 'bot.ABC', displayName: 'Bot thu' },
    });
  });

  it('posts JSON to /bot<token>/<method> on the configured base', async () => {
    const seen: { url: string; body: unknown }[] = [];
    const client = createZaloClient({
      apiBase: 'http://127.0.0.1:9/',
      fetch: (async (url: string, init: RequestInit) => {
        seen.push({ url, body: JSON.parse(String(init.body)) });
        return new Response(
          JSON.stringify({ ok: true, result: { message_id: 'm1' }, error_code: 0 }),
        );
      }) as unknown as typeof fetch,
    });
    expect(await client.sendMessage(TOKEN, { chatId: 'u1', text: 'Xin chào' })).toEqual({
      ok: true,
      result: { messageId: 'm1' },
    });
    expect(seen).toEqual([
      {
        url: `http://127.0.0.1:9/bot${TOKEN}/sendMessage`,
        body: { chat_id: 'u1', text: 'Xin chào' },
      },
    ]);
  });

  it.each([
    [401, 'invalid_token'],
    [429, 'quota'],
    [410, 'forbidden_chat'],
    [422, 'forbidden_chat'],
    [400, 'rejected'],
    [404, 'rejected'],
    [403, 'server'],
    [500, 'server'],
    [502, 'server'],
  ] as const)('error_code %i in an HTTP 200 envelope → %s', async (code, kind) => {
    const client = createZaloClient({
      fetch: reply(200, { ok: false, description: 'x', error_code: code }),
    });
    expect(await client.sendMessage(TOKEN, { chatId: 'u1', text: 'a' })).toEqual({
      ok: false,
      kind,
      code,
    });
    expect(classifyZaloError(code)).toBe(kind);
  });

  it('another HTTP status or a broken body is server', async () => {
    expect(await createZaloClient({ fetch: reply(502, '<html>') }).deleteWebhook(TOKEN)).toEqual({
      ok: false,
      kind: 'server',
      code: 502,
    });
    expect(await createZaloClient({ fetch: reply(200, 'not json') }).deleteWebhook(TOKEN)).toEqual({
      ok: false,
      kind: 'server',
      code: null,
    });
    expect(
      await createZaloClient({ fetch: reply(200, { ok: true, result: {} }) }).getMe(TOKEN),
    ).toEqual({ ok: false, kind: 'server', code: null });
  });

  it('a fetch error carrying the token becomes network, and nothing shows the token', async () => {
    const { lines, logger } = capture();
    const client = createZaloClient({
      logger,
      fetch: (async (url: string) => {
        throw new TypeError(`fetch failed ${url}`, {
          cause: Object.assign(new Error(`connect ECONNREFUSED ${url}`), { code: 'ECONNREFUSED' }),
        });
      }) as unknown as typeof fetch,
    });
    const outcome = await client.sendMessage(TOKEN, { chatId: 'u1', text: 'a' });
    expect(outcome).toEqual({ ok: false, kind: 'network', code: null });
    expect(JSON.stringify(outcome)).not.toContain(TOKEN);
    expect(lines).toHaveLength(1);
    expect(lines.join('\n')).not.toContain('secret-token');
  });

  it('a socket closed after sending may have arrived: timeout, not network', async () => {
    const client = createZaloClient({
      fetch: (async () => {
        throw new TypeError('fetch failed', {
          cause: Object.assign(new Error('other side closed'), { code: 'UND_ERR_SOCKET' }),
        });
      }) as unknown as typeof fetch,
    });
    expect(await client.sendMessage(TOKEN, { chatId: 'u1', text: 'a' })).toEqual({
      ok: false,
      kind: 'timeout',
      code: null,
    });
  });

  it('an abort becomes timeout', async () => {
    const client = createZaloClient({
      timeoutMs: 5,
      fetch: ((_url: string, init: RequestInit) =>
        new Promise((_resolve, reject) => {
          init.signal?.addEventListener('abort', () => reject(init.signal?.reason));
        })) as unknown as typeof fetch,
    });
    expect(await client.sendChatAction(TOKEN, { chatId: 'u1', action: 'typing' })).toEqual({
      ok: false,
      kind: 'timeout',
      code: null,
    });
  });
});
