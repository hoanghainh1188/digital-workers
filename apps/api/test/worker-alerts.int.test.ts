import { createMemoryMailer, type SentEmail } from '@dw/mail';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
// Test-only bridge to the runner: the same job apps/runner/src/main.ts schedules every minute.
import { createMonitorJobs } from '../../runner/src/monitor-jobs.ts';
import {
  auditEventsOf,
  type Harness,
  makeApp,
  startHarness,
  WEB_ORIGIN,
} from './support/harness.ts';
import { call, seedOrg, sqlIn } from './support/org.ts';
import { approveFully } from './support/reviews.ts';
import { approvedSkill, assign } from './support/skills.ts';
import { addAccounting, type WorkerTenant, workerIn } from './support/workers.ts';

/**
 * Worker alerts API (change add-review-and-scanner task 6.3) and the review emails sent after
 * commit by the runner's `review.notify` job (task 7.1, D13).
 */

type App = ReturnType<typeof makeApp>;

/** Telegram-token shaped, built at run time: never a real secret. */
const TOKEN = `${'7'.repeat(9)}:${'Ab3_'.repeat(8)}xyz`;

describe('worker alerts and review emails', () => {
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

  let day = 0;
  /** An alert on a new official worker of `org`'s first department. */
  async function alertIn(org: WorkerTenant) {
    const worker = await workerIn(t, org, 'active');
    day += 1;
    const [row] = await sqlIn(
      harness,
      org.companyId,
      `insert into worker_alerts (company_id, worker_id, kind, day, metrics)
       values ($1, $2, 'stranger_messages', ('2026-11-01'::date + $3::int), '{"messages":25}')
       returning id`,
      [org.companyId, worker, day],
    );
    return { worker, alertId: String(row?.id) };
  }

  const resolve = (cookie: string, id: string, body: Record<string, unknown> = {}) =>
    call(t.app, 'POST', `/api/worker-alerts/${id}/resolve`, cookie, body);
  const alertRow = async (org: WorkerTenant, id: string) =>
    (
      await sqlIn(
        harness,
        org.companyId,
        'select resolved_by_member_id, resolved_at, resolve_note from worker_alerts where id = $1',
        [id],
      )
    )[0];

  describe('API (6.3)', () => {
    it('a member of the department sees the alert with its sentence; resolving → 403 + audit', async () => {
      const { worker, alertId } = await alertIn(a);
      const list = await call(t.app, 'GET', `/api/workers/${worker}/alerts`, a.member.cookie);
      expect(list.statusCode).toBe(200);
      expect(list.json().alerts).toEqual([
        expect.objectContaining({
          id: alertId,
          kind: 'stranger_messages',
          title: 'Người lạ nhắn bot',
          sentence: '25 tin từ tài khoản chưa ghép hôm nay.',
          resolvedAt: null,
        }),
      ]);
      const res = await resolve(a.member.cookie, alertId);
      expect(res.statusCode).toBe(403);
      expect((await alertRow(a, alertId))?.resolved_at).toBeNull();
      const audits = await auditEventsOf(harness, a.companyId);
      expect(audits.some((event) => event.action === 'access.denied')).toBe(true);
    });

    it("the worker's department manager resolves it: who, when, note and an AuditEvent; twice → 409", async () => {
      const { alertId } = await alertIn(a);
      const res = await resolve(a.manager.cookie, alertId, { note: 'Đã chặn số lạ' });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({ id: alertId, note: 'Đã chặn số lạ' });
      const row = await alertRow(a, alertId);
      expect(row?.resolved_by_member_id).toBe(a.manager.memberId);
      expect(row?.resolved_at).toBeTruthy();
      const audits = await auditEventsOf(harness, a.companyId);
      expect(
        audits.some(
          (event) => event.action === 'worker_alert.resolved' && event.target_id === alertId,
        ),
      ).toBe(true);
      expect((await resolve(a.owner.cookie, alertId)).statusCode).toBe(409);
    });

    it('a manager of another department → 404 for the list and the resolve', async () => {
      const { worker, alertId } = await alertIn(a);
      const list = await call(
        t.app,
        'GET',
        `/api/workers/${worker}/alerts`,
        a.accountingManager.cookie,
      );
      expect(list.statusCode).toBe(404);
      expect((await resolve(a.accountingManager.cookie, alertId)).statusCode).toBe(404);
      expect((await alertRow(a, alertId))?.resolved_at).toBeNull();
    });

    it("company B's Owner → 404 for company A's alert and worker; A's alert unchanged", async () => {
      const { worker, alertId } = await alertIn(a);
      expect((await resolve(b.owner.cookie, alertId)).statusCode).toBe(404);
      const list = await call(t.app, 'GET', `/api/workers/${worker}/alerts`, b.owner.cookie);
      expect(list.statusCode).toBe(404);
      expect((await alertRow(a, alertId))?.resolved_at).toBeNull();
      expect((await resolve(a.owner.cookie, 'not-a-uuid')).statusCode).toBe(404);
    });

    it('a note over 500 characters → 400', async () => {
      const { alertId } = await alertIn(a);
      expect((await resolve(a.owner.cookie, alertId, { note: 'x'.repeat(501) })).statusCode).toBe(
        400,
      );
    });
  });

  describe('review emails (7.1, D13)', () => {
    /** Runs the `review.notify` job once; returns what it sent. */
    async function drain(mailer = createMemoryMailer()): Promise<readonly SentEmail[]> {
      const jobs = createMonitorJobs({
        database: harness.database,
        mailer: mailer.mailer,
        webOrigin: WEB_ORIGIN,
        logger: { info: () => {}, warn: () => {}, error: () => {} },
      });
      await jobs.notices();
      return mailer.sent;
    }

    const propose = (worker: string, cookie = a.manager.cookie) =>
      call(t.app, 'POST', `/api/workers/${worker}/promotion-request`, cookie, {});

    it('a manager proposes a worker with a secret: Owner and Admin one email each, no excerpt', async () => {
      await drain();
      const worker = await workerIn(t, a, 'probation');
      await sqlIn(harness, a.companyId, 'update workers set job_description = $2 where id = $1', [
        worker,
        `Gửi tin qua bot ${TOKEN} mỗi sáng.`,
      ]);
      const res = await propose(worker);
      expect(res.statusCode).toBe(201);
      const sent = await drain();
      expect(sent.map((mail) => mail.to).sort()).toEqual([a.admin.email, a.owner.email].sort());
      for (const mail of sent) {
        expect(mail.subject).toContain('Cần kiểm duyệt: Lên chính thức');
        expect(mail.text).toContain('Mức rủi ro: Cao.');
        expect(mail.text).toContain(`${WEB_ORIGIN}/workers/${worker}`);
        expect(`${mail.text}${mail.html}`).not.toContain(TOKEN.slice(10));
        expect(`${mail.text}${mail.html}`).not.toContain('Gửi tin qua bot');
      }
      // Claimed once: the next run sends nothing.
      expect(await drain()).toEqual([]);
    });

    it("an Admin's own skill assignment sends no reviewRequested", async () => {
      await drain();
      const worker = await workerIn(t, a, 'active');
      const skill = await approvedSkill(t.app, a.admin.cookie);
      const res = await assign(t.app, a.admin.cookie, worker, skill.id);
      expect([200, 201, 202]).toContain(res.statusCode);
      expect(await drain()).toEqual([]);
    });

    it('the requester hears the decision once when someone else decides', async () => {
      await drain();
      const worker = await workerIn(t, a, 'probation');
      const res = await propose(worker);
      expect(res.statusCode).toBe(201);
      await drain();
      const approved = await approveFully(t.app, a.owner.cookie, res.json().reviewId);
      expect(approved.statusCode).toBe(200);
      const sent = await drain();
      expect(sent.map((mail) => mail.to)).toEqual([a.manager.email]);
      expect(sent[0]?.subject).toContain('Kiểm duyệt đã duyệt: Lên chính thức');
    });

    it("only company A's people get the email of company A's review", async () => {
      await drain();
      const worker = await workerIn(t, a, 'probation');
      expect((await propose(worker)).statusCode).toBe(201);
      const sent = await drain();
      const ofB = [b.owner.email, b.admin.email, b.manager.email, b.member.email];
      expect(sent.length).toBeGreaterThan(0);
      expect(sent.some((mail) => ofB.includes(mail.to))).toBe(false);
    });

    it('a mailer failure is logged and not sent again', async () => {
      await drain();
      const worker = await workerIn(t, a, 'probation');
      expect((await propose(worker)).statusCode).toBe(201);
      let attempts = 0;
      const warnings: object[] = [];
      const jobs = createMonitorJobs({
        database: harness.database,
        mailer: {
          send: async () => {
            attempts += 1;
            throw new Error('smtp down');
          },
        },
        webOrigin: WEB_ORIGIN,
        logger: { info: () => {}, warn: (details) => void warnings.push(details), error: () => {} },
      });
      await jobs.notices();
      expect(attempts).toBe(2);
      expect(JSON.stringify(warnings)).not.toContain(a.owner.email);
      expect(await drain()).toEqual([]);
    });
  });
});
