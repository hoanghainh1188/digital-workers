import { addSkillRunFile, insertReview, insertSkillRun, withCompany } from '@dw/db';
import { addSkill, addSkillVersion, addWorker } from '@dw/db/testing/fixtures';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Harness, makeApp, startHarness } from './support/harness.ts';
import {
  addPerson,
  call,
  createDepartment,
  type OrgTenant,
  type Person,
  seedOrg,
  sqlIn,
} from './support/org.ts';

/** GET /api/skill-runs/:id/files/:fileId (change add-skill-scripts task 5.3, D8). */

type App = ReturnType<typeof makeApp>;

interface RunFixture {
  readonly runId: string;
  readonly fileId: string;
  readonly url: string;
}

describe('skill run files (task 5.3)', () => {
  let harness: Harness;
  let t: App;
  let a: OrgTenant;
  let b: OrgTenant;
  let otherMember: Person;
  let otherManager: Person;
  let task: RunFixture;
  let trial: RunFixture & { reviewId: string };

  const tenantOf = (org: OrgTenant) => ({
    companyId: org.companyId,
    companyName: 'A',
    departmentId: org.departmentId,
    ownerMemberId: org.owner.memberId,
  });

  async function skillOf(org: OrgTenant, reviewed = true) {
    const tenant = tenantOf(org);
    const skillId = await addSkill(harness.database, tenant, `phieu-${Date.now()}`);
    const versionId = await addSkillVersion(harness.database, tenant, skillId, {
      number: 1,
      description: 'Lập phiếu',
      files: { 'SKILL.md': '# Phiếu', 'scripts/phieu.py': 'print(1)\n' },
      approve: reviewed,
      scripts: true,
      scriptReviewed: reviewed,
    });
    return { skillId, versionId };
  }

  /** A Task run of `org`'s worker, assigned by `assigner`, with one output file. */
  async function taskRun(org: OrgTenant, assigner: Person): Promise<RunFixture> {
    const workerId = await addWorker(harness.database, tenantOf(org));
    const { skillId, versionId } = await skillOf(org);
    const [row] = await sqlIn(
      harness,
      org.companyId,
      `insert into tasks (company_id, worker_id, source, status, requested_by_member_id, finished_at)
       values ($1, $2, 'web', 'succeeded', $3, now()) returning id`,
      [org.companyId, workerId, assigner.memberId],
    );
    return withCompany(harness.database, org.companyId, async (tx) => {
      const run = await insertSkillRun(tx, {
        skillId,
        skillVersionId: versionId,
        script: 'scripts/phieu.py',
        workerId,
        taskId: String(row?.id),
      });
      const fileId = await addSkillRunFile(tx, {
        runId: run.id,
        direction: 'out',
        filename: 'Phiếu nhập.csv',
        mediaType: 'text/csv',
        content: Buffer.from('a,b\n1,2\n'),
      });
      return { runId: run.id, fileId, url: `/api/skill-runs/${run.id}/files/${fileId}` };
    });
  }

  beforeAll(async () => {
    harness = await startHarness();
    t = makeApp(harness);
    a = await seedOrg(t, harness, 'Công ty A');
    b = await seedOrg(t, harness, 'Công ty B');
    otherMember = await addPerson(t, harness, a.companyId, 'member', a.departmentId, 'Phạm Thu');
    const kho = await createDepartment(t.app, a.owner.cookie, 'Kho');
    otherManager = await addPerson(t, harness, a.companyId, 'manager', kho, 'Đỗ Hải');
    task = await taskRun(a, a.member);

    // A version still waiting for its review.
    const { skillId, versionId } = await skillOf(a, false);
    trial = await withCompany(harness.database, a.companyId, async (tx) => {
      const review = await insertReview(tx, {
        kind: 'skill_version',
        skillId,
        skillVersionId: versionId,
        scannerVersion: 2,
        findings: [],
        risk: 'high',
        requestedByMemberId: a.member.memberId,
      });
      const run = await insertSkillRun(tx, {
        skillId,
        skillVersionId: versionId,
        script: 'scripts/phieu.py',
        reviewId: review.id,
        startedByMemberId: a.owner.memberId,
        scanRevision: 1,
      });
      const fileId = await addSkillRunFile(tx, {
        runId: run.id,
        direction: 'out',
        filename: 'ket-qua.html',
        mediaType: 'text/html',
        content: Buffer.from('<script>alert(1)</script>'),
      });
      return {
        runId: run.id,
        fileId,
        reviewId: review.id,
        url: `/api/skill-runs/${run.id}/files/${fileId}`,
      };
    });
  });

  afterAll(async () => {
    await t?.app.close();
    await harness?.stop();
  });

  it('assigner, Owner, Admin, manager of the worker’s department → 200 attachment, nosniff', async () => {
    for (const person of [a.member, a.owner, a.admin, a.manager]) {
      const res = await call(t.app, 'GET', task.url, person.cookie);
      expect(res.statusCode, person.name).toBe(200);
      expect(res.headers['content-disposition']).toMatch(/^attachment; /);
      expect(res.headers['content-disposition']).toContain("filename*=UTF-8''Phi%E1%BA%BFu");
      expect(res.headers['x-content-type-options']).toBe('nosniff');
      expect(res.headers['content-type']).toContain('text/csv');
      expect(res.body).toBe('a,b\n1,2\n');
    }
  });

  it('another member, a manager of another department, another company → 404', async () => {
    for (const cookie of [otherMember.cookie, otherManager.cookie, b.owner.cookie]) {
      expect((await call(t.app, 'GET', task.url, cookie)).statusCode).toBe(404);
    }
    // Right run, file of another run; malformed ids.
    const other = await taskRun(a, a.member);
    for (const url of [
      `/api/skill-runs/${task.runId}/files/${other.fileId}`,
      `/api/skill-runs/x/files/${task.fileId}`,
    ]) {
      expect((await call(t.app, 'GET', url, a.owner.cookie)).statusCode).toBe(404);
    }
    // Company B's own run is not reachable by company A either.
    const theirs = await taskRun(b, b.member);
    expect((await call(t.app, 'GET', theirs.url, a.owner.cookie)).statusCode).toBe(404);
  });

  it('trial run file: whoever can see the Review downloads it, as an opaque file', async () => {
    for (const person of [a.owner, a.admin, a.member]) {
      const res = await call(t.app, 'GET', trial.url, person.cookie);
      expect(res.statusCode, person.name).toBe(200);
      expect(res.headers['content-type']).toBe('application/octet-stream');
      expect(res.headers['content-disposition']).toMatch(/^attachment; /);
    }
    expect((await call(t.app, 'GET', trial.url, otherMember.cookie)).statusCode).toBe(404);
  });

  it('purged file → 404 "file đã quá 90 ngày"', async () => {
    const old = await taskRun(a, a.member);
    await sqlIn(
      harness,
      a.companyId,
      'update skill_run_files set content = null, purged_at = now() where id = $1',
      [old.fileId],
    );
    const res = await call(t.app, 'GET', old.url, a.member.cookie);
    expect(res.statusCode).toBe(404);
    expect(res.json().error).toMatchObject({ code: 'file_expired' });
    expect(res.json().error.message).toContain('file đã quá 90 ngày');
  });
});
