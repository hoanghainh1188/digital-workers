import type { Database } from '@dw/db';
import type { GatewayLogger } from './gateway.ts';
import { ANTHROPIC_API, type Fetch } from './sandbox/anthropic-api.ts';
import { createSandbox, type Sandbox } from './sandbox.ts';

/**
 * Fake Anthropic sandbox for tests (change add-skill-scripts D13): answers the Skills, Files
 * and Messages endpoints in memory, so the real `createSandbox` runs end to end without
 * network. Never used outside tests.
 */

export type FakeOutputFile = {
  readonly filename: string;
  readonly mediaType?: string;
  /** Content, or just a size (zero bytes of that length). */
  readonly content?: Buffer;
  readonly size?: number;
};

export type FakeScriptOutcome = {
  readonly files?: readonly FakeOutputFile[];
  readonly log?: string;
  /** Each Messages turn answers after this long (abortable). */
  readonly delayMs?: number;
  /** This turn (1-based) never answers until aborted. */
  readonly hangOnTurn?: number;
  /** The first N turns end with `pause_turn`. */
  readonly pauseTurns?: number;
  /** A code execution error code in the result (e.g. execution_time_exceeded). */
  readonly toolError?: string;
  /** HTTP status of the Messages call, instead of answering. */
  readonly messageStatus?: number;
  readonly inputTokens?: number;
  readonly outputTokens?: number;
};

export type FakeScriptInput = {
  /** The user text of the first turn (script, inputs, wrapped request). */
  readonly text: string;
  readonly uploads: readonly string[];
};

export type FakeCallRecord = {
  readonly method: string;
  readonly path: string;
  readonly headers: Readonly<Record<string, string>>;
  /** Multipart entries (name → filename) or JSON body. */
  readonly form?: ReadonlyArray<{ name: string; filename: string | null; content: Buffer }>;
  readonly json?: unknown;
};

export type FakeAnthropic = {
  readonly fetch: Fetch;
  readonly calls: FakeCallRecord[];
  /** Ids deleted at the "provider". */
  readonly deleted: Set<string>;
  /** Ids that exist now (uploaded and not deleted). */
  readonly live: Set<string>;
  /** Paths that fail on DELETE with HTTP 500 (`skill`, `file`). */
  failDelete: Set<'skill' | 'file'>;
  script: (input: FakeScriptInput) => FakeScriptOutcome;
};

function abortError(): Error {
  const error = new Error('The operation was aborted');
  error.name = 'AbortError';
  return error;
}

function wait(ms: number, signal: AbortSignal | null | undefined): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(abortError());
    const timer = ms === Number.POSITIVE_INFINITY ? null : setTimeout(resolve, ms);
    signal?.addEventListener(
      'abort',
      () => {
        if (timer) clearTimeout(timer);
        reject(abortError());
      },
      { once: true },
    );
  });
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

export function createFakeAnthropic(
  script: (input: FakeScriptInput) => FakeScriptOutcome = () => ({}),
): FakeAnthropic {
  let counter = 0;
  const nextId = (prefix: string) => {
    counter += 1;
    return `${prefix}_${counter}`;
  };
  const outputs = new Map<string, { filename: string; mediaType: string; content: Buffer }>();
  let turn = 0;
  let firstInput: FakeScriptInput | null = null;

  const fake: FakeAnthropic = {
    calls: [],
    deleted: new Set(),
    live: new Set(),
    failDelete: new Set(),
    script,
    async fetch(input, init) {
      const url = new URL(input);
      const method = init.method ?? 'GET';
      const headers = Object.fromEntries(new Headers(init.headers).entries());
      let form: FakeCallRecord['form'];
      let body: unknown;
      if (init.body instanceof FormData) {
        form = await Promise.all(
          [...init.body.entries()].map(async ([name, value]) => ({
            name,
            filename: typeof value === 'string' ? null : (value as File).name,
            content:
              typeof value === 'string'
                ? Buffer.from(value)
                : Buffer.from(await (value as Blob).arrayBuffer()),
          })),
        );
      } else if (typeof init.body === 'string') {
        body = JSON.parse(init.body);
      }
      fake.calls.push({ method, path: url.pathname, headers, form, json: body });
      if (`${url.origin}` !== ANTHROPIC_API) return json({ error: 'unknown host' }, 404);

      const path = url.pathname;
      if (method === 'POST' && path === '/v1/skills') {
        const id = nextId('skill');
        fake.live.add(id);
        return json({ id, latest_version: '1' });
      }
      if (method === 'POST' && path === '/v1/files') {
        const id = nextId('file_in');
        fake.live.add(id);
        return json({ id });
      }
      if (method === 'POST' && path === '/v1/messages') {
        turn += 1;
        const request = body as { messages: { content: unknown }[] };
        if (!firstInput) {
          const blocks = (request.messages[0]?.content ?? []) as {
            type: string;
            text?: string;
            file_id?: string;
          }[];
          firstInput = {
            text: blocks.find((b) => b.type === 'text')?.text ?? '',
            uploads: blocks
              .filter((b) => b.type === 'container_upload')
              .map((b) => b.file_id ?? ''),
          };
        }
        const outcome = fake.script(firstInput);
        if (outcome.hangOnTurn === turn) await wait(Number.POSITIVE_INFINITY, init.signal);
        if (outcome.delayMs) await wait(outcome.delayMs, init.signal);
        if (outcome.messageStatus) return json({ error: 'fake' }, outcome.messageStatus);
        const usage = {
          input_tokens: outcome.inputTokens ?? 1000,
          output_tokens: outcome.outputTokens ?? 200,
        };
        if (turn <= (outcome.pauseTurns ?? 0)) {
          return json({
            content: [],
            stop_reason: 'pause_turn',
            usage,
            container: { id: 'cont_1' },
          });
        }
        const fileIds = (outcome.files ?? []).map((file) => {
          const id = nextId('file_out');
          fake.live.add(id);
          outputs.set(id, {
            filename: file.filename,
            mediaType: file.mediaType ?? 'application/octet-stream',
            content: file.content ?? Buffer.alloc(file.size ?? 0),
          });
          return { file_id: id };
        });
        const result = outcome.toolError
          ? { type: 'bash_code_execution_tool_result_error', error_code: outcome.toolError }
          : {
              type: 'bash_code_execution_result',
              stdout: outcome.log ?? '',
              stderr: '',
              return_code: 0,
              content: fileIds,
            };
        return json({
          content: [
            { type: 'server_tool_use', id: 'tu_1', name: 'bash_code_execution', input: {} },
            { type: 'bash_code_execution_tool_result', tool_use_id: 'tu_1', content: result },
            { type: 'text', text: 'Xong.' },
          ],
          stop_reason: 'end_turn',
          usage,
          container: { id: 'cont_1' },
        });
      }
      const fileMatch = /^\/v1\/files\/([^/]+)(\/content)?$/.exec(path);
      if (fileMatch && method === 'GET') {
        const file = outputs.get(decodeURIComponent(fileMatch[1] ?? ''));
        if (!file) return json({ error: 'not found' }, 404);
        if (fileMatch[2]) return new Response(new Uint8Array(file.content));
        return json({
          id: fileMatch[1],
          filename: file.filename,
          mime_type: file.mediaType,
          size_bytes: file.content.length,
          downloadable: true,
        });
      }
      const deleteMatch = /^\/v1\/(skills|files)\/([^/]+)$/.exec(path);
      if (deleteMatch && method === 'DELETE') {
        const kind = deleteMatch[1] === 'skills' ? 'skill' : 'file';
        if (fake.failDelete.has(kind)) return json({ error: 'fake' }, 500);
        const id = decodeURIComponent(deleteMatch[2] ?? '');
        fake.live.delete(id);
        fake.deleted.add(id);
        return json({ id, type: 'deleted' });
      }
      return json({ error: 'unexpected call' }, 400);
    },
  };
  return fake;
}

const quietLogger: GatewayLogger = { info: () => {}, warn: () => {}, error: () => {} };

/**
 * A real sandbox wired to a fresh fake Anthropic (D13): `fakeSandbox({ database, script })`.
 * A new fake is made per run, so turn counters never leak between runs.
 */
export function fakeSandbox(options: {
  readonly database: Pick<Database, 'db'>;
  readonly script?: (input: FakeScriptInput) => FakeScriptOutcome;
  readonly logger?: GatewayLogger;
  readonly now?: () => Date;
}): Sandbox & { readonly fakes: FakeAnthropic[] } {
  const fakes: FakeAnthropic[] = [];
  const build = (fake: FakeAnthropic) =>
    createSandbox({
      database: options.database,
      keys: { get: async () => 'sk-ant-test-key-000000000000000000' },
      logger: options.logger ?? quietLogger,
      fetch: fake.fetch,
      ...(options.now ? { now: options.now } : {}),
    });
  const make = () => {
    const fake = createFakeAnthropic(options.script);
    fakes.push(fake);
    return build(fake);
  };
  return {
    fakes,
    // Prechecks call no provider: no fake is recorded for them.
    precheck: (request) => build(createFakeAnthropic(options.script)).precheck(request),
    run: (request) => make().run(request),
    cleanup: (refs) => make().cleanup(refs),
  };
}
