import { z } from 'zod';

/**
 * A thin Zalo Bot Platform client on `fetch` (change add-channel-zalo-dm design D1, 0.2 #014).
 *
 * Zalo answers HTTP 200 even when a call fails; the outcome is in the envelope's `ok` and
 * `error_code` (zalo-probe.md 0.1), so errors are classified by `error_code`, never by the
 * HTTP status. Any other status or an unreadable body is `server`.
 *
 * The bot token is part of the request URL. Nothing here logs, returns or rethrows the URL or
 * an error object that could carry it: a failed `fetch` becomes `network` / `timeout` with no
 * cause attached.
 */

export const ZALO_API_BASE = 'https://bot-api.zaloplatforms.com';
export const ZALO_DEFAULT_TIMEOUT_MS = 10_000;

export type ZaloErrorKind =
  | 'invalid_token'
  | 'quota'
  | 'forbidden_chat'
  | 'rejected'
  | 'server'
  | 'timeout'
  | 'network';

export type ZaloResult<T> =
  | { readonly ok: true; readonly result: T }
  | { readonly ok: false; readonly kind: ZaloErrorKind; readonly code: number | null };

export interface ZaloClientLogger {
  readonly warn: (fields: Record<string, unknown>, message: string) => void;
}

export interface ZaloClientOptions {
  /** `ZALO_API_BASE` from configuration; tests point it at the fake Zalo. */
  readonly apiBase?: string;
  readonly timeoutMs?: number;
  readonly logger?: ZaloClientLogger;
  /** Injected in unit tests. */
  readonly fetch?: typeof fetch;
}

export interface ZaloBotInfo {
  readonly id: string;
  /** Like `bot.XXXXXXXX`; kept as the username (zalo-probe G). */
  readonly accountName: string;
  /** The name people see in Zalo. */
  readonly displayName: string;
}

export interface ZaloSentMessage {
  readonly messageId: string;
}

export interface ZaloClient {
  readonly getMe: (token: string) => Promise<ZaloResult<ZaloBotInfo>>;
  readonly setWebhook: (
    token: string,
    input: { readonly url: string; readonly secretToken: string },
  ) => Promise<ZaloResult<{ readonly verified: boolean }>>;
  readonly deleteWebhook: (token: string) => Promise<ZaloResult<true>>;
  /** The webhook URL Zalo has; '' when none is set (Zalo answers 404 before the first set). */
  readonly getWebhookInfo: (token: string) => Promise<ZaloResult<{ readonly url: string }>>;
  readonly sendMessage: (
    token: string,
    input: { readonly chatId: string; readonly text: string },
  ) => Promise<ZaloResult<ZaloSentMessage>>;
  readonly sendChatAction: (
    token: string,
    input: { readonly chatId: string; readonly action: 'typing' },
  ) => Promise<ZaloResult<true>>;
}

const envelope = z.object({
  ok: z.boolean(),
  result: z.unknown().optional(),
  error_code: z.number().int().optional(),
});

const botInfo = z.object({
  id: z.union([z.string(), z.number()]).transform(String),
  account_name: z.string().default(''),
  display_name: z.string().default(''),
});

const sentMessage = z.object({
  message_id: z.union([z.string(), z.number()]).transform(String),
});

const NOT_SENT = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'EHOSTUNREACH', 'ENETUNREACH']);

/** True when a `fetch` error shows the connection was never made (as on Telegram). */
function neverSent(error: unknown): boolean {
  for (let current = error, depth = 0; current && depth < 4; depth += 1) {
    const code = (current as { code?: unknown }).code;
    if (typeof code === 'string' && NOT_SENT.has(code)) return true;
    current = (current as { cause?: unknown }).cause;
  }
  return false;
}

/** Zalo `error_code` → what the caller does about it (D1). */
export function classifyZaloError(code: number): ZaloErrorKind {
  if (code === 401) return 'invalid_token';
  if (code === 429) return 'quota';
  if (code === 410 || code === 422) return 'forbidden_chat';
  if (code === 403 || code >= 500) return 'server';
  if (code >= 400) return 'rejected';
  return 'server';
}

export function createZaloClient(options: ZaloClientOptions = {}): ZaloClient {
  const apiBase = (options.apiBase ?? ZALO_API_BASE).replace(/\/+$/, '');
  const timeoutMs = options.timeoutMs ?? ZALO_DEFAULT_TIMEOUT_MS;
  const doFetch = options.fetch ?? fetch;

  const fail = (method: string, kind: ZaloErrorKind, code: number | null) => {
    options.logger?.warn({ method, kind, code }, 'zalo call failed');
    return { ok: false, kind, code } as const;
  };

  async function call(
    token: string,
    method: string,
    body: Record<string, unknown>,
  ): Promise<ZaloResult<unknown>> {
    let response: Response;
    try {
      response = await doFetch(`${apiBase}/bot${token}/${method}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      // The error may carry the URL (and so the token): only its kind leaves this block.
      // `network` only when the request provably never reached Zalo (spec "Theo dõi gửi tin"):
      // anything else may have been delivered, so it counts as `timeout` and is not resent.
      return fail(method, neverSent(error) ? 'network' : 'timeout', null);
    }
    let json: unknown;
    try {
      json = await response.json();
    } catch {
      return fail(method, 'server', response.status === 200 ? null : response.status);
    }
    if (response.status !== 200) return fail(method, 'server', response.status);
    const parsed = envelope.safeParse(json);
    if (!parsed.success) return fail(method, 'server', null);
    if (!parsed.data.ok) {
      const code = parsed.data.error_code ?? null;
      return fail(method, code === null ? 'server' : classifyZaloError(code), code);
    }
    return { ok: true, result: parsed.data.result };
  }

  async function callAs<T>(
    token: string,
    method: string,
    body: Record<string, unknown>,
    read: (result: unknown) => T | null,
  ): Promise<ZaloResult<T>> {
    const outcome = await call(token, method, body);
    if (!outcome.ok) return outcome;
    const value = read(outcome.result);
    return value === null ? fail(method, 'server', null) : { ok: true, result: value };
  }

  return {
    getMe: (token) =>
      callAs(token, 'getMe', {}, (result) => {
        const parsed = botInfo.safeParse(result);
        if (!parsed.success) return null;
        return {
          id: parsed.data.id,
          accountName: parsed.data.account_name,
          displayName: parsed.data.display_name,
        };
      }),
    setWebhook: (token, input) =>
      callAs(token, 'setWebhook', { url: input.url, secret_token: input.secretToken }, (result) => {
        // Zalo stores the URL even when its own call to it fails (zalo-probe 0.1).
        const verification = (result as { verification?: { ok?: unknown } } | null)?.verification;
        return { verified: verification?.ok === true };
      }),
    deleteWebhook: (token) => callAs(token, 'deleteWebhook', {}, () => true),
    getWebhookInfo: async (token) => {
      const outcome = await callAs(token, 'getWebhookInfo', {}, (result) => {
        const url = (result as { url?: unknown } | null)?.url;
        return { url: typeof url === 'string' ? url : '' };
      });
      return !outcome.ok && outcome.code === 404 ? { ok: true, result: { url: '' } } : outcome;
    },
    sendMessage: (token, input) =>
      callAs(token, 'sendMessage', { chat_id: input.chatId, text: input.text }, (result) => {
        const parsed = sentMessage.safeParse(result);
        return parsed.success ? { messageId: parsed.data.message_id } : null;
      }),
    sendChatAction: (token, input) =>
      callAs(token, 'sendChatAction', { chat_id: input.chatId, action: input.action }, () => true),
  };
}
