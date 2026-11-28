import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { INVITE_QUOTA } from '../src/org/invitation-quota.ts';
import {
  type Harness,
  makeApp,
  startHarness,
  type TestApp,
  uniqueEmail,
} from './support/harness.ts';
import {
  backdateCompany,
  backdateSends,
  call,
  invitationToken,
  type OrgTenant,
  seedOrg,
  sqlAsSuperuser,
  sqlIn,
} from './support/org.ts';

/** Spec invitations: "Hạn mức người nhận lời mời mỗi ngày", "Giới hạn gửi lại một lời mời". */
describe('invitation quota (spec invitations, 0.2 #082 #143)', () => {
  let harness: Harness;
  let t: TestApp;

  const emails = (n: number, tag: string) => Array.from({ length: n }, () => uniqueEmail(tag));
  const invite = (org: OrgTenant, list: string[]) =>
    call(t.app, 'POST', '/api/invitations', org.owner.cookie, {
      emails: list,
      role: 'member',
      departmentId: org.departmentId,
    });
  const resend = (org: OrgTenant, id: string, who: 'owner' | 'admin' = 'owner') =>
    call(t.app, 'POST', `/api/invitations/${id}/resend`, org[who].cookie);
  const preview = (token: string) =>
    call(t.app, 'POST', '/api/invitations/preview', undefined, { token });
  const sendsOf = async (companyId: string) =>
    Number(
      (
        await sqlAsSuperuser(
          harness,
          'select count(*) from invitation_sends where company_id = $1',
          [companyId],
        )
      )[0].count,
    );
  const pendingCount = async (org: OrgTenant) =>
    (await call(t.app, 'GET', '/api/invitations', org.owner.cookie)).json().invitations.length;
  /** Fakes `n` sends in the window, all against one real invitation of `org`. */
  const fakeSends = async (org: OrgTenant, n: number, age = '1 hour') => {
    const res = await invite(org, [uniqueEmail('seed')]);
    const id = res.json().invited[0].id as string;
    await sqlAsSuperuser(
      harness,
      `insert into invitation_sends (company_id, invitation_id, kind, sent_at)
       select $1, $2, 'initial', now() - $4::interval from generate_series(1, $3)`,
      [org.companyId, id, n - 1, age],
    );
    return id;
  };

  beforeAll(async () => {
    harness = await startHarness();
    t = makeApp(harness);
  });

  afterAll(async () => {
    await t?.app.close();
    await harness?.stop();
  });

  describe('Hạn mức người nhận lời mời mỗi ngày', () => {
    let fresh: OrgTenant;

    beforeEach(async () => {
      fresh = await seedOrg(t, harness, 'Công ty mới');
    });

    it('Công ty mới mời vượt hạn mức → 429, no invitation, no email', async () => {
      expect((await invite(fresh, emails(15, 'q15'))).statusCode).toBe(201);
      const before = { pending: await pendingCount(fresh), mails: t.sent.length };
      const extra = emails(6, 'q6');
      const res = await invite(fresh, extra);
      expect(res.statusCode).toBe(429);
      expect(res.json().error.code).toBe('INVITATION_QUOTA_EXCEEDED');
      expect(Date.parse(res.json().error.details.retryAfter)).toBeGreaterThan(Date.now());
      expect(await pendingCount(fresh)).toBe(before.pending);
      expect(t.sent.length).toBe(before.mails);
      expect(t.sent.some((mail) => extra.includes(mail.to))).toBe(false);
    });

    it('exactly the limit passes for a new company; one more is refused', async () => {
      expect((await invite(fresh, emails(INVITE_QUOTA.newCompanyPerDay, 'lim'))).statusCode).toBe(
        201,
      );
      expect((await invite(fresh, emails(1, 'over'))).statusCode).toBe(429);
    });

    it('skipped emails (already invited) do not count', async () => {
      const first = emails(INVITE_QUOTA.newCompanyPerDay, 'dup');
      expect((await invite(fresh, first)).statusCode).toBe(201);
      const again = await invite(fresh, first.slice(0, 3));
      expect(again.statusCode).toBe(201);
      expect(again.json().skipped).toHaveLength(3);
    });

    it('a company 6 days 23 hours old is still new; at 7 days it is not', async () => {
      await backdateCompany(harness, fresh.companyId, '6 days 23 hours');
      await fakeSends(fresh, INVITE_QUOTA.newCompanyPerDay);
      expect((await invite(fresh, emails(1, 'young'))).statusCode).toBe(429);
      await backdateCompany(harness, fresh.companyId, '7 days 1 minute');
      expect((await invite(fresh, emails(1, 'grown'))).statusCode).toBe(201);
    });

    it('Còn trong hạn mức: an established company with 150 sent invites 50 more', async () => {
      await backdateCompany(harness, fresh.companyId, '30 days');
      await fakeSends(fresh, 150);
      const res = await invite(fresh, emails(50, 'q50'));
      expect(res.statusCode).toBe(201);
      expect(res.json().invited).toHaveLength(50);
      expect((await invite(fresh, emails(1, 'q201'))).statusCode).toBe(429);
    });

    it('sends older than 24 hours no longer count', async () => {
      await fakeSends(fresh, 1);
      await sqlAsSuperuser(
        harness,
        "update invitation_sends set sent_at = now() - interval '25 hours' where company_id = $1",
        [fresh.companyId],
      );
      expect((await invite(fresh, emails(INVITE_QUOTA.newCompanyPerDay, 'old'))).statusCode).toBe(
        201,
      );
    });

    it('Hai Admin mời cùng lúc: exactly one of two 15-email requests succeeds', async () => {
      const [x, y] = await Promise.all([
        call(t.app, 'POST', '/api/invitations', fresh.owner.cookie, {
          emails: emails(15, 'cx'),
          role: 'member',
          departmentId: fresh.departmentId,
        }),
        call(t.app, 'POST', '/api/invitations', fresh.admin.cookie, {
          emails: emails(15, 'cy'),
          role: 'member',
          departmentId: fresh.departmentId,
        }),
      ]);
      expect([x.statusCode, y.statusCode].sort()).toEqual([201, 429]);
      expect(await sendsOf(fresh.companyId)).toBe(15);
    });

    it('Hạn mức không tính lẫn công ty: B invites while A is exhausted', async () => {
      const other = await seedOrg(t, harness, 'Công ty khác');
      expect((await invite(fresh, emails(INVITE_QUOTA.newCompanyPerDay, 'full'))).statusCode).toBe(
        201,
      );
      expect((await invite(fresh, emails(1, 'more'))).statusCode).toBe(429);
      expect((await invite(other, emails(5, 'b5'))).statusCode).toBe(201);
    });
  });

  describe('Giới hạn gửi lại một lời mời', () => {
    let org: OrgTenant;

    beforeAll(async () => {
      org = await seedOrg(t, harness, 'Công ty gửi lại');
      await backdateCompany(harness, org.companyId, '30 days');
    });

    const inviteOne = async () => {
      const email = uniqueEmail('rs');
      const res = await invite(org, [email]);
      return { id: res.json().invited[0].id as string, email };
    };

    it('Gửi lại quá sớm → 429, old link still works, no new email', async () => {
      const { id, email } = await inviteOne();
      const token = invitationToken(t.sent, email);
      const mails = t.sent.length;
      await backdateSends(harness, id, '3 minutes');
      const res = await resend(org, id);
      expect(res.statusCode).toBe(429);
      expect(res.json().error.code).toBe('INVITATION_RESEND_LIMITED');
      expect(Date.parse(res.json().error.details.retryAfter)).toBeGreaterThan(Date.now());
      expect(t.sent.length).toBe(mails);
      expect((await preview(token)).statusCode).toBe(200);
    });

    it('after 10 minutes the resend goes out and is recorded', async () => {
      const { id } = await inviteOne();
      await backdateSends(harness, id, '11 minutes');
      expect((await resend(org, id)).statusCode).toBe(200);
      const kinds = await sqlAsSuperuser(
        harness,
        'select kind from invitation_sends where invitation_id = $1 order by sent_at',
        [id],
      );
      expect(kinds.map((row) => row.kind)).toEqual(['initial', 'resend']);
    });

    it('Gửi lại lần thứ tư → 429; cancel then invite again still works', async () => {
      const { id, email } = await inviteOne();
      for (let i = 0; i < INVITE_QUOTA.maxResends; i += 1) {
        await backdateSends(harness, id, '11 minutes');
        expect((await resend(org, id, 'admin')).statusCode).toBe(200);
      }
      await backdateSends(harness, id, '11 minutes');
      const fourth = await resend(org, id, 'admin');
      expect(fourth.statusCode).toBe(429);
      expect(fourth.json().error.code).toBe('INVITATION_RESEND_LIMITED');
      expect(fourth.json().error.details.retryAfter).toBeNull();
      expect(
        (await call(t.app, 'POST', `/api/invitations/${id}/cancel`, org.admin.cookie)).statusCode,
      ).toBe(200);
      expect((await invite(org, [email])).statusCode).toBe(201);
    });

    it('a resend counts toward the daily quota', async () => {
      const young = await seedOrg(t, harness, 'Công ty trẻ');
      const res = await invite(young, emails(INVITE_QUOTA.newCompanyPerDay, 'rq'));
      const id = res.json().invited[0].id as string;
      await backdateSends(harness, id, '11 minutes');
      const refused = await resend(young, id);
      expect(refused.statusCode).toBe(429);
      expect(refused.json().error.code).toBe('INVITATION_QUOTA_EXCEEDED');
    });

    it('Gửi lại lời mời công ty khác → 404, counted for no company', async () => {
      const other = await seedOrg(t, harness, 'Công ty B');
      const res = await invite(other, [uniqueEmail('bx')]);
      const id = res.json().invited[0].id as string;
      await backdateSends(harness, id, '11 minutes');
      const before = [await sendsOf(org.companyId), await sendsOf(other.companyId)];
      expect((await resend(org, id)).statusCode).toBe(404);
      expect([await sendsOf(org.companyId), await sendsOf(other.companyId)]).toEqual(before);
    });
  });

  describe('Ghi nhận lần gửi lời mời', () => {
    let a: OrgTenant;
    let b: OrgTenant;

    beforeAll(async () => {
      a = await seedOrg(t, harness, 'Công ty A');
      b = await seedOrg(t, harness, 'Công ty B');
      await invite(a, [uniqueEmail('ra')]);
      await invite(b, [uniqueEmail('rb')]);
    });

    it('Không đọc lần gửi của công ty khác: dw_app in A sees only A rows', async () => {
      const rows = await sqlIn(harness, a.companyId, 'select company_id from invitation_sends');
      expect(rows.length).toBeGreaterThan(0);
      expect(rows.every((row) => row.company_id === a.companyId)).toBe(true);
    });

    it('dw_app cannot insert a send for another company', async () => {
      const [row] = await sqlIn(harness, b.companyId, 'select invitation_id from invitation_sends');
      await expect(
        sqlIn(
          harness,
          a.companyId,
          "insert into invitation_sends (company_id, invitation_id, kind) values ($1, $2, 'resend')",
          [b.companyId, row.invitation_id],
        ),
      ).rejects.toThrow(/row-level security/);
    });

    it.each(['update invitation_sends set sent_at = now()', 'delete from invitation_sends'])(
      'append-only for dw_app: %s is refused',
      async (statement) => {
        await expect(sqlIn(harness, a.companyId, statement)).rejects.toThrow(/permission denied/);
      },
    );

    it('stores no email address or token', async () => {
      const columns = await sqlAsSuperuser(
        harness,
        "select column_name from information_schema.columns where table_name = 'invitation_sends'",
      );
      expect(columns.map((row) => row.column_name).sort()).toEqual([
        'company_id',
        'id',
        'invitation_id',
        'kind',
        'sent_at',
      ]);
    });
  });
});
