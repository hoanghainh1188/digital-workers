import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

/**
 * A fake Zalo Bot Platform for tests (change add-channel-zalo-dm task 1.5). The Zalo client
 * talks to it through `apiBase`; no test reaches bot-api.zaloplatforms.com (CLAUDE.md).
 *
 * Like the real one (zalo-probe.md 0.1): every answer is HTTP 200 with `ok` / `error_code`,
 * and `setWebhook` immediately posts a `webhook.test` event to the new URL with the secret
 * header. A failure can also be a dropped connection or a non-200 gateway answer.
 */

export interface FakeZaloBot {
  readonly id: string;
  readonly accountName: string;
  readonly displayName: string;
}

export interface FakeZaloCall {
  readonly token: string;
  readonly method: string;
  readonly payload: Record<string, unknown>;
}

export type FakeZaloFailure =
  /** An envelope error (HTTP 200, `ok: false`), e.g. 401, 410, 429, 502. */
  | { readonly errorCode: number; readonly description?: string }
  /** The connection is closed without an answer. */
  | { readonly disconnect: true }
  /** A gateway answer with another HTTP status and no envelope. */
  | { readonly httpStatus: number };

export interface FakeZaloWebhook {
  readonly url: string;
  readonly secretToken: string;
}

export interface FakeZalo {
  readonly apiBase: string;
  readonly calls: readonly FakeZaloCall[];
  readonly callsOf: (method: string) => readonly FakeZaloCall[];
  readonly addBot: (token: string, bot: FakeZaloBot) => void;
  /** The token stops working: every call → error_code 401. */
  readonly revoke: (token: string) => void;
  readonly failNext: (method: string, failure: FakeZaloFailure, times?: number) => void;
  readonly webhookOf: (token: string) => FakeZaloWebhook | null;
  /** Posts `body` to the bot's webhook as Zalo would; resolves with the HTTP status. */
  readonly deliver: (token: string, body: unknown) => Promise<number>;
  readonly setDelay: (ms: number) => void;
  readonly reset: () => void;
  readonly close: () => Promise<void>;
}

export async function startFakeZalo(): Promise<FakeZalo> {
  const bots = new Map<string, FakeZaloBot>();
  const calls: FakeZaloCall[] = [];
  const failures = new Map<string, FakeZaloFailure[]>();
  const webhooks = new Map<string, FakeZaloWebhook>();
  let delayMs = 0;
  let nextMessageId = 1000;

  const postToWebhook = async (hook: FakeZaloWebhook, body: unknown): Promise<number> => {
    const response = await fetch(hook.url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-bot-api-secret-token': hook.secretToken,
        'user-agent': 'Java/21.0.4',
      },
      body: JSON.stringify(body),
    });
    await response.arrayBuffer();
    return response.status;
  };

  /**
   * Like Zalo: stores the URL, calls it once with `webhook.test`, and reports whether that
   * call got HTTP 200 (`verification.ok`). An unreachable URL is still stored.
   */
  const setWebhook = async (token: string, payload: Record<string, unknown>) => {
    const hook = {
      url: String(payload.url ?? ''),
      secretToken: String(payload.secret_token ?? ''),
    };
    webhooks.set(token, hook);
    const status = await postToWebhook(hook, {
      event_name: 'webhook.test',
      message: {
        date: Math.floor(Date.now() / 1000),
        message_id: 'webhook-test',
        text: 'Zalo Bot Platform webhook test - please respond with HTTP 200',
      },
    }).catch(() => 0);
    return ok({
      url: hook.url,
      updated_at: 0,
      verification: { ok: status === 200, url: hook.url },
    });
  };

  const result = (
    bot: FakeZaloBot,
    token: string,
    method: string,
    payload: Record<string, unknown>,
  ) => {
    switch (method) {
      case 'getMe':
        return ok({
          id: bot.id,
          account_name: bot.accountName,
          account_type: 'BASIC',
          can_join_groups: true,
          display_name: bot.displayName,
        });
      case 'setWebhook':
        return setWebhook(token, payload);
      case 'deleteWebhook':
        webhooks.delete(token);
        return ok({ url: '', updated_at: Date.now() });
      case 'getWebhookInfo': {
        const hook = webhooks.get(token);
        return hook
          ? ok({ url: hook.url, updated_at: Date.now() })
          : envelopeError(404, 'Not Found');
      }
      case 'sendMessage': {
        const text = typeof payload.text === 'string' ? payload.text : '';
        if (text === '') return envelopeError(400, 'Bad Request');
        if (text.length > 2000)
          return envelopeError(400, 'The text must not exceed 2000 characters');
        nextMessageId += 1;
        return ok({ message_id: `m${nextMessageId}`, date: Date.now(), message_type: 'CHAT_TEXT' });
      }
      case 'sendChatAction':
        return ok(true);
      default:
        return envelopeError(404, 'Not Found');
    }
  };

  const server: Server = createServer((request, response) => {
    void (async () => {
      const match = /^\/bot([^/]+)\/([A-Za-z]+)$/.exec(request.url ?? '');
      const payload = await readJson(request);
      if (!match) {
        response.writeHead(404).end();
        return;
      }
      const [, token = '', method = ''] = match;
      calls.push({ token, method, payload });
      if (delayMs > 0) await new Promise((resolve) => setTimeout(resolve, delayMs));
      const failure = failures.get(method)?.shift();
      if (failure && 'disconnect' in failure) {
        response.socket?.destroy();
        return;
      }
      if (failure && 'httpStatus' in failure) {
        response.writeHead(failure.httpStatus, { 'content-type': 'text/html' });
        response.end('<html>gateway error</html>');
        return;
      }
      const bot = bots.get(token);
      const body = !bot
        ? envelopeError(401, 'Unauthorized')
        : failure
          ? envelopeError(failure.errorCode, failure.description ?? 'error')
          : await result(bot, token, method, payload);
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify(body));
    })();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;

  return {
    apiBase: `http://127.0.0.1:${port}`,
    calls,
    callsOf: (method) => calls.filter((call) => call.method === method),
    addBot: (token, bot) => {
      bots.set(token, bot);
    },
    revoke: (token) => {
      bots.delete(token);
    },
    failNext: (method, failure, times = 1) => {
      const queued = failures.get(method) ?? [];
      for (let i = 0; i < times; i += 1) queued.push(failure);
      failures.set(method, queued);
    },
    webhookOf: (token) => webhooks.get(token) ?? null,
    deliver: (token, body) => {
      const hook = webhooks.get(token);
      if (!hook) return Promise.reject(new Error('no webhook set for this bot'));
      return postToWebhook(hook, body);
    },
    setDelay: (ms) => {
      delayMs = ms;
    },
    reset: () => {
      calls.length = 0;
      failures.clear();
      webhooks.clear();
      delayMs = 0;
    },
    close: () =>
      new Promise((resolve, reject) => {
        server.closeAllConnections();
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}

function ok(result: unknown) {
  return { ok: true, result, error_code: 0 };
}

function envelopeError(code: number, description: string) {
  return { ok: false, description, error_code: code };
}

async function readJson(request: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  const raw = Buffer.concat(chunks).toString('utf8');
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}
