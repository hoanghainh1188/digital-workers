import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Harness, makeApp, startHarness } from './support/harness.ts';
import { call, seedOrg, sqlIn } from './support/org.ts';
import { addAccounting, type WorkerTenant, workerIn } from './support/workers.ts';

/**
 * Data the review screen reads (change add-review-ui tasks 1.1–1.3): list order and the
 * `decided` filter, names and history in the detail, the alert resolver's name. Rows are
 * written with SQL where only their order or status matters.
 */

type App = ReturnType<typeof makeApp>;

describe('review screen data (specs reviews, worker-monitoring)', () => {
  let harness: Harness;
  let t: App;
  let a: WorkerTenant;
  let b: WorkerTenant;

  beforeAll(async () => {
    harness = await startHarness();
    t = makeApp(harness);
    a = await addAccounting(t, harness, await seedOrg(t, harness, 'Gốm An Phú'));
    b = await addAccounting(t, harness, await seedOrg(t, harness, 'Công ty B'));
  }, 120_000);
  afterAll(async () => {
    await t?.app.close();
    await harness?.stop();
  });

  const list = (cookie: string, query: string) =>
    call(t.app, 'GET', `/api/reviews?${query}`, cookie);

  /** A promotion review written directly: `age` days old, at `risk`. */
  async function promotion(org: WorkerTenant, risk: string, age: number): Promise<string> {
    const worker = await workerIn(t, org, 'probation');
    const [row] = await sqlIn(
      harness,
      org.companyId,
      `insert into reviews (company_id, kind, worker_id, findings, risk, requested_by_member_id,
         created_at)
       values ($1, 'promotion', $2, '[]', $3, $4, now() - ($5::int * interval '1 day'))
       returning id`,
      [org.companyId, worker, risk, org.manager.memberId, age],
    );
    return String(row?.id);
  }

  describe('Thứ tự danh sách (1.1)', () => {
    it('đang chờ: cao trước, cùng mức thì cũ trước', async () => {
      const c = await addAccounting(t, harness, await seedOrg(t, harness, 'Công ty C'));
      const mediumOld = await promotion(c, 'medium', 1);
      const highNew = await promotion(c, 'high', 0);
      const highOld = await promotion(c, 'high', 1);
      const res = await list(c.owner.cookie, 'status=pending');
      expect(res.statusCode).toBe(200);
      expect(res.json().reviews.map((r: { id: string }) => r.id)).toEqual([
        highOld,
        highNew,
        mediumOld,
      ]);
    });

    it('decided: 60 đang chờ vẫn không chen vào; quyết gần nhất ở trên, có "Đã thay"; không lẫn công ty', async () => {
      const d = await addAccounting(t, harness, await seedOrg(t, harness, 'Công ty D'));
      const worker = await workerIn(t, d, 'active');
      // grant_raise with no file: NULL resource ids never collide in the pending unique index.
      await sqlIn(
        harness,
        d.companyId,
        `insert into reviews (company_id, kind, worker_id, findings, risk, requested_by_member_id)
         select $1, 'grant_raise', $2, '[]', 'high', $3 from generate_series(1, 60)`,
        [d.companyId, worker, d.owner.memberId],
      );
      const [approved] = await sqlIn(
        harness,
        d.companyId,
        `insert into reviews (company_id, kind, worker_id, findings, risk, status, decision_mode,
           final_risk, requested_by_member_id, decided_by_member_id, decided_at, created_at)
         values ($1, 'grant_raise', $2, '[]', 'low', 'approved', 'quick', 'low', $3, $3,
           now() - interval '1 day', now() - interval '7 days')
         returning id`,
        [d.companyId, worker, d.owner.memberId],
      );
      const [rejected] = await sqlIn(
        harness,
        d.companyId,
        `insert into reviews (company_id, kind, worker_id, findings, risk, status, reject_reason,
           requested_by_member_id, decided_by_member_id, decided_at, created_at)
         values ($1, 'grant_raise', $2, '[]', 'high', 'rejected', 'Không cần ghi', $3, $3, now(),
           now() - interval '2 days')
         returning id`,
        [d.companyId, worker, d.owner.memberId],
      );
      const [superseded] = await sqlIn(
        harness,
        d.companyId,
        `insert into reviews (company_id, kind, worker_id, findings, risk, status,
           requested_by_member_id, created_at, updated_at)
         values ($1, 'grant_raise', $2, '[]', 'high', 'superseded', $3, now() - interval '9 days',
           now() - interval '3 days')
         returning id`,
        [d.companyId, worker, d.owner.memberId],
      );
      // `kind` leaves out the promotion review that activating the worker approved.
      const res = await list(d.admin.cookie, 'status=decided&kind=grant_raise&limit=50');
      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.total).toBe(3);
      expect(body.reviews[0]).toMatchObject({ status: 'rejected', rejectReason: 'Không cần ghi' });
      expect(body.reviews[1]).toMatchObject({
        status: 'approved',
        decisionMode: 'quick',
        decidedBy: { id: d.owner.memberId, name: d.owner.name },
      });
      expect(body.reviews[2].decidedBy).toBeNull();
      expect(body.reviews.map((r: { id: string }) => r.id)).toEqual([
        rejected?.id,
        approved?.id,
        superseded?.id,
      ]);

      const ofB = await list(b.owner.cookie, 'status=decided');
      expect(ofB.json().reviews.some((r: { id: string }) => r.id === approved?.id)).toBe(false);
    });

    it('danh sách có tên file của Review nâng quyền', async () => {
      const worker = await workerIn(t, a, 'active');
      const [connection] = await sqlIn(
        harness,
        a.companyId,
        `insert into connector_connections (company_id, connector_key, credentials_sealed,
           public_info, created_by, updated_by)
         values ($1, 'google_sheets', 'sealed', '{}', $2, $2) returning id`,
        [a.companyId, a.owner.memberId],
      );
      const [resource] = await sqlIn(
        harness,
        a.companyId,
        `insert into connector_resources (company_id, connection_id, external_id, title, added_by)
         values ($1, $2, 'sheet-ui-1', 'Bảng giá', $3) returning id`,
        [a.companyId, connection?.id, a.owner.memberId],
      );
      const [review] = await sqlIn(
        harness,
        a.companyId,
        `insert into reviews (company_id, kind, worker_id, resource_id, subject, findings, risk,
           requested_by_member_id)
         values ($1, 'grant_raise', $2, $3,
           '{"fromLevel":"read","toLevel":"write","connector":"google_sheets"}', '[]', 'high', $4)
         returning id`,
        [a.companyId, worker, resource?.id, a.owner.memberId],
      );
      const res = await list(a.owner.cookie, `workerId=${worker}`);
      const row = res.json().reviews.find((r: { id: string }) => r.id === review?.id);
      expect(row.resource).toEqual({
        id: resource?.id,
        title: 'Bảng giá',
        connector: 'google_sheets',
      });
      expect(row.subject).toMatchObject({ fromLevel: 'read', toLevel: 'write' });

      const detail = await call(t.app, 'GET', `/api/reviews/${review?.id}`, a.owner.cookie);
      expect(detail.json().resource).toEqual(row.resource);
    });
  });

  describe('Chi tiết: tên và nhật ký (1.2)', () => {
    it('đề nghị → Admin quét lại → Owner mở: tên worker / người tạo, nhật ký theo thời gian', async () => {
      const worker = await workerIn(t, a, 'probation');
      const proposed = await call(
        t.app,
        'POST',
        `/api/workers/${worker}/promotion-request`,
        a.manager.cookie,
        {},
      );
      expect(proposed.statusCode).toBe(201);
      const reviewId = proposed.json().reviewId;
      const rescanned = await call(
        t.app,
        'POST',
        `/api/reviews/${reviewId}/rescan`,
        a.admin.cookie,
      );
      expect(rescanned.statusCode).toBe(200);

      const res = await call(t.app, 'GET', `/api/reviews/${reviewId}`, a.owner.cookie);
      expect(res.statusCode).toBe(200);
      const view = res.json();
      expect(view.worker).toMatchObject({ id: worker });
      expect(typeof view.worker.name).toBe('string');
      expect(typeof view.worker.avatarColor).toBe('number');
      expect(view.requestedBy).toEqual({ id: a.manager.memberId, name: a.manager.name });
      expect(view.decidedBy).toBeNull();
      expect(view.history.map((h: { action: string }) => h.action)).toEqual([
        'review.created',
        'review.rescanned',
      ]);
      expect(view.history[0].actor).toEqual({ id: a.manager.memberId, name: a.manager.name });
      expect(view.history[1].actor).toEqual({ id: a.admin.memberId, name: a.admin.name });
      expect(Date.parse(view.history[0].at)).toBeLessThanOrEqual(Date.parse(view.history[1].at));

      // Company B cannot open it, and A's names never show in B's views.
      expect(
        (await call(t.app, 'GET', `/api/reviews/${reviewId}`, b.owner.cookie)).statusCode,
      ).toBe(404);
    });

    it('duyệt nhanh: người quyết có tên, nhật ký ghi chế độ', async () => {
      const reviewId = await promotion(a, 'low', 0);
      const opened = await call(t.app, 'GET', `/api/reviews/${reviewId}`, a.admin.cookie);
      const approved = await call(
        t.app,
        'POST',
        `/api/reviews/${reviewId}/approve`,
        a.admin.cookie,
        {
          scanRevision: opened.json().scanRevision,
        },
      );
      expect(approved.statusCode).toBe(200);
      const view = approved.json();
      expect(view.decidedBy).toEqual({ id: a.admin.memberId, name: a.admin.name });
      expect(view.history.at(-1)).toMatchObject({ action: 'review.approved', mode: 'quick' });
    });
  });

  describe('Người xử lý cảnh báo (1.3)', () => {
    it('Trưởng phòng xử lý: phản hồi và danh sách có tên; công ty B → 404', async () => {
      const worker = await workerIn(t, a, 'active');
      const [alert] = await sqlIn(
        harness,
        a.companyId,
        `insert into worker_alerts (company_id, worker_id, kind, day, metrics)
         values ($1, $2, 'stranger_messages', '2026-11-20', '{"messages":25}') returning id`,
        [a.companyId, worker],
      );
      const resolved = await call(
        t.app,
        'POST',
        `/api/worker-alerts/${alert?.id}/resolve`,
        a.manager.cookie,
        { note: 'Đã gỡ bot khỏi nhóm cũ' },
      );
      expect(resolved.statusCode).toBe(200);
      expect(resolved.json().resolvedBy).toEqual({ id: a.manager.memberId, name: a.manager.name });

      const listed = await call(t.app, 'GET', `/api/workers/${worker}/alerts`, a.member.cookie);
      expect(listed.json().alerts[0].resolvedBy).toEqual({
        id: a.manager.memberId,
        name: a.manager.name,
      });
      expect(
        (await call(t.app, 'GET', `/api/workers/${worker}/alerts`, b.owner.cookie)).statusCode,
      ).toBe(404);
    });
  });
});
