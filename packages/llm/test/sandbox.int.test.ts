import { randomUUID } from 'node:crypto';
import { Writable } from 'node:stream';
import { adjustCredit, ensureCreditAccount, readBalance } from '@dw/billing';
import { createLogger } from '@dw/core';
import {
  companies,
  costEntries,
  createDatabase,
  type Database,
  members,
  modelPrices,
  withCompany,
} from '@dw/db';
import { startTestPostgres, type TestPostgres } from '@dw/db/testing';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createSandbox,
  SandboxRefusedError,
  type SandboxRunRequest,
  uploadName,
} from '../src/index.ts';
import {
  createFakeAnthropic,
  type FakeAnthropic,
  type FakeScriptOutcome,
  fakeSandbox,
} from '../src/testing.ts';

const MB = 1024 * 1024;
let pg: TestPostgres;
let app: Database;
let lines: string[];

function captureLogger() {
  lines = [];
  return createLogger(
    'debug',
    new Writable({
      write(chunk, _encoding, done) {
        lines.push(String(chunk));
        done();
      },
    }),
  );
}

async function seedCompany(balance: number): Promise<string> {
  const userId = randomUUID();
  await app.pool.query('insert into auth.users (id, name, email) values ($1, $2, $3)', [
    userId,
    'sb',
    `sb-${userId}@example.com`,
  ]);
  const companyId = randomUUID();
  await withCompany(app, companyId, async (tx) => {
    await tx.insert(companies).values({ id: companyId, name: 'sb' });
    await tx.insert(members).values({ companyId, userId, role: 'owner' });
    await ensureCreditAccount(tx, companyId);
  });
  if (balance > 0) {
    await adjustCredit(app, {
      companyId,
      direction: 'credit',
      amountVnd: balance,
      reason: 'other',
      note: 'test',
      actorAdminId: randomUUID(),
      idempotencyKey: randomUUID(),
    });
  }
  return companyId;
}

const costsOf = (companyId: string) =>
  withCompany(app, companyId, (tx) => tx.select().from(costEntries));

const SKILL_MD =
  '---\nname: claude-bao-gia\ndescription: Làm <b>báo giá</b>\n---\n# Báo giá\nThân bài giữ nguyên.\n';
const SCRIPT = 'import sys\nprint("ok")\n';

function request(companyId: string, overrides: Partial<SandboxRunRequest> = {}): SandboxRunRequest {
  return {
    companyId,
    runId: randomUUID(),
    model: { provider: 'anthropic', id: 'claude-sonnet-5-5' },
    skillFiles: [
      { path: 'SKILL.md', content: Buffer.from(SKILL_MD) },
      { path: 'scripts/bao_gia.py', content: Buffer.from(SCRIPT) },
    ],
    skillDescription: 'Làm <b>báo giá</b>',
    script: 'scripts/bao_gia.py',
    packageInputs: [],
    inputs: [{ filename: 'don.csv', mediaType: 'text/csv', content: Buffer.from('a,b\n1,2\n') }],
    request: 'Làm báo giá cho đơn này',
    deadline: new Date(Date.now() + 10_000),
    ...overrides,
  };
}

function sandboxWith(script: () => FakeScriptOutcome): {
  fake: FakeAnthropic;
  sandbox: ReturnType<typeof createSandbox>;
} {
  const fake = createFakeAnthropic(script);
  const sandbox = createSandbox({
    database: app,
    keys: { get: async () => 'sk-ant-test-key-000000000000000000' },
    logger: captureLogger(),
    fetch: fake.fetch,
  });
  return { fake, sandbox };
}

beforeAll(async () => {
  pg = await startTestPostgres();
  app = createDatabase(pg.appUrl, { max: 5 });
  await app.db.insert(modelPrices).values({
    provider: 'anthropic',
    model: 'claude-sonnet-5-5',
    inputUsdMicrosPerMtok: 3_000_000,
    outputUsdMicrosPerMtok: 15_000_000,
    cacheReadUsdMicrosPerMtok: 300_000,
    cacheWriteUsdMicrosPerMtok: 3_750_000,
    effectiveFrom: new Date('2026-01-01T00:00:00Z'),
  });
});

afterAll(async () => {
  await app?.close();
  await pg?.stop();
});

beforeEach(() => {
  vi.stubGlobal('fetch', () => Promise.reject(new Error('network is disabled in tests')));
  return () => vi.unstubAllGlobals();
});

describe('sandbox run (spec skill-scripts, D1/D2)', () => {
  it('uploads a per-run copy, runs, downloads outputs, charges and cleans up', async () => {
    const companyId = await seedCompany(100_000);
    const { fake, sandbox } = sandboxWith(() => ({
      files: [{ filename: 'bao_gia.xlsx', content: Buffer.from('xlsx') }],
      log: 'done',
    }));
    const req = request(companyId);
    const refs: unknown[] = [];
    const result = await sandbox.run({ ...req, onProviderRefs: async (r) => void refs.push(r) });

    expect(result.status).toBe('succeeded');
    expect(result.errorCode).toBeNull();
    expect(result.outputs.map((f) => [f.filename, f.content.toString()])).toEqual([
      ['bao_gia.xlsx', 'xlsx'],
    ]);
    expect(result.logTail).toBe('done');
    expect(result.cleanupPending).toBe(false);
    expect(fake.live.size).toBe(0);
    expect(refs.length).toBeGreaterThan(0);

    const upload = fake.calls.find((c) => c.path === '/v1/skills');
    const folder = uploadName(req.runId);
    expect(upload?.form?.filter((e) => e.name === 'files[]').map((e) => e.filename)).toEqual([
      `${folder}/SKILL.md`,
      `${folder}/scripts/bao_gia.py`,
    ]);
    // Only files: the GA Skills API takes no beta-only `display_title` (name comes from SKILL.md).
    expect(new Set(upload?.form?.map((e) => e.name))).toEqual(new Set(['files[]']));
    const message = fake.calls.find((c) => c.path === '/v1/messages')?.json as {
      container: { skills: { skill_id: string }[] };
      messages: { content: { type: string; text?: string }[] }[];
    };
    expect(message.container.skills[0]?.skill_id).toMatch(/^skill_/);
    const text = message.messages[0]?.content.find((b) => b.type === 'text')?.text ?? '';
    expect(text).toContain('<data source="script_request">');
    expect(message.messages[0]?.content.some((b) => b.type === 'container_upload')).toBe(true);

    const costs = await costsOf(companyId);
    expect(costs.map((c) => [c.kind, c.provider, c.model]).sort()).toEqual([
      ['model', 'anthropic', 'claude-sonnet-5-5'],
      ['sandbox', 'anthropic', 'code_execution'],
    ]);
    expect(costs.find((c) => c.kind === 'sandbox')?.sandboxSeconds).toBe(300);
    expect(result.sandboxSeconds).toBe(300);
    expect(result.chargeVnd).toBeGreaterThan(0);
    expect(await readBalance(app, companyId)).toBe(100_000 - result.chargeVnd);
  });

  it('rewrites only the frontmatter of the uploaded copy; parallel runs get different names', async () => {
    const companyId = await seedCompany(100_000);
    const a = sandboxWith(() => ({}));
    const b = sandboxWith(() => ({}));
    const [ra, rb] = [request(companyId), request(companyId)];
    await Promise.all([a.sandbox.run(ra), b.sandbox.run(rb)]);
    const files = (fake: FakeAnthropic) =>
      fake.calls.find((c) => c.path === '/v1/skills')?.form?.filter((e) => e.name === 'files[]') ??
      [];
    const md =
      files(a.fake)
        .find((e) => e.filename?.endsWith('SKILL.md'))
        ?.content.toString() ?? '';
    expect(md).toContain(`name: ${uploadName(ra.runId)}\n`);
    expect(md).not.toMatch(/claude|[<>]/);
    expect(md.endsWith('# Báo giá\nThân bài giữ nguyên.\n')).toBe(true);
    const py = files(a.fake)
      .find((e) => e.filename?.endsWith('.py'))
      ?.content.toString();
    expect(py).toBe(SCRIPT);
    expect(files(a.fake)[0]?.filename).not.toBe(files(b.fake)[0]?.filename);
  });

  it('execution_time_exceeded keeps the run succeeded with an error code', async () => {
    const companyId = await seedCompany(100_000);
    const { sandbox } = sandboxWith(() => ({ toolError: 'execution_time_exceeded' }));
    const result = await sandbox.run(request(companyId));
    expect(result.status).toBe('succeeded');
    expect(result.errorCode).toBe('execution_time_exceeded');
  });

  it('another tool error: tool_error, the provider code kept in the log', async () => {
    const companyId = await seedCompany(100_000);
    const { sandbox } = sandboxWith(() => ({ toolError: 'unavailable' }));
    const result = await sandbox.run(request(companyId));
    expect(result.status).toBe('succeeded');
    expect(result.errorCode).toBe('tool_error');
    expect(result.logTail).toContain('code_execution error: unavailable');
  });

  it('a refused first Messages call (4xx) bills no sandbox time', async () => {
    const companyId = await seedCompany(100_000);
    const { sandbox } = sandboxWith(() => ({ messageStatus: 400 }));
    const result = await sandbox.run(request(companyId));
    expect(result.status).toBe('failed');
    expect(result.sandboxSeconds).toBeNull();
    const costs = await costsOf(companyId);
    expect(costs.filter((c) => c.kind === 'sandbox')).toEqual([]);
  });

  it('continues pause_turn in the same container', async () => {
    const companyId = await seedCompany(100_000);
    const { fake, sandbox } = sandboxWith(() => ({ pauseTurns: 2 }));
    const result = await sandbox.run(request(companyId));
    expect(result.turns).toBe(3);
    const bodies = fake.calls
      .filter((c) => c.path === '/v1/messages')
      .map(
        (c) =>
          c.json as {
            container: { id?: string };
          },
      );
    expect(bodies.map((b) => b.container.id)).toEqual([undefined, 'cont_1', 'cont_1']);
    const tokenRows = (await costsOf(companyId)).filter((c) => c.kind === 'model');
    expect(tokenRows).toHaveLength(3);
  });

  it.each([
    [
      'no_model_price',
      { model: { provider: 'anthropic' as const, id: 'claude-unpriced' } },
      100_000,
    ],
    [
      'sandbox_unavailable',
      { model: { provider: 'openai' as const, id: 'gpt-5.5-mini' } },
      100_000,
    ],
    ['insufficient_credit', {}, 0],
    [
      'input_too_large',
      { inputs: [{ filename: 'big.csv', mediaType: 'text/csv', content: Buffer.alloc(11 * MB) }] },
      100_000,
    ],
    ['script_not_found', { script: 'scripts/missing.py' }, 100_000],
  ] as const)('refuses %s before any request', async (code, overrides, balance) => {
    const companyId = await seedCompany(balance);
    const { fake, sandbox } = sandboxWith(() => ({}));
    const error = await sandbox.run(request(companyId, overrides)).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(SandboxRefusedError);
    expect((error as SandboxRefusedError).code).toBe(code);
    expect(fake.calls).toEqual([]);
    expect(await costsOf(companyId)).toEqual([]);
  });

  it('times out: completed turns and the sandbox minimum are charged, nothing else', async () => {
    const companyId = await seedCompany(100_000);
    const { fake, sandbox } = sandboxWith(() => ({ pauseTurns: 1, hangOnTurn: 2 }));
    const result = await sandbox.run(request(companyId, { deadline: new Date(Date.now() + 300) }));
    expect(result.status).toBe('timed_out');
    expect(result.errorCode).toBe('script_timeout');
    expect(result.outputs).toEqual([]);
    const costs = await costsOf(companyId);
    expect(costs.filter((c) => c.kind === 'model')).toHaveLength(1);
    expect(costs.filter((c) => c.kind === 'sandbox').map((c) => c.sandboxSeconds)).toEqual([300]);
    expect(fake.live.size).toBe(0);
  });

  it('stop button aborts the run', async () => {
    const companyId = await seedCompany(100_000);
    const { sandbox } = sandboxWith(() => ({ hangOnTurn: 1 }));
    const stop = new AbortController();
    setTimeout(() => stop.abort(), 100);
    const result = await sandbox.run(request(companyId, { abortSignal: stop.signal }));
    expect(result.status).toBe('stopped');
    expect(result.errorCode).toBe('stopped');
    expect((await costsOf(companyId)).filter((c) => c.kind === 'model')).toHaveLength(0);
  });

  it('refuses 25 MB of outputs without downloading them', async () => {
    const companyId = await seedCompany(100_000);
    const { fake, sandbox } = sandboxWith(() => ({
      files: [{ filename: 'huge.bin', size: 25 * MB }],
    }));
    const result = await sandbox.run(request(companyId));
    expect(result.status).toBe('output_too_large');
    expect(result.outputs).toEqual([]);
    expect(fake.calls.some((c) => c.path.endsWith('/content'))).toBe(false);
    expect(fake.live.size).toBe(0);
  });

  it('a failed delete marks cleanup pending; cleanup() retries it', async () => {
    const companyId = await seedCompany(100_000);
    const { fake, sandbox } = sandboxWith(() => ({}));
    fake.failDelete.add('skill');
    const result = await sandbox.run(request(companyId));
    expect(result.status).toBe('succeeded');
    expect(result.cleanupPending).toBe(true);
    fake.failDelete.clear();
    expect(await sandbox.cleanup(result.providerRefs)).toBe(true);
    expect(fake.live.size).toBe(0);
  });

  it('masks secrets in the log tail and never logs the API key', async () => {
    const companyId = await seedCompany(100_000);
    const { sandbox } = sandboxWith(() => ({
      log: 'key=sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123',
      messageStatus: undefined,
    }));
    const result = await sandbox.run(request(companyId));
    expect(result.logTail).not.toContain('abcdefghijklmnop');
    expect(result.logTail).toContain('sk-a****');
    const failing = sandboxWith(() => ({ messageStatus: 500 }));
    const failed = await failing.sandbox.run(request(companyId));
    expect(failed.status).toBe('failed');
    expect(failed.errorCode).toBe('provider_error');
    expect(lines.join('')).not.toContain('sk-ant-test-key');
  });

  it('fakeSandbox runs end to end', async () => {
    const companyId = await seedCompany(100_000);
    const sandbox = fakeSandbox({ database: app, script: () => ({ log: 'hi' }) });
    const result = await sandbox.run(request(companyId));
    expect(result.status).toBe('succeeded');
    expect(sandbox.fakes).toHaveLength(1);
  });
});
