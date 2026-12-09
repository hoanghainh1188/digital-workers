import {
  addSkillRunFile,
  costByWorker,
  type Database,
  insertReview,
  insertSkillRun,
  requestStopSkillRun,
  withCompany,
} from '@dw/db';
import { addSkill, addSkillVersion, seedTenant, type TenantFixture } from '@dw/db/testing/fixtures';
import { type FakeScriptOutcome, fakeSandbox } from '@dw/llm/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createScriptSweepJob } from '../src/skill-scripts/sweep.ts';
import { createScriptTrialJob } from '../src/skill-scripts/trial.ts';
import { memoryLogger, rows, sleep, startDatabase } from './support.ts';

/** Jobs `skill-script.trial` and `skill-script.sweep` (change add-skill-scripts task 4.5). */

type Fixture = TenantFixture & { skillId: string; versionId: string; reviewId: string };

const MODEL = { provider: 'anthropic', id: 'claude-sonnet-5-5' } as const;

describe('skill-script jobs (task 4.5)', () => {
  let db: Awaited<ReturnType<typeof startDatabase>>;
  let app: Database;
  let a: Fixture;
  let label = 0;

  async function seed(): Promise<Fixture> {
    label += 1;
    const tenant = await seedTenant(app, `script-${label}`);
    const skillId = await addSkill(app, tenant, `phieu-${label}`);
    const versionId = await addSkillVersion(app, tenant, skillId, {
      number: 1,
      description: 'Lập phiếu',
      files: {
        'SKILL.md': '---\nname: phieu\ndescription: Lập phiếu\n---\n# Phiếu\n',
        'scripts/phieu.py': 'import csv\nprint("ok")\n',
      },
      approve: false,
    });
    const review = await withCompany(app, tenant.companyId, (tx) =>
      insertReview(tx, {
        kind: 'skill_version',
        skillId,
        skillVersionId: versionId,
        scannerVersion: 2,
        findings: [],
        risk: 'high',
        requestedByMemberId: tenant.ownerMemberId,
      }),
    );
    return { ...tenant, skillId, versionId, reviewId: review.id };
  }

  const startRun = (f: Fixture) =>
    withCompany(app, f.companyId, async (tx) => {
      const run = await insertSkillRun(tx, {
        skillId: f.skillId,
        skillVersionId: f.versionId,
        script: 'scripts/phieu.py',
        reviewId: f.reviewId,
        startedByMemberId: f.ownerMemberId,
        scanRevision: 1,
        request: 'Tạo phiếu',
      });
      await addSkillRunFile(tx, {
        runId: run.id,
        direction: 'in',
        filename: 'don.csv',
        mediaType: 'text/csv',
        content: Buffer.from('a,b\n1,2\n'),
      });
      return run.id;
    });

  const runRow = async (f: Fixture, id: string) =>
    (
      await rows<{
        status: string;
        error_code: string | null;
        charge_microvnd: string;
        cleanup_pending: boolean;
        review_id: string;
        scan_revision: number;
      }>(app, f.companyId, 'select * from skill_runs where id = $1', [id])
    )[0];

  function job(outcome: FakeScriptOutcome = {}, options: { now?: () => Date } = {}) {
    const sandbox = fakeSandbox({ database: app, script: () => outcome });
    const { logger } = memoryLogger();
    return {
      sandbox,
      run: createScriptTrialJob({
        database: app,
        sandbox,
        workerModel: MODEL,
        logger,
        stopPollMs: 50,
        ...options,
      }),
    };
  }

  beforeAll(async () => {
    db = await startDatabase();
    app = db.app;
    a = await seed();
  }, 120_000);

  afterAll(async () => {
    await db.stop();
  });

  it('succeeded run: tied to the review, outputs saved, no Task / Approval / worker cost', async () => {
    const runId = await startRun(a);
    const { run, sandbox } = job({
      files: [
        {
          filename: 'phieu.xlsx',
          mediaType: 'application/vnd.ms-excel',
          content: Buffer.from('x'),
        },
      ],
      log: 'ok',
    });
    await run({ companyId: a.companyId, runId });
    expect(await runRow(a, runId)).toMatchObject({
      status: 'succeeded',
      review_id: a.reviewId,
      scan_revision: 1,
    });
    const outputs = await rows(
      app,
      a.companyId,
      "select filename from skill_run_files where run_id = $1 and direction = 'out'",
      [runId],
    );
    expect(outputs).toEqual([{ filename: 'phieu.xlsx' }]);
    const costs = await rows<{ worker_id: string | null; task_id: string | null; kind: string }>(
      app,
      a.companyId,
      'select worker_id, task_id, kind from cost_entries',
    );
    expect(costs.length).toBeGreaterThan(0);
    expect(costs.every((c) => c.worker_id === null && c.task_id === null)).toBe(true);
    for (const table of ['tasks', 'approvals']) {
      expect(await rows(app, a.companyId, `select 1 from ${table}`)).toEqual([]);
    }
    // The request reached the provider wrapped as data.
    expect(JSON.stringify(sandbox.fakes[0]?.calls ?? [])).toContain('Tạo phiếu');
    // Payroll: the whole charge lands in "Chi phí chung" (worker NULL).
    const payroll = await withCompany(app, a.companyId, (tx) =>
      costByWorker(
        tx,
        { start: new Date(Date.now() - 3_600_000), end: new Date(Date.now() + 3_600_000) },
        { kind: 'company' },
      ),
    );
    const run1 = await runRow(a, runId);
    expect(payroll).toEqual([
      expect.objectContaining({ worker_id: null, micro: run1?.charge_microvnd }),
    ]);
  });

  it('stop requested while running → stopped within 3 seconds', async () => {
    const runId = await startRun(a);
    const { run } = job({ hangOnTurn: 1 });
    const started = Date.now();
    const pending = run({ companyId: a.companyId, runId });
    await sleep(200);
    await withCompany(app, a.companyId, (tx) => requestStopSkillRun(tx, runId));
    await pending;
    expect(Date.now() - started).toBeLessThan(3_000);
    expect(await runRow(a, runId)).toMatchObject({ status: 'stopped', error_code: 'stopped' });
  });

  it('past 120 seconds → timed_out', async () => {
    const runId = await startRun(a);
    // The job's clock is 119.5 s behind: the deadline falls half a second from now.
    const { run } = job({ hangOnTurn: 1 }, { now: () => new Date(Date.now() - 119_500) });
    await run({ companyId: a.companyId, runId });
    expect(await runRow(a, runId)).toMatchObject({
      status: 'timed_out',
      error_code: 'script_timeout',
    });
  });

  it('a run already ended is left alone (job delivered twice)', async () => {
    const runId = await startRun(a);
    await job().run({ companyId: a.companyId, runId });
    const { run, sandbox } = job();
    await run({ companyId: a.companyId, runId });
    expect(sandbox.fakes).toHaveLength(0);
    expect((await runRow(a, runId))?.status).toBe('succeeded');
  });

  it('job taken 4 minutes late, running 2 more → succeeded, the sweep leaves it', async () => {
    const runId = await startRun(a);
    await rows(
      app,
      a.companyId,
      "update skill_runs set started_at = now() - interval '4 minutes' where id = $1",
      [runId],
    );
    const pending = job({ delayMs: 500 }).run({ companyId: a.companyId, runId });
    await sleep(200);
    // Two minutes later by the sweep's clock: 6 minutes since creation, 2 since the job took it.
    const sweep = createScriptSweepJob({
      database: app,
      sandbox: fakeSandbox({ database: app }),
      logger: memoryLogger().logger,
      now: () => new Date(Date.now() + 120_000),
    });
    expect(await sweep.stale()).toBe(0);
    await pending;
    expect(await runRow(a, runId)).toMatchObject({ status: 'succeeded', error_code: null });
  });

  it('never taken 6 minutes after creation → failed / interrupted, nothing at the provider', async () => {
    const runId = await startRun(a);
    await rows(
      app,
      a.companyId,
      "update skill_runs set started_at = now() - interval '6 minutes' where id = $1",
      [runId],
    );
    const sandbox = fakeSandbox({ database: app });
    const sweep = createScriptSweepJob({ database: app, sandbox, logger: memoryLogger().logger });
    expect(await sweep.stale()).toBe(1);
    expect(await runRow(a, runId)).toMatchObject({
      status: 'failed',
      error_code: 'interrupted',
      cleanup_pending: false,
    });
    expect(sandbox.fakes).toHaveLength(0);
    const late = job();
    await late.run({ companyId: a.companyId, runId });
    expect(late.sandbox.fakes).toHaveLength(0);
  });

  it('running 6 minutes without its job → failed / interrupted, provider delete, never rerun', async () => {
    const runId = await startRun(a);
    await rows(
      app,
      a.companyId,
      `update skill_runs set started_at = now() - interval '7 minutes',
         claimed_at = now() - interval '6 minutes',
         provider_refs = '{"skillId":"skill_1","inputFileIds":["file_1"]}' where id = $1`,
      [runId],
    );
    const sandbox = fakeSandbox({ database: app });
    const sweep = createScriptSweepJob({ database: app, sandbox, logger: memoryLogger().logger });
    expect(await sweep.stale()).toBe(1);
    expect(await runRow(a, runId)).toMatchObject({
      status: 'failed',
      error_code: 'interrupted',
      cleanup_pending: false,
    });
    const calls = sandbox.fakes.flatMap((fake) => fake.calls);
    expect(calls.some((call) => call.method === 'DELETE' && call.path.includes('skill_1'))).toBe(
      true,
    );
    // A late job delivery does not run it again.
    const late = job();
    await late.run({ companyId: a.companyId, runId });
    expect(late.sandbox.fakes).toHaveLength(0);
    expect(await sweep.stale()).toBe(0);
  });

  it('a failed provider clean-up is retried by the cleanup sweep', async () => {
    const runId = await startRun(a);
    await rows(
      app,
      a.companyId,
      `update skill_runs set status = 'failed', ended_at = now(), cleanup_pending = true,
         provider_refs = '{"skillId":"skill_2"}' where id = $1`,
      [runId],
    );
    const sweep = createScriptSweepJob({
      database: app,
      sandbox: fakeSandbox({ database: app }),
      logger: memoryLogger().logger,
    });
    expect(await sweep.cleanup()).toBeGreaterThanOrEqual(1);
    expect((await runRow(a, runId))?.cleanup_pending).toBe(false);
  });
});
