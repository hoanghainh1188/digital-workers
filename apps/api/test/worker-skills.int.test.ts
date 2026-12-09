import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  auditEventsOf,
  type Harness,
  makeApp,
  startHarness,
  type TestApp,
} from './support/harness.ts';
import { call, seedOrg, sqlIn } from './support/org.ts';
import { approveFully, reviewDetail, throughReview } from './support/reviews.ts';
import { approvedSkill, assign, createSkill, raw, skillMd, skillName } from './support/skills.ts';
import { addAccounting, transition, type WorkerTenant, workerIn } from './support/workers.ts';

describe('worker skills (spec worker-skills)', () => {
  let harness: Harness;
  let t: TestApp;
  let a: WorkerTenant;
  let b: WorkerTenant;

  const audits = async (companyId: string, action: string) =>
    (await auditEventsOf(harness, companyId)).filter((event) => event.action === action);
  const rowsOf = (companyId: string, workerId: string) =>
    sqlIn(harness, companyId, 'select skill_id, status from worker_skills where worker_id = $1', [
      workerId,
    ]);
  const list = async (cookie: string, workerId: string) =>
    (await call(t.app, 'GET', `/api/workers/${workerId}/skills`, cookie)).json();
  const decide = (
    cookie: string,
    workerId: string,
    skillId: string,
    decision: 'approve' | 'reject',
  ) => call(t.app, 'POST', `/api/workers/${workerId}/skills/${skillId}/${decision}`, cookie);

  beforeAll(async () => {
    harness = await startHarness();
    t = makeApp(harness);
    a = await addAccounting(t, harness, await seedOrg(t, harness, 'Gốm An Phú'));
    b = await addAccounting(t, harness, await seedOrg(t, harness, 'Công ty B'));
  });

  afterAll(async () => {
    await t?.app.close();
    await harness?.stop();
  });

  describe('Chỉ giao kỹ năng đã duyệt (6.1)', () => {
    it('kỹ năng chỉ có bản nháp → 409 SKILL_NOT_APPROVED; lưu trữ → 409 SKILL_ARCHIVED', async () => {
      const worker = await workerIn(t, a, 'probation');
      const draft = await createSkill(t.app, a.owner.cookie, skillMd(skillName()));
      const res = await assign(t.app, a.admin.cookie, worker, draft);
      expect(res.statusCode).toBe(409);
      expect(res.json().error.code).toBe('SKILL_NOT_APPROVED');
      const old = await approvedSkill(t.app, a.owner.cookie);
      await call(t.app, 'POST', `/api/skills/${old.id}/archive`, a.owner.cookie);
      expect((await assign(t.app, a.admin.cookie, worker, old.id)).json().error.code).toBe(
        'SKILL_ARCHIVED',
      );
      expect(await rowsOf(a.companyId, worker)).toEqual([]);
    });

    it('worker Nghỉ việc → 409; giao hai lần → 409 ALREADY_ASSIGNED', async () => {
      const skill = await approvedSkill(t.app, a.owner.cookie);
      const gone = await workerIn(t, a, 'offboarded');
      expect((await assign(t.app, a.admin.cookie, gone, skill.id)).json().error.code).toBe(
        'WORKER_OFFBOARDED',
      );
      const worker = await workerIn(t, a, 'draft');
      expect((await assign(t.app, a.admin.cookie, worker, skill.id)).statusCode).toBe(201);
      expect((await assign(t.app, a.admin.cookie, worker, skill.id)).json().error.code).toBe(
        'ALREADY_ASSIGNED',
      );
    });

    it('cùng luật ở hai nơi: Trưởng phòng giao cho worker Chính thức hai lần → một yêu cầu chờ duyệt', async () => {
      const skill = await approvedSkill(t.app, a.owner.cookie);
      const worker = await workerIn(t, a, 'active');
      const first = await assign(t.app, a.manager.cookie, worker, skill.id);
      // A request that waits for its review (change 11 D7).
      expect(first.statusCode).toBe(202);
      expect(first.json()).toMatchObject({ status: 'pending', reviewId: expect.any(String) });
      expect((await assign(t.app, a.manager.cookie, worker, skill.id)).statusCode).toBe(409);
      expect(await rowsOf(a.companyId, worker)).toEqual([
        { skill_id: skill.id, status: 'pending' },
      ]);
      expect((await audits(a.companyId, 'worker_skill.requested')).at(-1)).toMatchObject({
        target_type: 'worker_skill',
        target_id: `${worker}:${skill.id}`,
      });
    });
  });

  describe('Ai được giao, Nháp / Thử việc, Chính thức (6.1)', () => {
    it('Nhân viên giao → 403 + access.denied; Trưởng phòng giao cho phòng khác → 403', async () => {
      const skill = await approvedSkill(t.app, a.owner.cookie);
      const worker = await workerIn(t, a, 'probation');
      const before = (await audits(a.companyId, 'access.denied')).length;
      expect((await assign(t.app, a.member.cookie, worker, skill.id)).statusCode).toBe(403);
      expect((await audits(a.companyId, 'access.denied')).length).toBe(before + 1);
      const accounting = await workerIn(t, a, 'probation', a.accountingId);
      expect((await assign(t.app, a.manager.cookie, accounting, skill.id)).statusCode).toBe(403);
      expect(await rowsOf(a.companyId, accounting)).toEqual([]);
    });

    it('Trưởng phòng giao kỹ năng không script cho worker Thử việc phòng mình → dùng ngay', async () => {
      const skill = await approvedSkill(t.app, a.owner.cookie, {
        name: skillName('tom-tat-email'),
      });
      const worker = await workerIn(t, a, 'probation');
      const res = await assign(t.app, a.manager.cookie, worker, skill.id);
      expect(res.json()).toEqual({ status: 'active' });
      expect((await audits(a.companyId, 'worker_skill.assigned')).at(-1)?.target_id).toBe(
        `${worker}:${skill.id}`,
      );
    });

    it('Admin giao cho worker Chính thức → dùng ngay; Trưởng phòng → chờ duyệt, Owner duyệt → đang dùng', async () => {
      const skill = await approvedSkill(t.app, a.owner.cookie);
      const other = await approvedSkill(t.app, a.owner.cookie);
      const worker = await workerIn(t, a, 'active');
      expect((await assign(t.app, a.admin.cookie, worker, skill.id)).json().status).toBe('active');
      expect((await assign(t.app, a.manager.cookie, worker, other.id)).json().status).toBe(
        'pending',
      );
      const view = await list(a.owner.cookie, worker);
      expect(
        view.skills.map((s: { skillId: string; status: string; currentNumber: number }) => [
          s.skillId,
          s.status,
          s.currentNumber,
        ]),
      ).toEqual(
        expect.arrayContaining([
          [skill.id, 'active', 1],
          [other.id, 'pending', 1],
        ]),
      );
      expect(view.canApprove).toBe(true);
      const detail = (await call(t.app, 'GET', `/api/skills/${other.id}`, a.owner.cookie)).json();
      expect(detail.holders).toEqual([
        expect.objectContaining({ workerId: worker, status: 'pending' }),
      ]);
      expect((await decide(a.owner.cookie, worker, other.id, 'approve')).json()).toEqual({
        status: 'active',
      });
      expect((await audits(a.companyId, 'worker_skill.approved')).at(-1)).toMatchObject({
        actor_member_id: a.owner.memberId,
        target_id: `${worker}:${other.id}`,
      });
    });
  });

  describe('Kỹ năng có script (6.2, 6.3)', () => {
    // Change add-skill-scripts D12 replaces the old "→ 409 SKILL_NEEDS_REVIEW" test.
    it('có scripts/ → rủi ro cao; giao cho worker Chính thức / Tạm nghỉ → 202 + Review mức cao, kể cả Owner', async () => {
      const skill = await approvedSkill(t.app, a.owner.cookie, { scripts: true });
      const detail = (await call(t.app, 'GET', `/api/skills/${skill.id}`, a.owner.cookie)).json();
      expect(detail).toMatchObject({ risk: 'high', hasScripts: true });
      for (const status of ['active', 'suspended'] as const) {
        const worker = await workerIn(t, a, status);
        const res = await assign(t.app, a.owner.cookie, worker, skill.id);
        expect(res.statusCode).toBe(202);
        expect(res.json()).toMatchObject({ risk: 'high', status: 'pending' });
        expect(await rowsOf(a.companyId, worker)).toEqual([
          { skill_id: skill.id, status: 'pending' },
        ]);
        // Version script-reviewed already: no script conditions on this review.
        const review = await reviewDetail(t.app, a.owner.cookie, res.json().reviewId);
        expect(review.kind).toBe('skill_assignment');
        expect(review.script?.required ?? false).toBe(false);
        expect((await approveFully(t.app, a.owner.cookie, res.json().reviewId)).statusCode).toBe(
          200,
        );
        expect(await rowsOf(a.companyId, worker)).toEqual([
          { skill_id: skill.id, status: 'active' },
        ]);
      }
      const probation = await workerIn(t, a, 'probation');
      expect((await assign(t.app, a.admin.cookie, probation, skill.id)).json().status).toBe(
        'pending',
      );
      expect((await decide(a.owner.cookie, probation, skill.id, 'approve')).json().status).toBe(
        'active',
      );
    });

    it('version có script duyệt từ trước change 15 → Review có điều kiện script, worker chưa dùng', async () => {
      const skill = await approvedSkill(t.app, a.owner.cookie, { scripts: true });
      await sqlIn(
        harness,
        a.companyId,
        'update skill_versions set script_reviewed_at = null, script_review_id = null where skill_id = $1',
        [skill.id],
      );
      const worker = await workerIn(t, a, 'active');
      const res = await assign(t.app, a.admin.cookie, worker, skill.id);
      expect(res.statusCode).toBe(202);
      const review = await reviewDetail(t.app, a.admin.cookie, res.json().reviewId);
      expect(review.script).toMatchObject({ required: true });
      expect(await rowsOf(a.companyId, worker)).toEqual([
        { skill_id: skill.id, status: 'pending' },
      ]);
    });

    it('giao kỹ năng có script cho worker công ty khác → 404, không có yêu cầu hay Review', async () => {
      const skill = await approvedSkill(t.app, a.owner.cookie, { scripts: true });
      const theirs = await workerIn(t, b, 'active');
      const before = await sqlIn(harness, a.companyId, 'select count(*)::int as n from reviews');
      const res = await assign(t.app, a.admin.cookie, theirs, skill.id);
      expect(res.statusCode).toBe(404);
      expect(await sqlIn(harness, a.companyId, 'select count(*)::int as n from reviews')).toEqual(
        before,
      );
      expect(await rowsOf(b.companyId, theirs)).toEqual([]);
    });

    it('worker Thử việc lên Chính thức → chỉ kỹ năng script chưa kiểm duyệt script Tạm khoá', async () => {
      const reviewed = await approvedSkill(t.app, a.owner.cookie, { scripts: true });
      const legacy = await approvedSkill(t.app, a.owner.cookie, { scripts: true });
      await sqlIn(
        harness,
        a.companyId,
        'update skill_versions set script_reviewed_at = null, script_review_id = null where skill_id = $1',
        [legacy.id],
      );
      const plain = await approvedSkill(t.app, a.owner.cookie);
      const worker = await workerIn(t, a, 'probation');
      for (const skill of [reviewed, legacy]) {
        await assign(t.app, a.owner.cookie, worker, skill.id);
        await decide(a.owner.cookie, worker, skill.id, 'approve');
      }
      await assign(t.app, a.owner.cookie, worker, plain.id);
      // A script skill that stays in effect weighs on the promotion: a full (high) review.
      expect(
        await throughReview(t.app, a.owner.cookie, () =>
          transition(t.app, a.owner.cookie, worker, 'activate', 'probation'),
        ),
      ).toBe(200);
      const rows = Object.fromEntries(
        (await rowsOf(a.companyId, worker)).map((r) => [r.skill_id, r.status]),
      );
      expect(rows).toEqual({
        [reviewed.id]: 'active',
        [legacy.id]: 'suspended',
        [plain.id]: 'active',
      });
      expect((await audits(a.companyId, 'worker_skill.suspended')).at(-1)?.target_id).toBe(
        `${worker}:${legacy.id}`,
      );
      const view = await list(a.owner.cookie, worker);
      expect(view.skills.find((s: { skillId: string }) => s.skillId === legacy.id).status).toBe(
        'suspended',
      );
    });

    // Change add-skill-scripts D12 replaces #115 here: an approved script version is script-reviewed.
    it('duyệt version thêm scripts/ (đủ điều kiện script) → worker Chính thức và Thử việc đều dùng version mới', async () => {
      const skill = await approvedSkill(t.app, a.owner.cookie);
      const active = await workerIn(t, a, 'active');
      const probation = await workerIn(t, a, 'probation');
      await assign(t.app, a.owner.cookie, active, skill.id);
      await assign(t.app, a.owner.cookie, probation, skill.id);
      const added = await raw(
        t.app,
        'PUT',
        `/api/skills/${skill.id}/draft/files/scripts/x.py`,
        a.owner.cookie,
        Buffer.from('x=1'),
        'application/octet-stream',
      );
      expect(added.statusCode).toBe(200);
      const { revision } = added.json();
      expect(
        (
          await call(t.app, 'POST', `/api/skills/${skill.id}/draft/submit`, a.owner.cookie, {
            revision,
            proposedRisk: 'high',
          })
        ).statusCode,
      ).toBe(200);
      // A script version is high: approved through its review (change 11 D6).
      expect(
        await throughReview(t.app, a.owner.cookie, () =>
          call(t.app, 'POST', `/api/skills/${skill.id}/versions/2/approve`, a.owner.cookie, {
            risk: 'high',
          }),
        ),
      ).toBe(200);
      expect(await rowsOf(a.companyId, active)).toEqual([{ skill_id: skill.id, status: 'active' }]);
      const [version] = await sqlIn(
        harness,
        a.companyId,
        'select script_reviewed_at is not null as reviewed from skill_versions where skill_id = $1 and number = 2',
        [skill.id],
      );
      expect(version).toEqual({ reviewed: true });
      expect(await rowsOf(a.companyId, probation)).toEqual([
        { skill_id: skill.id, status: 'active' },
      ]);
    });
  });

  describe('Duyệt, từ chối, gỡ (6.1, 6.2)', () => {
    it('Trưởng phòng tự duyệt yêu cầu → 403, vẫn chờ; Owner từ chối → xoá yêu cầu, AuditEvent', async () => {
      const skill = await approvedSkill(t.app, a.owner.cookie);
      const worker = await workerIn(t, a, 'active');
      await assign(t.app, a.manager.cookie, worker, skill.id);
      expect((await decide(a.manager.cookie, worker, skill.id, 'approve')).statusCode).toBe(403);
      expect(await rowsOf(a.companyId, worker)).toEqual([
        { skill_id: skill.id, status: 'pending' },
      ]);
      expect((await decide(a.owner.cookie, worker, skill.id, 'reject')).json()).toEqual({
        status: 'rejected',
      });
      expect(await rowsOf(a.companyId, worker)).toEqual([]);
      expect((await audits(a.companyId, 'worker_skill.rejected')).at(-1)?.actor_member_id).toBe(
        a.owner.memberId,
      );
    });

    it('Trưởng phòng gỡ kỹ năng khỏi worker phòng mình; Nhân viên gỡ → 403', async () => {
      const skill = await approvedSkill(t.app, a.owner.cookie);
      const worker = await workerIn(t, a, 'probation');
      await assign(t.app, a.manager.cookie, worker, skill.id);
      expect(
        (await raw(t.app, 'DELETE', `/api/workers/${worker}/skills/${skill.id}`, a.member.cookie))
          .statusCode,
      ).toBe(403);
      expect(await rowsOf(a.companyId, worker)).toHaveLength(1);
      expect(
        (await raw(t.app, 'DELETE', `/api/workers/${worker}/skills/${skill.id}`, a.manager.cookie))
          .statusCode,
      ).toBe(200);
      expect(await rowsOf(a.companyId, worker)).toEqual([]);
      expect((await audits(a.companyId, 'worker_skill.removed')).at(-1)?.target_id).toBe(
        `${worker}:${skill.id}`,
      );
    });

    it('Nhân viên xem tab Kỹ năng của worker phòng mình, không của phòng khác', async () => {
      const worker = await workerIn(t, a, 'probation');
      const res = await call(t.app, 'GET', `/api/workers/${worker}/skills`, a.member.cookie);
      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({ canAssign: false, canApprove: false });
      const accounting = await workerIn(t, a, 'probation', a.accountingId);
      expect(
        (await call(t.app, 'GET', `/api/workers/${accounting}/skills`, a.member.cookie)).statusCode,
      ).toBe(403);
    });
  });

  describe('Tách công ty (6.4)', () => {
    it('công ty A giao / gỡ / duyệt phần giao của worker hoặc kỹ năng công ty B → 404', async () => {
      const bSkill = await approvedSkill(t.app, b.owner.cookie);
      const bWorker = await workerIn(t, b, 'active');
      await assign(t.app, b.manager.cookie, bWorker, bSkill.id);
      const aSkill = await approvedSkill(t.app, a.owner.cookie);
      const aWorker = await workerIn(t, a, 'probation');
      const attempts = [
        assign(t.app, a.owner.cookie, bWorker, aSkill.id),
        assign(t.app, a.owner.cookie, aWorker, bSkill.id),
        raw(t.app, 'DELETE', `/api/workers/${bWorker}/skills/${bSkill.id}`, a.owner.cookie),
        decide(a.owner.cookie, bWorker, bSkill.id, 'approve'),
        decide(a.owner.cookie, bWorker, bSkill.id, 'reject'),
        call(t.app, 'GET', `/api/workers/${bWorker}/skills`, a.owner.cookie),
        assign(t.app, a.owner.cookie, randomUUID(), aSkill.id),
      ];
      for (const res of await Promise.all(attempts)) expect(res.statusCode).toBe(404);
      expect(await rowsOf(b.companyId, bWorker)).toEqual([
        { skill_id: bSkill.id, status: 'pending' },
      ]);
      expect(await rowsOf(a.companyId, aWorker)).toEqual([]);
      const detail = (await call(t.app, 'GET', `/api/skills/${aSkill.id}`, a.owner.cookie)).json();
      expect(detail.holders).toEqual([]);
    });
  });
});
