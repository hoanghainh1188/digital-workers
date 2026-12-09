import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  auditEventsOf,
  autoFinishingTrials,
  type Harness,
  makeApp,
  startHarness,
} from './support/harness.ts';
import { call, type OrgTenant, seedOrg, sqlAsSuperuser, sqlIn } from './support/org.ts';
import { FULL_NOTE, passScriptConditions, reviewDetail } from './support/reviews.ts';
import { createSkill, detailOf, raw, skillMd, skillName, submit } from './support/skills.ts';

/**
 * Script conditions of reviews, script reading, fake files and trial runs through the API
 * (change add-skill-scripts tasks 4.2–4.4). The trial job is recorded; `autoFinishingTrials`
 * ends it as succeeded unless `hold` is set.
 */

type App = ReturnType<typeof makeApp>;

const NETWORK = 'import csv\nimport requests\nrequests.get("https://example.com")\n';
const SCRIPTS: Record<string, string> = {
  'scripts/a.py': 'import csv\nprint("a")\n',
  'scripts/b.py': 'import json\nprint("b")\n',
  'scripts/c.py': NETWORK,
};
const MB = 1024 * 1024;

describe('review scripts (spec reviews, skill-scripts)', () => {
  let harness: Harness;
  let t: App;
  let a: OrgTenant;
  let b: OrgTenant;

  beforeAll(async () => {
    harness = await startHarness();
    t = makeApp(harness);
    a = await seedOrg(t, harness, 'Công ty A');
    b = await seedOrg(t, harness, 'Công ty B');
  });

  afterAll(async () => {
    await t?.app.close();
    await harness?.stop();
  });

  async function putFile(cookie: string, id: string, path: string, body: string) {
    const { draftRevision } = await detailOf(t.app, cookie, id);
    const query = draftRevision === null ? '' : `?revision=${draftRevision}`;
    const res = await raw(
      t.app,
      'PUT',
      `/api/skills/${id}/draft/files/${path}${query}`,
      cookie,
      Buffer.from(body),
      'application/octet-stream',
    );
    if (res.statusCode !== 200) throw new Error(`file: ${res.statusCode} ${res.body}`);
  }

  /** A skill with 3 scripts sent for review by `cookie`; returns skill and review ids. */
  async function scriptReview(cookie = a.owner.cookie, scripts = SCRIPTS) {
    const id = await createSkill(t.app, cookie, skillMd(skillName('phieu')));
    for (const [path, body] of Object.entries(scripts)) await putFile(cookie, id, path, body);
    const sent = await submit(t.app, cookie, id, 'high');
    if (sent.statusCode !== 200) throw new Error(`submit: ${sent.statusCode} ${sent.body}`);
    return { skillId: id, reviewId: sent.json().reviewId as string };
  }

  const open = (cookie: string, reviewId: string, path: string) =>
    call(t.app, 'GET', `/api/reviews/${reviewId}/scripts/${path}`, cookie);
  const trial = (cookie: string, reviewId: string, body: Record<string, unknown>) =>
    call(t.app, 'POST', `/api/reviews/${reviewId}/trial-runs`, cookie, body);
  const putTrialFile = (cookie: string, reviewId: string, name: string, body: Buffer) =>
    raw(
      t.app,
      'PUT',
      `/api/reviews/${reviewId}/trial-files/${encodeURIComponent(name)}`,
      cookie,
      body,
      'application/octet-stream',
    );

  async function approveBody(cookie: string, reviewId: string) {
    const detail = await reviewDetail(t.app, cookie, reviewId);
    return {
      scanRevision: detail.scanRevision,
      note: FULL_NOTE,
      acknowledged: detail.findings
        .filter((f: { severity: string }) => f.severity !== 'low')
        .map((f: { id: string }) => f.id),
    };
  }

  describe('điều kiện script khi duyệt (4.2)', () => {
    it('chi tiết có 3 file, 10 lần chạy thử; danh sách có cờ "Có script"', async () => {
      const { reviewId } = await scriptReview();
      const detail = await reviewDetail(t.app, a.admin.cookie, reviewId);
      expect(detail.script).toMatchObject({ required: true, trialsLeft: 10, trialRuns: [] });
      expect(
        detail.script.files.map((f: { path: string; lines: number }) => [f.path, f.lines]),
      ).toEqual([
        ['scripts/a.py', 2],
        ['scripts/b.py', 2],
        ['scripts/c.py', 3],
      ]);
      const list = (await call(t.app, 'GET', '/api/reviews?status=pending', a.admin.cookie)).json();
      expect(list.reviews.find((r: { id: string }) => r.id === reviewId)?.hasScripts).toBe(true);
    });

    it('cờ hasScripts: version có script có cờ, version không script không có, không lẫn công ty (15b 1.2)', async () => {
      const { reviewId } = await scriptReview();
      const plain = await scriptReview(a.owner.cookie, {});
      const list = (await call(t.app, 'GET', '/api/reviews?status=pending', a.admin.cookie)).json();
      const flag = (id: string) =>
        list.reviews.find((r: { id: string }) => r.id === id)?.hasScripts as boolean | undefined;
      expect(flag(reviewId)).toBe(true);
      expect(flag(plain.reviewId)).toBe(false);
      for (const review of list.reviews as { kind: string; hasScripts: boolean }[]) {
        if (review.kind !== 'skill_version' && review.kind !== 'skill_assignment') {
          expect(review.hasScripts).toBe(false);
        }
      }
      const other = (
        await call(t.app, 'GET', '/api/reviews?status=pending', b.admin.cookie)
      ).json();
      expect(other.reviews.some((r: { id: string }) => r.id === reviewId)).toBe(false);
    });

    it('trialAvailable: Anthropic → true, OpenAI → false + 409, không nêu mô hình, công ty khác 404 (15b 1.1)', async () => {
      const { reviewId } = await scriptReview();
      const detail = await reviewDetail(t.app, a.admin.cookie, reviewId);
      expect(detail.script.trialAvailable).toBe(true);
      const openai = makeApp(harness, {
        workerModel: { provider: 'openai', id: 'gpt-5.5-mini' },
        skillScriptQueue: autoFinishingTrials(t.skillScriptQueue),
      });
      try {
        const res = await call(openai.app, 'GET', `/api/reviews/${reviewId}`, a.admin.cookie);
        expect(res.statusCode).toBe(200);
        expect(res.json().script.trialAvailable).toBe(false);
        expect(res.body).not.toMatch(/openai|anthropic|gpt-5|claude-/i);
        const started = await call(
          openai.app,
          'POST',
          `/api/reviews/${reviewId}/trial-runs`,
          a.admin.cookie,
          { script: 'scripts/a.py', scanRevision: res.json().scanRevision },
        );
        expect(started.statusCode).toBe(409);
        expect(started.json().error.code).toBe('sandbox_unavailable');
      } finally {
        await openai.app.close();
      }
      const anthropic = await call(t.app, 'GET', `/api/reviews/${reviewId}`, a.admin.cookie);
      expect(anthropic.body).not.toMatch(/claude-sonnet|anthropic/i);
      const other = await call(t.app, 'GET', `/api/reviews/${reviewId}`, b.admin.cookie);
      expect(other.statusCode).toBe(404);
    });

    it('xem 2 / 3 file → 400 scripts_viewed nêu file chưa xem', async () => {
      const { reviewId } = await scriptReview();
      await open(a.admin.cookie, reviewId, 'scripts/a.py');
      await open(a.admin.cookie, reviewId, 'scripts/b.py');
      const { scanRevision } = await reviewDetail(t.app, a.admin.cookie, reviewId);
      expect(
        (await trial(a.admin.cookie, reviewId, { script: 'scripts/a.py', scanRevision }))
          .statusCode,
      ).toBe(202);
      const res = await call(
        t.app,
        'POST',
        `/api/reviews/${reviewId}/approve`,
        a.admin.cookie,
        await approveBody(a.admin.cookie, reviewId),
      );
      expect(res.statusCode).toBe(400);
      expect(res.json().error.details).toMatchObject({
        missing: ['scripts_viewed'],
        unviewedScripts: ['scripts/c.py'],
      });
    });

    it('lần chạy thử duy nhất quá thời gian → 400 trial_run', async () => {
      const { reviewId } = await scriptReview();
      for (const path of Object.keys(SCRIPTS)) await open(a.admin.cookie, reviewId, path);
      t.skillScriptQueue.hold = true;
      const { scanRevision } = await reviewDetail(t.app, a.admin.cookie, reviewId);
      const started = await trial(a.admin.cookie, reviewId, {
        script: 'scripts/a.py',
        scanRevision,
      });
      t.skillScriptQueue.hold = false;
      await sqlIn(
        harness,
        a.companyId,
        "update skill_runs set status = 'timed_out', error_code = 'script_timeout', ended_at = now() where id = $1",
        [started.json().id],
      );
      const res = await call(
        t.app,
        'POST',
        `/api/reviews/${reviewId}/approve`,
        a.admin.cookie,
        await approveBody(a.admin.cookie, reviewId),
      );
      expect(res.statusCode).toBe(400);
      expect(res.json().error.details.missing).toEqual(['trial_run']);
    });

    it('Owner xem hết, Admin chạy thử, Owner duyệt → version đã kiểm duyệt script, xoá file giả', async () => {
      const { reviewId, skillId } = await scriptReview();
      await putTrialFile(a.admin.cookie, reviewId, 'don.csv', Buffer.from('a,b\n1,2\n'));
      const { scanRevision } = await reviewDetail(t.app, a.admin.cookie, reviewId);
      const run = await trial(a.admin.cookie, reviewId, {
        script: 'scripts/a.py',
        inputs: ['don.csv'],
        request: 'Tạo phiếu',
        scanRevision,
      });
      expect(run.statusCode).toBe(202);
      expect(t.skillScriptQueue.jobs.at(-1)).toEqual({
        companyId: a.companyId,
        runId: run.json().id,
      });
      for (const path of Object.keys(SCRIPTS)) await open(a.owner.cookie, reviewId, path);
      const res = await call(
        t.app,
        'POST',
        `/api/reviews/${reviewId}/approve`,
        a.owner.cookie,
        await approveBody(a.owner.cookie, reviewId),
      );
      expect(res.statusCode).toBe(200);
      const [version] = await sqlIn(
        harness,
        a.companyId,
        'select script_reviewed_at, script_review_id from skill_versions where skill_id = $1',
        [skillId],
      );
      expect(version?.script_reviewed_at).not.toBeNull();
      expect(version?.script_review_id).toBe(reviewId);
      const audits = await auditEventsOf(harness, a.companyId);
      const approved = audits.find(
        (e) => e.action === 'review.approved' && e.target_id === reviewId,
      );
      expect(approved?.details).toEqual({ trialRunId: run.json().id });
      expect(
        await sqlIn(harness, a.companyId, 'select 1 from review_trial_files where review_id = $1', [
          reviewId,
        ]),
      ).toEqual([]);
      const files = await sqlIn(
        harness,
        a.companyId,
        'select content is null as purged from skill_run_files where run_id = $1',
        [run.json().id],
      );
      expect(files).toEqual([{ purged: true }]);
    });

    it('quét lại → dấu đã xem hết hiệu lực, lần chạy thử cũ không còn tính', async () => {
      const { reviewId } = await scriptReview();
      await passScriptConditions(
        t.app,
        a.admin.cookie,
        reviewId,
        await reviewDetail(t.app, a.admin.cookie, reviewId),
      );
      expect(
        (await call(t.app, 'POST', `/api/reviews/${reviewId}/rescan`, a.owner.cookie)).statusCode,
      ).toBe(200);
      const detail = await reviewDetail(t.app, a.admin.cookie, reviewId);
      expect(detail.script.files.every((f: { viewedByMe: boolean }) => !f.viewedByMe)).toBe(true);
      expect(detail.script.trialRuns).toHaveLength(1);
      expect(detail.script.trialRuns[0].countsNow).toBe(false);
      const res = await call(
        t.app,
        'POST',
        `/api/reviews/${reviewId}/approve`,
        a.admin.cookie,
        await approveBody(a.admin.cookie, reviewId),
      );
      expect(res.json().error.details.missing).toEqual(['scripts_viewed', 'trial_run']);
    });

    it('từ chối → xoá file giả', async () => {
      const { reviewId } = await scriptReview();
      await putTrialFile(a.admin.cookie, reviewId, 'mau.csv', Buffer.from('x\n'));
      const res = await call(t.app, 'POST', `/api/reviews/${reviewId}/reject`, a.admin.cookie, {
        reason: 'Script gọi mạng.',
      });
      expect(res.statusCode).toBe(200);
      expect(
        await sqlIn(harness, a.companyId, 'select 1 from review_trial_files where review_id = $1', [
          reviewId,
        ]),
      ).toEqual([]);
    });

    it('Admin công ty B đọc chi tiết / script của công ty A → 404', async () => {
      const { reviewId } = await scriptReview();
      expect(
        (await call(t.app, 'GET', `/api/reviews/${reviewId}`, b.admin.cookie)).statusCode,
      ).toBe(404);
      expect((await open(b.admin.cookie, reviewId, 'scripts/a.py')).statusCode).toBe(404);
      expect(
        (await call(t.app, 'GET', `/api/reviews/${reviewId}/scripts`, b.admin.cookie)).statusCode,
      ).toBe(404);
    });
  });

  describe('đọc script (4.3)', () => {
    it('Admin mở → có dấu và cờ theo dòng; Trưởng phòng mở → không có dấu', async () => {
      const { reviewId } = await scriptReview(a.manager.cookie);
      const asAdmin = await open(a.admin.cookie, reviewId, 'scripts/c.py');
      expect(asAdmin.statusCode).toBe(200);
      expect(asAdmin.json()).toMatchObject({ lines: 3, content: NETWORK, diff: null });
      expect(asAdmin.json().flags).toEqual(
        expect.arrayContaining([expect.objectContaining({ line: 2, ruleId: 'script_network' })]),
      );
      const asManager = await open(a.manager.cookie, reviewId, 'scripts/a.py');
      expect(asManager.statusCode).toBe(200);
      const views = await sqlIn(
        harness,
        a.companyId,
        'select member_id, path from review_script_views where review_id = $1',
        [reviewId],
      );
      expect(views).toEqual([{ member_id: a.admin.memberId, path: 'scripts/c.py' }]);
    });

    it.each(['SKILL.md', 'scripts/../SKILL.md', 'scripts/khong-co.py'])(
      '%s → 404',
      async (path) => {
        const { reviewId } = await scriptReview();
        expect((await open(a.admin.cookie, reviewId, path)).statusCode).toBe(404);
      },
    );

    it('diff v1 → v2 đúng số dòng thêm / bớt', async () => {
      const { reviewId, skillId } = await scriptReview();
      const first = await reviewDetail(t.app, a.owner.cookie, reviewId);
      await passScriptConditions(t.app, a.owner.cookie, reviewId, first);
      expect(
        (
          await call(
            t.app,
            'POST',
            `/api/reviews/${reviewId}/approve`,
            a.owner.cookie,
            await approveBody(a.owner.cookie, reviewId),
          )
        ).statusCode,
      ).toBe(200);
      await putFile(
        a.owner.cookie,
        skillId,
        'scripts/a.py',
        'import csv\nprint("A")\nprint("x")\n',
      );
      const sent = await submit(t.app, a.owner.cookie, skillId, 'high');
      expect(sent.statusCode).toBe(200);
      const res = await open(a.admin.cookie, sent.json().reviewId, 'scripts/a.py');
      expect(res.json().diff).toMatchObject({ added: 2, removed: 1 });
    });
  });

  describe('file giả và chạy thử (4.4)', () => {
    it('6 file hoặc tổng 11 MB hoặc .py → 422', async () => {
      const { reviewId } = await scriptReview();
      for (let i = 1; i <= 5; i += 1) {
        expect(
          (await putTrialFile(a.admin.cookie, reviewId, `f${i}.csv`, Buffer.from('x\n')))
            .statusCode,
        ).toBe(200);
      }
      expect(
        (await putTrialFile(a.admin.cookie, reviewId, 'f6.csv', Buffer.from('x\n'))).statusCode,
      ).toBe(422);
      const other = await scriptReview();
      expect(
        (await putTrialFile(a.admin.cookie, other.reviewId, 'big1.csv', Buffer.alloc(6 * MB, 'a')))
          .statusCode,
      ).toBe(200);
      expect(
        (await putTrialFile(a.admin.cookie, other.reviewId, 'big2.csv', Buffer.alloc(5 * MB, 'a')))
          .statusCode,
      ).toBe(422);
      expect(
        (await putTrialFile(a.admin.cookie, other.reviewId, 'x.py', Buffer.from('x=1'))).statusCode,
      ).toBe(422);
    });

    it('Trưởng phòng chạy thử → 403 + AuditEvent', async () => {
      const { reviewId } = await scriptReview(a.manager.cookie);
      const res = await trial(a.manager.cookie, reviewId, {
        script: 'scripts/a.py',
        scanRevision: 1,
      });
      expect(res.statusCode).toBe(403);
      const audits = await auditEventsOf(harness, a.companyId);
      expect(
        audits.some(
          (e) => e.action === 'access.denied' && e.actor_member_id === a.manager.memberId,
        ),
      ).toBe(true);
    });

    it('lần 11 → 409; đang có lần chạy → 409; scanRevision cũ → 409 review_changed', async () => {
      const { reviewId } = await scriptReview();
      const { scanRevision } = await reviewDetail(t.app, a.admin.cookie, reviewId);
      expect(
        (
          await trial(a.admin.cookie, reviewId, {
            script: 'scripts/a.py',
            scanRevision: scanRevision - 1,
          })
        ).json().error.code,
      ).toBe('review_changed');
      t.skillScriptQueue.hold = true;
      expect(
        (await trial(a.admin.cookie, reviewId, { script: 'scripts/a.py', scanRevision }))
          .statusCode,
      ).toBe(202);
      const busy = await trial(a.admin.cookie, reviewId, { script: 'scripts/a.py', scanRevision });
      t.skillScriptQueue.hold = false;
      expect(busy.statusCode).toBe(409);
      expect(busy.json().error.code).toBe('trial_running');
      await sqlIn(
        harness,
        a.companyId,
        "update skill_runs set status = 'failed', ended_at = now() where review_id = $1",
        [reviewId],
      );
      for (let i = 0; i < 9; i += 1) {
        expect(
          (await trial(a.admin.cookie, reviewId, { script: 'scripts/a.py', scanRevision }))
            .statusCode,
        ).toBe(202);
      }
      const eleventh = await trial(a.admin.cookie, reviewId, {
        script: 'scripts/a.py',
        scanRevision,
      });
      expect(eleventh.statusCode).toBe(409);
      expect(eleventh.json().error.code).toBe('trial_limit');
      expect((await reviewDetail(t.app, a.admin.cookie, reviewId)).script.trialsLeft).toBe(0);
    });

    it('Review đã quyết → 409; công ty khác → 404', async () => {
      const { reviewId } = await scriptReview();
      await call(t.app, 'POST', `/api/reviews/${reviewId}/reject`, a.admin.cookie, {
        reason: 'Không dùng.',
      });
      const decided = await trial(a.admin.cookie, reviewId, {
        script: 'scripts/a.py',
        scanRevision: 1,
      });
      expect(decided.statusCode).toBe(409);
      expect(decided.json().error.code).toBe('not_pending');
      const other = await scriptReview();
      expect(
        (await trial(b.admin.cookie, other.reviewId, { script: 'scripts/a.py', scanRevision: 1 }))
          .statusCode,
      ).toBe(404);
      expect(
        (await putTrialFile(b.admin.cookie, other.reviewId, 'a.csv', Buffer.from('x'))).statusCode,
      ).toBe(404);
    });

    it('số dư 0 → 402 (sổ cái thật)', async () => {
      const ledger = makeApp(harness, { trialBalance: undefined });
      const { reviewId } = await scriptReview();
      const [account] = await sqlAsSuperuser(
        harness,
        'select balance_vnd from credit_accounts where company_id = $1',
        [a.companyId],
      );
      expect(Number(account?.balance_vnd ?? 0)).toBe(0);
      const { scanRevision } = await reviewDetail(ledger.app, a.admin.cookie, reviewId);
      const res = await call(
        ledger.app,
        'POST',
        `/api/reviews/${reviewId}/trial-runs`,
        a.admin.cookie,
        {
          script: 'scripts/a.py',
          scanRevision,
        },
      );
      expect(res.statusCode).toBe(402);
      expect(res.json().error.code).toBe('insufficient_credit');
      await ledger.app.close();
    });

    it('WORKER_MODEL OpenAI → 409 sandbox_unavailable', async () => {
      const openai = makeApp(harness, {
        workerModel: { provider: 'openai', id: 'gpt-5.5-mini' },
        skillScriptQueue: autoFinishingTrials(t.skillScriptQueue),
      });
      const { reviewId } = await scriptReview();
      const { scanRevision } = await reviewDetail(openai.app, a.admin.cookie, reviewId);
      const res = await call(
        openai.app,
        'POST',
        `/api/reviews/${reviewId}/trial-runs`,
        a.admin.cookie,
        {
          script: 'scripts/a.py',
          scanRevision,
        },
      );
      expect(res.statusCode).toBe(409);
      expect(res.json().error.code).toBe('sandbox_unavailable');
      await openai.app.close();
    });

    it('dừng lần chạy đang chạy → stop_requested', async () => {
      const { reviewId } = await scriptReview();
      const { scanRevision } = await reviewDetail(t.app, a.admin.cookie, reviewId);
      t.skillScriptQueue.hold = true;
      const run = await trial(a.admin.cookie, reviewId, { script: 'scripts/a.py', scanRevision });
      t.skillScriptQueue.hold = false;
      const stop = await call(
        t.app,
        'POST',
        `/api/reviews/${reviewId}/trial-runs/${run.json().id}/stop`,
        a.admin.cookie,
      );
      expect(stop.statusCode).toBe(200);
      const [row] = await sqlIn(
        harness,
        a.companyId,
        'select stop_requested from skill_runs where id = $1',
        [run.json().id],
      );
      expect(row?.stop_requested).toBe(true);
    });
  });
});
