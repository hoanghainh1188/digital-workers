import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

/**
 * A fake Telegram Bot API for tests (change add-channel-telegram design D13). grammY talks to
 * it through `apiRoot`; no test ever reaches api.telegram.org (CLAUDE.md). It records every
 * call and can be told to fail a method with a Telegram error (401 / 403 / 429 …).
 */

export interface FakeBot {
  readonly id: number;
  readonly username: string;
  readonly firstName: string;
  readonly canReadAllGroupMessages: boolean;
}

export interface FakeCall {
  readonly token: string;
  readonly method: string;
  readonly payload: Record<string, unknown>;
}

export interface FakeFailure {
  readonly errorCode: number;
  readonly description: string;
  readonly retryAfter?: number;
}

export interface FakeTelegram {
  readonly apiRoot: string;
  readonly calls: readonly FakeCall[];
  /** Calls of one method, oldest first. */
  readonly callsOf: (method: string) => readonly FakeCall[];
  /** Makes `token` a valid bot. */
  readonly addBot: (token: string, bot: FakeBot) => void;
  /** The token stops working (as when revoked in BotFather): every call → 401. */
  readonly revoke: (token: string) => void;
  /** The next `times` calls of `method` fail with `failure`. */
  readonly failNext: (method: string, failure: FakeFailure, times?: number) => void;
  /** The `nth` call (1-based, from now) of `method` fails; the ones before succeed. */
  readonly failNth: (method: string, nth: number, failure: FakeFailure) => void;
  /** Delays every answer, e.g. to make getMe time out. */
  readonly setDelay: (ms: number) => void;
  readonly reset: () => void;
  readonly close: () => Promise<void>;
}

export async function startFakeTelegram(): Promise<FakeTelegram> {
  const bots = new Map<string, FakeBot>();
  const calls: FakeCall[] = [];
  const failures = new Map<string, Array<FakeFailure | null>>();
  const webhooks = new Map<string, string>();
  let delayMs = 0;
  let nextMessageId = 1000;

  const answer = (token: string, method: string, payload: Record<string, unknown>) => {
    const bot = bots.get(token);
    if (!bot) return { status: 401, body: error(401, 'Unauthorized') };
    const queued = failures.get(method);
    // `null` = a call that succeeds before a planned failure (failNth).
    const failure = queued?.shift() ?? undefined;
    if (failure) {
      return {
        status: failure.errorCode,
        body: error(
          failure.errorCode,
          failure.description,
          failure.retryAfter === undefined ? undefined : { retry_after: failure.retryAfter },
        ),
      };
    }
    return { status: 200, body: { ok: true, result: result(bot, token, method, payload) } };
  };

  const result = (
    bot: FakeBot,
    token: string,
    method: string,
    payload: Record<string, unknown>,
  ): unknown => {
    switch (method) {
      case 'getMe':
        return {
          id: bot.id,
          is_bot: true,
          first_name: bot.firstName,
          username: bot.username,
          can_join_groups: true,
          can_read_all_group_messages: bot.canReadAllGroupMessages,
          supports_inline_queries: false,
        };
      case 'setWebhook':
        webhooks.set(token, String(payload.url ?? ''));
        return true;
      case 'deleteWebhook':
        webhooks.delete(token);
        return true;
      case 'getWebhookInfo':
        return {
          url: webhooks.get(token) ?? '',
          has_custom_certificate: false,
          pending_update_count: 0,
        };
      case 'sendMessage':
        nextMessageId += 1;
        return {
          message_id: nextMessageId,
          date: Math.floor(Date.now() / 1000),
          chat: { id: payload.chat_id, type: 'private' },
          text: payload.text,
        };
      default:
        return true;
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
      const { status, body } = answer(token, method, payload);
      response.writeHead(status, { 'content-type': 'application/json' });
      response.end(JSON.stringify(body));
    })();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;

  return {
    apiRoot: `http://127.0.0.1:${port}`,
    calls,
    callsOf: (method) => calls.filter((call) => call.method === method),
    addBot: (token, bot) => {
      bots.set(token, bot);
    },
    revoke: (token) => {
      bots.delete(token);
    },
    failNth: (method, nth, failure) => {
      const queued = failures.get(method) ?? [];
      for (let i = 1; i < nth; i += 1) queued.push(null);
      queued.push(failure);
      failures.set(method, queued);
    },
    failNext: (method, failure, times = 1) => {
      const queued = failures.get(method) ?? [];
      for (let i = 0; i < times; i += 1) queued.push(failure);
      failures.set(method, queued);
    },
    setDelay: (ms) => {
      delayMs = ms;
    },
    reset: () => {
      calls.length = 0;
      failures.clear();
      delayMs = 0;
    },
    close: () =>
      new Promise((resolve, reject) => {
        server.closeAllConnections();
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}

function error(code: number, description: string, parameters?: Record<string, unknown>) {
  return { ok: false, error_code: code, description, ...(parameters ? { parameters } : {}) };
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
