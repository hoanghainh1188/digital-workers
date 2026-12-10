import { addSkillRunFile, finishSkillRun, insertSkillRun, withCompany } from '@dw/db';
import { addSkill, addSkillVersion, addWorker } from '@dw/db/testing/fixtures';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { auditEventsOf, type Harness, makeApp, startHarness } from './support/harness.ts';
import {
  addPerson,
  call,
  createDepartment,
  type OrgTenant,
  type Person,
  seedOrg,
  sqlIn,
} from './support/org.ts';

/** GET /api/workers/:id/tasks (change add-skill-scripts-ui task 4.2, spec task-log). */

type App = ReturnType<typeof makeApp>;

const TASK_KEYS = [
  'chargeVnd',
  'createdAt',
  'finishedAt',
  'id',
  'requestedBy',
  'scriptRuns',
  'skill',
  'source',
  'startedAt',
  'status',
  'steps',
  'stopReason',
];
const RUN_KEYS = [
  'chargeMicroVnd',
  'durationMs',
  'errorCode',
  'files',
  'id',
  'script',
  'skillName',
  'status',
];
const FILE_KEYS = ['direction', 'filename', 'id', 'purged', 'size'];

interface TaskJson {
  readonly id: string;
  readonly [key: string]: unknown;
}
interface PageJson {
  readonly tasks: readonly TaskJson[];
  readonly nextCursor: string | null;
}

describe('task log API (task 4.2)', () => {
  let harness: Harness;
  let t: App;
  let a: OrgTenant;
  let b: OrgTenant;
  let otherManager: Person;
  let workerId: string;
  let scriptTaskId: string;
  let runId: string;
  let bRunId: string;
  let bWorkerId: string;

  const tenantOf = (org: OrgTenant) => ({
    companyId: org.companyId,
    companyName: 'A',
    departmentId: org.departmentId,
    ownerMemberId: org.owner.memberId,
  });
  const url = (id: string, cursor?: string) =>
    `/api/workers/${id}/tasks${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''}`;

  async function insertTask(org: OrgTenant, worker: string, values: string, params: unknown[]) {
    const [row] = await sqlIn(
      harness,
      org.companyId,
      `insert into tasks (company_id, worker_id, ${values}) returning id`,
      [org.companyId, worker, ...params],
    );
    return String(row?.id);
  }

  /** A Task of `org`'s worker that ran one script: input file kept, output purged or kept. */
  async function scriptTask(org: OrgTenant, worker: string, purged: boolean) {
    const tenant = tenantOf(org);
    const skillId = await addSkill(harness.database, tenant, `phieu-${Date.now()}-${purged}`);
    const versionId = await addSkillVersion(harness.database, tenant, skillId, {
      number: 1,
      description: 'Lập phiếu',
      files: { 'SKILL.md': '# Phiếu', 'scripts/tao_phieu.py': 'print(1)\n' },
      approve: true,
      scripts: true,
      scriptReviewed: true,
    });
    const taskId = await insertTask(
      org,
      worker,
      `source, status, requested_by_member_id, started_at, finished_at, steps, charge_vnd, skill_id)
       values ($1, $2, 'telegram', 'succeeded', $3, now(), now(), 7, 3110, $4`,
      [org.member.memberId, skillId],
    );
    const run = await withCompany(harness.database, org.companyId, async (tx) => {
      const inserted = await insertSkillRun(tx, {
        skillId,
        skillVersionId: versionId,
        script: 'scripts/tao_phieu.py',
        workerId: worker,
        taskId,
        request: 'Lập phiếu cho đơn DH-1042 của chị Lan',
      });
      await addSkillRunFile(tx, {
        runId: inserted.id,
        direction: 'in',
        filename: 'don-hang.xlsx',
        mediaType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        content: Buffer.from('PK\x03\x04'),
      });
      await addSkillRunFile(tx, {
        runId: inserted.id,
        direction: 'out',
        filename: 'phieu-DH-1042.pdf',
        mediaType: 'application/pdf',
        content: Buffer.from('%PDF-1.4'),
      });
      await finishSkillRun(tx, inserted.id, {
        status: 'succeeded',
        logTail: 'Khách: chị Lan, 0901 234 567',
        chargeMicroVnd: 1_260_000_000n,
        cleanupPending: false,
      });
      return inserted;
    });
    if (purged) {
      await sqlIn(
        harness,
        org.companyId,
        `update skill_run_files set content = null, purged_at = now()
         where company_id = $1 and run_id = $2`,
        [org.companyId, run.id],
      );
    }
    return { taskId, runId: run.id };
  }

  beforeAll(async () => {
    harness = await startHarness();
    t = makeApp(harness);
    a = await seedOrg(t, harness, 'Công ty A');
    b = await seedOrg(t, harness, 'Công ty B');
    const kho = await createDepartment(t.app, a.owner.cookie, 'Kho');
    otherManager = await addPerson(t, harness, a.companyId, 'manager', kho, 'Đỗ Hải');
    workerId = await addWorker(harness.database, tenantOf(a));

    // 45 finished Tasks over 5 minutes (many share a created_at), one stopped, one collecting.
    await sqlIn(
      harness,
      a.companyId,
      `insert into tasks (company_id, worker_id, source, status, finished_at, created_at)
       select $1, $2, 'web', 'succeeded', now(), date_trunc('minute', now()) - (g % 5) * interval '1 minute'
       from generate_series(1, 43) g`,
      [a.companyId, workerId],
    );
    await insertTask(
      a,
      workerId,
      `source, status, stop_reason, finished_at) values ($1, $2, 'schedule', 'stopped', 'max_charge', now()`,
      [],
    );
    await insertTask(a, workerId, `source, status) values ($1, $2, 'web', 'collecting'`, []);
    ({ taskId: scriptTaskId, runId } = await scriptTask(a, workerId, true));

    bWorkerId = await addWorker(harness.database, tenantOf(b));
    ({ runId: bRunId } = await scriptTask(b, bWorkerId, false));
  });

  afterAll(async () => {
    await t?.app.close();
    await harness?.stop();
  });

  async function allPages(cookie: string): Promise<TaskJson[]> {
    const seen: TaskJson[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 5; page += 1) {
      const res = await call(t.app, 'GET', url(workerId, cursor), cookie);
      expect(res.statusCode).toBe(200);
      const body = res.json() as PageJson;
      seen.push(...body.tasks);
      if (!body.nextCursor) return seen;
      cursor = body.nextCursor;
    }
    throw new Error('more pages than expected');
  }

  it('45 Tasks over 3 pages of 20: newest first, no duplicate, none missing, no collecting', async () => {
    const first = (await call(t.app, 'GET', url(workerId), a.owner.cookie)).json() as PageJson;
    expect(first.tasks).toHaveLength(20);
    const all = await allPages(a.owner.cookie);
    expect(all).toHaveLength(45);
    expect(new Set(all.map((task) => task.id)).size).toBe(45);
    expect(all.some((task) => task.status === 'collecting')).toBe(false);
    const times = all.map((task) => Date.parse(String(task.createdAt)));
    expect([...times].sort((x, y) => y - x)).toEqual(times);
  });

  it('the script Task: run, files, purged output, requester and skill; no content anywhere', async () => {
    const all = await allPages(a.admin.cookie);
    const task = all.find((row) => row.id === scriptTaskId);
    expect(task).toBeDefined();
    expect(Object.keys(task ?? {}).sort()).toEqual(TASK_KEYS);
    expect(task).toMatchObject({
      source: 'telegram',
      status: 'succeeded',
      steps: 7,
      chargeVnd: 3110,
      requestedBy: { id: a.member.memberId, name: a.member.name },
    });
    const runs = task?.scriptRuns as Array<Record<string, unknown>>;
    expect(runs).toHaveLength(1);
    expect(Object.keys(runs[0] ?? {}).sort()).toEqual(RUN_KEYS);
    expect(runs[0]).toMatchObject({
      id: runId,
      script: 'scripts/tao_phieu.py',
      status: 'succeeded',
      chargeMicroVnd: '1260000000',
    });
    const files = runs[0]?.files as Array<Record<string, unknown>>;
    expect(files.map((file) => Object.keys(file).sort())).toEqual([FILE_KEYS, FILE_KEYS]);
    expect(files).toEqual([
      expect.objectContaining({ direction: 'in', filename: 'don-hang.xlsx', purged: true }),
      expect.objectContaining({ direction: 'out', filename: 'phieu-DH-1042.pdf', purged: true }),
    ]);
    const text = JSON.stringify(all);
    expect(text).not.toContain('chị Lan');
    expect(text).not.toContain('0901');
    expect(text).not.toContain(bRunId);
  });

  it('a stopped Task carries its stop reason code', async () => {
    const all = await allPages(a.owner.cookie);
    expect(all.find((task) => task.status === 'stopped')).toMatchObject({
      source: 'schedule',
      stopReason: 'max_charge',
      requestedBy: null,
      scriptRuns: [],
    });
  });

  it("the worker's department manager reads it", async () => {
    const res = await call(t.app, 'GET', url(workerId), a.manager.cookie);
    expect(res.statusCode).toBe(200);
  });

  it('a Member and another department’s manager → 403 with an access.denied AuditEvent', async () => {
    for (const person of [a.member, otherManager]) {
      const before = (await auditEventsOf(harness, a.companyId)).length;
      const res = await call(t.app, 'GET', url(workerId), person.cookie);
      expect(res.statusCode, person.name).toBe(403);
      const audits = await auditEventsOf(harness, a.companyId);
      expect(audits.length).toBe(before + 1);
      expect(audits.at(-1)).toMatchObject({
        action: 'access.denied',
        actor_member_id: person.memberId,
        target_type: 'worker',
        target_id: workerId,
      });
    }
  });

  it("company B's Owner → 404 for company A's worker, and A's Owner → 404 for B's", async () => {
    expect((await call(t.app, 'GET', url(workerId), b.owner.cookie)).statusCode).toBe(404);
    expect((await call(t.app, 'GET', url(bWorkerId), a.owner.cookie)).statusCode).toBe(404);
  });

  it('a broken cursor → 400; a malformed worker id → 404', async () => {
    const bad = await call(t.app, 'GET', url(workerId, 'not-a-cursor'), a.owner.cookie);
    expect(bad.statusCode).toBe(400);
    expect((await call(t.app, 'GET', url('nope'), a.owner.cookie)).statusCode).toBe(404);
  });
});
