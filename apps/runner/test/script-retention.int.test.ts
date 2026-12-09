import { addSkillRunFile, type Database, insertReview, insertSkillRun, withCompany } from '@dw/db';
import { sql } from '@dw/db/drizzle';
import { createRecordingScheduleQueue } from '@dw/db/queue';
import {
  addSkill,
  addSkillVersion,
  addWorker,
  seedTenant,
  type TenantFixture,
} from '@dw/db/testing/fixtures';
import { createMemoryMailer } from '@dw/mail';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createScheduleJobs } from '../src/schedule-jobs.ts';
import { makeRuntime, memoryLogger, rows, startDatabase } from './support.ts';

/** Nightly clean-up of script files (change add-skill-scripts task 6.2, spec data-retention). */

interface Seeded {
  readonly tenant: TenantFixture;
  readonly oldRun: string;
  readonly freshRun: string;
  readonly reviewId: string;
  readonly trialRun: string;
}

describe('script file retention (task 6.2)', () => {
  let db: Awaited<ReturnType<typeof startDatabase>>;
  let app: Database;

  beforeAll(async () => {
    db = await startDatabase();
    app = db.app;
  }, 120_000);

  afterAll(async () => {
    await db?.stop();
  });

  async function seed(label: string): Promise<Seeded> {
    const tenant = await seedTenant(app, label);
    const workerId = await addWorker(app, tenant);
    const skillId = await addSkill(app, tenant, `phieu-${label}`);
    const versionId = await addSkillVersion(app, tenant, skillId, {
      number: 1,
      description: 'Lập phiếu',
      files: { 'SKILL.md': '# Phiếu', 'scripts/phieu.py': 'print(1)\n' },
      approve: false,
    });
    const [task] = await rows<{ id: string }>(
      app,
      tenant.companyId,
      `insert into tasks (company_id, worker_id, source, status, finished_at)
       values ($1, $2, 'web', 'succeeded', now()) returning id`,
      [tenant.companyId, workerId],
    );
    const taskId = task?.id ?? '';
    const run = async (
      age: string,
      extra: { workerId?: string; taskId?: string; reviewId?: string },
    ) =>
      withCompany(app, tenant.companyId, async (tx) => {
        const created = await insertSkillRun(tx, {
          skillId,
          skillVersionId: versionId,
          script: 'scripts/phieu.py',
          ...extra,
          ...(extra.reviewId ? { startedByMemberId: tenant.ownerMemberId, scanRevision: 1 } : {}),
        });
        for (const direction of ['in', 'out'] as const) {
          await addSkillRunFile(tx, {
            runId: created.id,
            direction,
            filename: `${direction}.csv`,
            mediaType: 'text/csv',
            content: Buffer.from('a,b\n'),
          });
        }
        await tx.execute(
          sql`update skill_runs set started_at = now() - ${age}::interval where id = ${created.id}`,
        );
        return created.id;
      });
    const oldRun = await run('91 days', { workerId, taskId });
    const freshRun = await run('1 day', { workerId, taskId });
    const reviewId = await withCompany(app, tenant.companyId, async (tx) => {
      const review = await insertReview(tx, {
        kind: 'skill_version',
        skillId,
        skillVersionId: versionId,
        scannerVersion: 2,
        findings: [],
        risk: 'high',
        requestedByMemberId: tenant.ownerMemberId,
      });
      return review.id;
    });
    for (const [name, age] of [
      ['cu.csv', '31 days'],
      ['moi.csv', '2 days'],
    ] as const) {
      await rows(
        app,
        tenant.companyId,
        `insert into review_trial_files (company_id, review_id, filename, media_type, size, content,
           uploaded_by_member_id, uploaded_at)
         values ($1, $2, $3, 'text/csv', 3, 'a,b'::bytea, $4, now() - $5::interval)`,
        [tenant.companyId, reviewId, name, tenant.ownerMemberId, age],
      );
    }
    const trialRun = await run('31 days', { reviewId });
    return { tenant, oldRun, freshRun, reviewId, trialRun };
  }

  const filesOf = (s: Seeded, runId: string) =>
    rows<{ filename: string; purged: boolean; size: number }>(
      app,
      s.tenant.companyId,
      `select filename, purged_at is not null as purged, size
         from skill_run_files where run_id = $1 order by filename`,
      [runId],
    );

  it('91-day files lose their content, yesterday’s stay; 31-day fake files go; both companies', async () => {
    const a = await seed('ret-a');
    const b = await seed('ret-b');
    const counts = async (s: Seeded) =>
      rows<{ runs: number; costs: number }>(
        app,
        s.tenant.companyId,
        `select (select count(*)::int from skill_runs) as runs,
                (select count(*)::int from cost_entries) as costs`,
      );
    const before = [await counts(a), await counts(b)];
    const rt = makeRuntime(app);
    const log = memoryLogger();
    const jobs = createScheduleJobs({
      database: app,
      queue: rt.queue,
      schedules: createRecordingScheduleQueue(),
      mailer: createMemoryMailer().mailer,
      webOrigin: 'https://app.dw.test',
      logger: log.logger,
      retentionBatch: 2,
    });
    await jobs.maintenance({ kind: 'retention' }, new Date());

    for (const s of [a, b]) {
      // Name and size stay, the content is gone.
      expect(await filesOf(s, s.oldRun)).toEqual([
        { filename: 'in.csv', purged: true, size: 4 },
        { filename: 'out.csv', purged: true, size: 4 },
      ]);
      expect((await filesOf(s, s.freshRun)).every((f) => !f.purged)).toBe(true);
      // The review is still pending; its old fake file and old trial outputs are gone.
      const fakes = await rows<{ filename: string }>(
        app,
        s.tenant.companyId,
        'select filename from review_trial_files where review_id = $1',
        [s.reviewId],
      );
      expect(fakes).toEqual([{ filename: 'moi.csv' }]);
      expect((await filesOf(s, s.trialRun)).every((f) => f.purged)).toBe(true);
      const [review] = await rows<{ status: string }>(
        app,
        s.tenant.companyId,
        'select status from reviews where id = $1',
        [s.reviewId],
      );
      expect(review?.status).toBe('pending');
    }
    // SkillRun and CostEntry rows stay.
    expect([await counts(a), await counts(b)]).toEqual(before);
    expect(log.text()).toContain('script file cleanup done');
  });
});
