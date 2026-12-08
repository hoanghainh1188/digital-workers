import { randomUUID } from 'node:crypto';
import net from 'node:net';
import tls from 'node:tls';
import { DEFAULT_TASK_LIMITS } from '@dw/core';
import {
  type Database,
  openSession,
  patchSession,
  payroll,
  putSessionFile,
  readSession,
  reserveSession,
  type SkillBuilderSession,
  type TestData,
  withCompany,
} from '@dw/db';
import type { SkillBuilderJob } from '@dw/db/queue';
import { addSkill, addSkillVersion, seedTenant, type TenantFixture } from '@dw/db/testing/fixtures';
import { createGateway } from '@dw/llm';
import { createFakeModels, type FakeModels, type FakeReply } from '@dw/llm/testing';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SKILL_BUILDER_LIMITS } from '../src/skill-builder/common.ts';
import { createTrialJob } from '../src/skill-builder/trial.ts';
import { memoryLogger, rows, startDatabase } from './support.ts';

/** Job `skill-builder.trial` with a fake model (change add-skill-builder-vi task 5.2). */

const skillMd = (name: string, body = 'Đọc bảng giá rồi lập báo giá cho khách.') =>
  `---\nname: ${name}\ndescription: Lập báo giá từ bảng giá mẫu\n---\n\n# Lập báo giá\n\n## Các bước\n\n1. ${body}\n`;

const SHEET_DATA = 'Mã | Tên | Giá\nSP01 | Ống nhựa D21 | 12.000đ';

const testSet = (overrides: Partial<TestData> = {}): TestData => ({
  id: randomUUID(),
  label: 'Báo giá ống nhựa',
  input: 'Anh Nam hỏi giá 100 ống nhựa D21',
  toolData: SHEET_DATA,
  author: 'user',
  ...overrides,
});

const call = (toolName: string, input: unknown, tokens = 1_000): FakeReply => ({
  inputTokens: tokens,
  outputTokens: tokens / 2,
  toolCalls: [{ toolName, input }],
});

const text = (value: string): FakeReply => ({ text: value, inputTokens: 1_000, outputTokens: 500 });

describe('skill-builder.trial (task 5.2)', () => {
  let db: Awaited<ReturnType<typeof startDatabase>>;
  let app: Database;
  let tenant: TenantFixture;
  let fake: FakeModels;
  let runTrial: ReturnType<typeof createTrialJob>;
  let clock = new Date('2026-12-08T03:00:00Z');
  const remoteHosts: string[] = [];

  const makeJob = () => {
    fake = createFakeModels(text('Dạ, 100 ống nhựa D21 giá 1.200.000đ ạ.'));
    const log = memoryLogger();
    const gateway = createGateway({
      database: app,
      keys: { get: async () => 'sk-test' },
      models: fake,
      logger: log.logger,
      maxRetries: 0,
    });
    runTrial = createTrialJob({
      database: app,
      gateway,
      workerModel: { provider: 'anthropic', id: 'claude-sonnet-5-5' },
      limits: DEFAULT_SKILL_BUILDER_LIMITS,
      taskLimits: DEFAULT_TASK_LIMITS,
      logger: log.logger,
      now: () => clock,
    });
  };

  async function newSession(
    sets: readonly TestData[],
    options: {
      readonly md?: string;
      readonly edit?: { skillId: string; baseVersionId: string };
      readonly files?: Readonly<Record<string, string>>;
    } = {},
  ): Promise<SkillBuilderSession> {
    return withCompany(app, tenant.companyId, async (tx) => {
      const session = await openSession(tx, {
        memberId: tenant.ownerMemberId,
        mode: options.edit ? 'edit' : 'create',
        skillMd: options.md ?? skillMd('lap-bao-gia-thu'),
        transcript: [],
        ...(options.edit ? { edit: { ...options.edit, baseRevision: 0 } } : {}),
        now: clock,
      });
      await patchSession(tx, session.id, session.memberId, { testData: sets }, clock);
      for (const [path, content] of Object.entries(options.files ?? {})) {
        await putSessionFile(tx, { sessionId: session.id, path, content: Buffer.from(content) });
      }
      return session;
    });
  }

  async function trial(session: SkillBuilderSession, testDataId: string) {
    const token = randomUUID();
    const ok = await withCompany(app, tenant.companyId, (tx) =>
      reserveSession(tx, { id: session.id, memberId: session.memberId, token, now: clock }),
    );
    expect(ok).toBe(true);
    const job = {
      kind: 'trial',
      companyId: tenant.companyId,
      sessionId: session.id,
      token,
      testDataId,
    } satisfies SkillBuilderJob;
    await runTrial(job);
    const after = await withCompany(app, tenant.companyId, (tx) =>
      readSession(tx, session.id, session.memberId),
    );
    if (!after) throw new Error('session gone');
    return after;
  }

  const count = async (table: string) => {
    const [row] = await rows<{ n: string }>(
      app,
      tenant.companyId,
      `select count(*)::text as n from ${table}`,
    );
    return Number(row?.n ?? 0);
  };

  beforeAll(async () => {
    db = await startDatabase();
    app = db.app;
    tenant = await seedTenant(app, 'sb-trial', { balanceVnd: 1_000_000 });
  }, 120_000);

  afterAll(async () => {
    await db.stop();
  });

  beforeEach(() => {
    clock = new Date(clock.getTime() + 60_000);
    remoteHosts.length = 0;
    const local = (host: unknown) =>
      host === undefined ||
      host === null ||
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      (typeof host === 'string' && host.startsWith('/'));
    const record = (args: unknown[]) => {
      const [first, second] = args;
      const host =
        typeof first === 'object' && first !== null
          ? ((first as { host?: unknown; path?: unknown }).host ??
            (first as { path?: unknown }).path)
          : second;
      if (!local(host)) remoteHosts.push(String(host));
    };
    const connect = net.Socket.prototype.connect;
    vi.spyOn(net.Socket.prototype, 'connect').mockImplementation(function (
      this: net.Socket,
      ...args: unknown[]
    ) {
      record(args);
      return (connect as (...a: unknown[]) => net.Socket).apply(this, args);
    });
    const tlsConnect = tls.connect;
    vi.spyOn(tls, 'connect').mockImplementation(((...args: unknown[]) => {
      record(args);
      return (tlsConnect as (...a: unknown[]) => tls.TLSSocket)(...args);
    }) as typeof tls.connect);
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      remoteHosts.push(String(input));
      throw new Error('no network in a trial');
    });
    makeJob();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('a sheet read returns the test data as a simulated step; no network at all', async () => {
    const set = testSet();
    const session = await newSession([set]);
    fake.script = [
      call('load_skill', { name: 'lap-bao-gia-thu' }),
      call('sheets_read_range', { file: 'f1', sheet: 'Giá', range: 'A1:C20' }),
    ];
    const after = await trial(session, set.id);
    const result = after.trials[set.id];
    expect(result?.stopReason).toBe('answer');
    expect(result?.answer).toContain('1.200.000đ');
    expect(result?.steps.map((step) => [step.tool, step.simulated])).toEqual([
      ['load_skill', false],
      ['sheets_read_range', true],
    ]);
    const third = JSON.stringify(fake.requests[2]?.prompt);
    expect(third).toContain('gia-lap:sheets_read_range');
    expect(third).toContain('Ống nhựa D21');
    // The stand-in worker is shown every connector tool, and nothing reached the outside.
    expect(fake.requests[0]?.toolNames).toEqual(
      expect.arrayContaining(['sheets_read_range', 'email_send', 'load_skill']),
    );
    expect(remoteHosts).toEqual([]);
    expect(after.trialCount).toBe(1);
    expect(result?.chargeVnd).toBeGreaterThan(0);
    expect(after.spentVnd).toBe(result?.chargeVnd);
  });

  it('email_send is simulated: no Approval, no Task, no worker activity', async () => {
    const set = testSet({ input: 'Gửi báo giá cho anh Nam qua email' });
    const session = await newSession([set]);
    const before = {
      approvals: await count('approvals'),
      tasks: await count('tasks'),
      activity: await count('worker_activity_daily'),
    };
    fake.script = [
      call('email_send', {
        mailbox: 'm1',
        to: ['nam@example.com'],
        subject: 'Báo giá',
        body: 'Gửi anh báo giá',
      }),
    ];
    const after = await trial(session, set.id);
    expect(after.trials[set.id]?.steps).toEqual([
      expect.objectContaining({ tool: 'email_send', simulated: true }),
    ]);
    expect(JSON.stringify(fake.requests[1]?.prompt)).toContain(
      'Đã giả lập gửi email, không có gì được ghi hay gửi.',
    );
    expect(await count('approvals')).toBe(before.approvals);
    expect(await count('tasks')).toBe(before.tasks);
    expect(await count('worker_activity_daily')).toBe(before.activity);
    expect(remoteHosts).toEqual([]);
  });

  it('more than 12 steps stops the run with max_steps', async () => {
    const set = testSet();
    const session = await newSession([set]);
    fake.reply = call('sheets_read_range', { file: 'f1', sheet: 'Giá', range: 'A1:C2' }, 10);
    const after = await trial(session, set.id);
    expect(after.trials[set.id]?.stopReason).toBe('max_steps');
    expect(fake.requests).toHaveLength(DEFAULT_TASK_LIMITS.maxSteps);
  });

  it('an edit session reads the attached file of the version it was opened from', async () => {
    const skillId = await addSkill(app, tenant, 'lap-bao-gia');
    for (const number of [1, 2]) {
      await addSkillVersion(app, tenant, skillId, {
        number,
        description: 'd',
        files: {
          'SKILL.md': skillMd('lap-bao-gia'),
          'references/bang-gia-mau.md': `Bảng giá v${number}`,
        },
        approve: true,
      });
    }
    const v3 = await addSkillVersion(app, tenant, skillId, {
      number: 3,
      description: 'd',
      files: {
        'SKILL.md': skillMd('lap-bao-gia'),
        'references/bang-gia-mau.md': 'Bảng giá v3: ống D21 giá 12.000đ',
      },
      approve: false,
    });
    const set = testSet();
    const session = await newSession([set], {
      md: skillMd('lap-bao-gia'),
      edit: { skillId, baseVersionId: v3 },
    });
    fake.script = [
      call('read_skill_file', { name: 'lap-bao-gia', path: 'references/bang-gia-mau.md' }),
    ];
    const after = await trial(session, set.id);
    expect(after.trials[set.id]?.steps).toEqual([
      expect.objectContaining({ tool: 'read_skill_file', simulated: false }),
    ]);
    const second = JSON.stringify(fake.requests[1]?.prompt);
    expect(second).toContain('Bảng giá v3: ống D21 giá 12.000đ');
    expect(second).not.toContain('Bảng giá v2');
  });

  it('a skill with scripts/ gets the scripts_not_run note and the script is never read', async () => {
    const set = testSet();
    const session = await newSession([set], {
      files: { 'scripts/tinh-gia.py': 'print(1)', 'references/ghi-chu.md': 'Ghi chú' },
    });
    fake.script = [
      call('read_skill_file', { name: 'lap-bao-gia-thu', path: 'scripts/tinh-gia.py' }),
    ];
    const after = await trial(session, set.id);
    expect(after.trials[set.id]?.notes).toEqual(['scripts_not_run']);
    expect(JSON.stringify(fake.requests[1]?.prompt)).not.toContain('print(1)');
  });

  it('the 11th trial is refused at the job, with no model call', async () => {
    const set = testSet();
    const session = await newSession([set]);
    await withCompany(app, tenant.companyId, (tx) =>
      patchSession(tx, session.id, session.memberId, { trialCount: 10 }, clock),
    );
    const after = await trial(session, set.id);
    expect(after.assistant.error).toBe('trial_cap');
    expect(after.trials[set.id]).toBeUndefined();
    expect(fake.calls).toHaveLength(0);
    expect(after.trialCount).toBe(10);
  });

  it('payroll "Chi phí chung" grows by exactly the cost, and no worker gets work', async () => {
    const range = {
      start: new Date('2020-01-01T00:00:00Z'),
      end: new Date('2100-01-01T00:00:00Z'),
    };
    const sheet = (tx: Parameters<Parameters<typeof withCompany>[2]>[0]) =>
      payroll(tx, range, { kind: 'company' });
    const charged = async () => {
      const [row] = await rows<{ micro: string }>(
        app,
        tenant.companyId,
        'select coalesce(sum(charge_microvnd), 0)::text as micro from cost_entries',
      );
      return BigInt(row?.micro ?? '0');
    };
    const before = await withCompany(app, tenant.companyId, sheet);
    const chargedBefore = await charged();
    const set = testSet();
    const session = await newSession([set]);
    fake.script = [call('sheets_read_range', { file: 'f1', sheet: 'Giá', range: 'A1:C20' })];
    await trial(session, set.id);
    const after = await withCompany(app, tenant.companyId, sheet);
    const added = (await charged()) - chargedBefore;
    expect(added).toBeGreaterThan(0n);
    expect(
      BigInt(after.overhead?.chargeMicroVnd ?? '0') -
        BigInt(before.overhead?.chargeMicroVnd ?? '0'),
    ).toBe(added);
    expect(after.workers).toEqual(before.workers);
    const nullWorker = await rows<{ n: string }>(
      app,
      tenant.companyId,
      'select count(*)::text as n from cost_entries where worker_id is not null or task_id is not null',
    );
    expect(nullWorker[0]?.n).toBe('0');
  });
});
