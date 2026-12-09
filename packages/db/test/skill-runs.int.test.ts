import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  addSkillRunFile,
  costEntries,
  createDatabase,
  type Database,
  finishSkillRun,
  insertReview,
  insertSkillRun,
  purgeReviewTrialData,
  putTrialFile,
  recordScriptView,
  reviewScriptViews,
  reviewTrialFiles,
  sandboxPrices,
  skillRunFileContent,
  skillRunFiles,
  skillRuns,
  staleSkillRuns,
  succeededTrialAt,
  tasks,
  trialFilesOf,
  viewedScripts,
  withCompany,
} from '../src/index.ts';
import {
  addModelPrice,
  addSkill,
  addSkillVersion,
  addWorker,
  seedTenant,
  type TenantFixture,
} from './fixtures.ts';
import { startTestPostgres, type TestPostgres } from './pg.ts';

/** Migration 0022 and packages/db/src/skill-runs.ts (change add-skill-scripts task 1.1). */

async function dbError(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    const { message, cause } = error as { message: string; cause?: { message?: string } };
    return `${message} ${cause?.message ?? ''}`;
  }
  throw new Error('expected the database to reject the statement');
}

type Fixture = TenantFixture & {
  skillId: string;
  versionId: string;
  workerId: string;
  taskId: string;
  reviewId: string;
};

describe('skill script tables (migration 0022, task 1.1)', () => {
  let pgTest: TestPostgres;
  let app: Database;
  let a: Fixture;
  let b: Fixture;
  let modelPriceId: string;

  async function seed(label: string): Promise<Fixture> {
    const tenant = await seedTenant(app, label);
    const skillId = await addSkill(app, tenant, `bao-gia-${label}`);
    const versionId = await addSkillVersion(app, tenant, skillId, {
      number: 1,
      description: 'Lập báo giá',
      files: { 'SKILL.md': '---\nname: x\ndescription: y\n---\n', 'scripts/tinh.py': 'print(1)\n' },
      approve: false,
    });
    const workerId = await addWorker(app, tenant);
    return withCompany(app, tenant.companyId, async (tx) => {
      const [task] = await tx
        .insert(tasks)
        .values({ companyId: tenant.companyId, workerId, source: 'schedule' })
        .returning({ id: tasks.id });
      const review = await insertReview(tx, {
        kind: 'skill_version',
        skillId,
        skillVersionId: versionId,
        scannerVersion: 1,
        findings: [],
        risk: 'high',
        requestedByMemberId: tenant.ownerMemberId,
      });
      return {
        ...tenant,
        skillId,
        versionId,
        workerId,
        taskId: task?.id ?? '',
        reviewId: review.id,
      };
    });
  }

  const trial = (f: Fixture, scanRevision = 1) =>
    withCompany(app, f.companyId, (tx) =>
      insertSkillRun(tx, {
        skillId: f.skillId,
        skillVersionId: f.versionId,
        script: 'scripts/tinh.py',
        reviewId: f.reviewId,
        startedByMemberId: f.ownerMemberId,
        scanRevision,
      }),
    );

  beforeAll(async () => {
    pgTest = await startTestPostgres();
    app = createDatabase(pgTest.appUrl);
    a = await seed('sr-a');
    b = await seed('sr-b');
    modelPriceId = await addModelPrice(app);
  }, 120_000);

  afterAll(async () => {
    await app.close();
    await pgTest.stop();
  });

  it('seeds the Anthropic sandbox price: $0.05 / hour, 300-second minimum', async () => {
    const rows = await app.db.select().from(sandboxPrices);
    expect(rows).toEqual([
      expect.objectContaining({ provider: 'anthropic', usdMicrosPerHour: 50_000, minSeconds: 300 }),
    ]);
    expect(await dbError(app.db.update(sandboxPrices).set({ minSeconds: 1 }))).toMatch(
      /permission denied/,
    );
  });

  describe('RLS on the four new tables', () => {
    it.each(['skill_runs', 'skill_run_files', 'review_script_views', 'review_trial_files'])(
      '%s has RLS enabled and forced',
      async (table) => {
        const { rows } = await app.pool.query(
          'select relrowsecurity, relforcerowsecurity from pg_class where relname = $1',
          [table],
        );
        expect(rows[0]).toEqual({ relrowsecurity: true, relforcerowsecurity: true });
      },
    );

    it('company B sees none of company A rows', async () => {
      const run = await trial(a);
      await withCompany(app, a.companyId, async (tx) => {
        await addSkillRunFile(tx, {
          runId: run.id,
          direction: 'in',
          filename: 'don.csv',
          mediaType: 'text/csv',
          content: Buffer.from('a,b\n'),
        });
        await recordScriptView(tx, {
          reviewId: a.reviewId,
          memberId: a.ownerMemberId,
          path: 'scripts/tinh.py',
          scanRevision: 1,
        });
        await putTrialFile(tx, {
          reviewId: a.reviewId,
          filename: 'gia.csv',
          mediaType: 'text/csv',
          content: Buffer.from('x'),
          memberId: a.ownerMemberId,
        });
      });
      const seen = await withCompany(app, b.companyId, async (tx) => ({
        runs: await tx.select().from(skillRuns).where(eq(skillRuns.id, run.id)),
        files: await tx.select().from(skillRunFiles),
        views: await tx.select().from(reviewScriptViews),
        trialFiles: await tx.select().from(reviewTrialFiles),
      }));
      expect(seen).toEqual({ runs: [], files: [], views: [], trialFiles: [] });
    });

    it("company B cannot attach a run to company A's review or skill", async () => {
      const error = await dbError(
        withCompany(app, b.companyId, (tx) =>
          insertSkillRun(tx, {
            skillId: a.skillId,
            skillVersionId: a.versionId,
            script: 'scripts/tinh.py',
            reviewId: a.reviewId,
            startedByMemberId: b.ownerMemberId,
            scanRevision: 1,
          }),
        ),
      );
      expect(error).toMatch(/foreign key|violates/);
    });
  });

  describe('checks', () => {
    it('refuses a run with both a Task and a Review', async () => {
      const error = await dbError(
        withCompany(app, a.companyId, (tx) =>
          insertSkillRun(tx, {
            skillId: a.skillId,
            skillVersionId: a.versionId,
            script: 'scripts/tinh.py',
            workerId: a.workerId,
            taskId: a.taskId,
            reviewId: a.reviewId,
            startedByMemberId: a.ownerMemberId,
            scanRevision: 1,
          }),
        ),
      );
      expect(error).toMatch(/skill_runs_owner_shape/);
    });

    it('refuses a second running trial on the same review', async () => {
      const fixture = await seed('sr-c');
      await trial(fixture);
      expect(await dbError(trial(fixture))).toMatch(/skill_runs_one_running_trial_uq/);
    });

    it('refuses a sandbox cost row without seconds, and a model row without price_id', async () => {
      const [price] = await app.db.select().from(sandboxPrices);
      const base = {
        companyId: a.companyId,
        provider: 'anthropic',
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        vndPerUsd: 26_000,
        multiplierPermille: 1300,
        realCostMicroVnd: 0n,
        chargeMicroVnd: 0n,
      };
      const sandboxNoSeconds = withCompany(app, a.companyId, (tx) =>
        tx.insert(costEntries).values({
          ...base,
          kind: 'sandbox',
          model: 'code_execution',
          sandboxPriceId: price?.id,
        }),
      );
      expect(await dbError(sandboxNoSeconds)).toMatch(/cost_entries_kind_shape/);
      const modelNoPrice = withCompany(app, a.companyId, (tx) =>
        tx.insert(costEntries).values({ ...base, model: 'claude-sonnet-5-5' }),
      );
      expect(await dbError(modelNoPrice)).toMatch(/cost_entries_kind_shape/);
      await withCompany(app, a.companyId, (tx) =>
        tx.insert(costEntries).values({
          ...base,
          kind: 'sandbox',
          model: 'code_execution',
          sandboxPriceId: price?.id,
          sandboxSeconds: 300,
        }),
      );
    });

    it('still accepts the previous release insert (no kind column, price_id set)', async () => {
      await withCompany(app, a.companyId, (tx) =>
        tx.execute(sql`
          insert into cost_entries (company_id, worker_id, task_id, provider, model, price_id,
            input_tokens, output_tokens, cache_read_tokens, cache_write_tokens,
            vnd_per_usd, multiplier_permille, real_cost_microvnd, charge_microvnd)
          values (${a.companyId}, ${a.workerId}, ${a.taskId}, 'anthropic', 'claude-sonnet-5-5',
            ${modelPriceId}, 10, 20, 0, 0, 26000, 1300, 1, 1)`),
      );
      const rows = await withCompany(app, a.companyId, (tx) =>
        tx
          .select({ kind: costEntries.kind })
          .from(costEntries)
          .where(eq(costEntries.taskId, a.taskId)),
      );
      expect(rows).toEqual([{ kind: 'model' }]);
    });

    it('dw_app cannot delete a run', async () => {
      const run = await trial(await seed('sr-d'));
      expect(
        await dbError(
          withCompany(app, run.companyId, (tx) =>
            tx.delete(skillRuns).where(eq(skillRuns.id, run.id)),
          ),
        ),
      ).toMatch(/permission denied/);
    });
  });

  describe('helpers', () => {
    it('finishes a run once and finds the succeeded trial at the current scan only', async () => {
      const f = await seed('sr-e');
      const run = await trial(f, 1);
      const end = {
        status: 'succeeded' as const,
        chargeMicroVnd: 140_830_000n,
        cleanupPending: false,
      };
      expect(await withCompany(app, f.companyId, (tx) => finishSkillRun(tx, run.id, end))).toBe(
        true,
      );
      expect(await withCompany(app, f.companyId, (tx) => finishSkillRun(tx, run.id, end))).toBe(
        false,
      );
      expect(await withCompany(app, f.companyId, (tx) => succeededTrialAt(tx, f.reviewId, 1))).toBe(
        run.id,
      );
      expect(
        await withCompany(app, f.companyId, (tx) => succeededTrialAt(tx, f.reviewId, 2)),
      ).toBeNull();
    });

    it('script views are keyed by scan revision', async () => {
      const f = await seed('sr-f');
      await withCompany(app, f.companyId, (tx) =>
        recordScriptView(tx, {
          reviewId: f.reviewId,
          memberId: f.ownerMemberId,
          path: 'scripts/tinh.py',
          scanRevision: 1,
        }),
      );
      const at = (rev: number) =>
        withCompany(app, f.companyId, (tx) => viewedScripts(tx, f.reviewId, f.ownerMemberId, rev));
      expect(await at(1)).toEqual(['scripts/tinh.py']);
      expect(await at(2)).toEqual([]);
    });

    it('purging a review removes fake files and trial file contents, keeps the runs', async () => {
      const f = await seed('sr-g');
      const run = await trial(f);
      const fileId = await withCompany(app, f.companyId, async (tx) => {
        await putTrialFile(tx, {
          reviewId: f.reviewId,
          filename: 'gia.csv',
          mediaType: 'text/csv',
          content: Buffer.from('1'),
          memberId: f.ownerMemberId,
        });
        return addSkillRunFile(tx, {
          runId: run.id,
          direction: 'out',
          filename: 'bao-gia.pdf',
          mediaType: 'application/pdf',
          content: Buffer.from('%PDF'),
        });
      });
      await withCompany(app, f.companyId, (tx) => purgeReviewTrialData(tx, f.reviewId));
      await withCompany(app, f.companyId, async (tx) => {
        expect(await trialFilesOf(tx, f.reviewId)).toEqual([]);
        expect(await skillRunFileContent(tx, run.id, fileId)).toBeNull();
        expect(await tx.select().from(skillRuns).where(eq(skillRuns.id, run.id))).toHaveLength(1);
      });
    });

    it('staleSkillRuns lists old running runs of every company', async () => {
      const f = await seed('sr-h');
      const run = await trial(f);
      const later = await staleSkillRuns(app, new Date(Date.now() + 60_000));
      expect(later).toContainEqual({ companyId: f.companyId, runId: run.id });
      const earlier = await staleSkillRuns(app, new Date(Date.now() - 60 * 60_000));
      expect(earlier.map((r) => r.runId)).not.toContain(run.id);
    });
  });
});
