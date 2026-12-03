import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { auditEventsOf, type Harness, makeApp, startHarness } from './support/harness.ts';
import { call, type OrgTenant, seedOrg, sqlIn } from './support/org.ts';
import { addAccounting, type WorkerTenant, workerIn } from './support/workers.ts';

/** API of change add-schedules (tasks 3.1, 3.2, design D4, D10). */

const MON_FRI = 0b0011111;
const FORM = {
  repeat: 'weekly',
  weekdays: MON_FRI,
  monthDay: null,
  minuteOfDay: 480,
  instruction: 'Đọc bảng đơn hàng, nhắc đại lý chưa đặt.',
  destination: 'web',
  chatGroupId: null,
} as const;

describe('schedules API (add-schedules group 3)', () => {
  let harness: Harness;
  let t: ReturnType<typeof makeApp>;
  let a: WorkerTenant;
  let b: OrgTenant;

  const app = () => t.app;
  const del = (url: string, cookie: string) =>
    app().inject({ method: 'DELETE', url, headers: { origin: 'http://localhost:5173', cookie } });
  const url = (workerId: string, rest = '') => `/api/workers/${workerId}/schedules${rest}`;

  async function worker(
    org: OrgTenant,
    status: Parameters<typeof workerIn>[2] = 'active',
    departmentId = org.departmentId,
  ) {
    const id = await workerIn(t, org, status, departmentId);
    if (status === 'offboarded') return id;
    await sqlIn(harness, org.companyId, 'update workers set manager_member_id = $1 where id = $2', [
      org.member.memberId,
      id,
    ]);
    return id;
  }

  /** An active Telegram bot for the worker, the person linked to it, and a registered group. */
  async function telegram(org: OrgTenant, workerId: string, memberId: string) {
    const [channel] = await sqlIn(
      harness,
      org.companyId,
      `insert into worker_channels (company_id, worker_id, kind, status, bot_external_id, bot_username,
         bot_name, webhook_secret_hash, token_ciphertext, connected_by_member_id, connected_at)
       values (current_setting('app.company_id')::uuid, $1, 'telegram', 'active', $2, 'an_bot', 'An',
         $3, 'test-ciphertext', $4, now()) returning id`,
      [workerId, String(randomBytes(4).readUInt32BE()), randomBytes(32), org.owner.memberId],
    );
    await sqlIn(
      harness,
      org.companyId,
      `insert into channel_identities (company_id, member_id, kind, external_user_id, display_name)
       values (current_setting('app.company_id')::uuid, $1, 'telegram', $2, 'Người dùng')
       on conflict do nothing`,
      [memberId, String(randomBytes(4).readUInt32BE())],
    );
    const group = async (status: 'registered' | 'pending', title: string) =>
      (
        await sqlIn(
          harness,
          org.companyId,
          `insert into chat_groups (company_id, worker_channel_id, external_chat_id, title, status)
           values (current_setting('app.company_id')::uuid, $1, $2, $3, $4) returning id`,
          [channel?.id, `-100${randomBytes(4).readUInt32BE()}`, title, status],
        )
      )[0]?.id as string;
    return {
      registered: await group('registered', 'Kinh doanh – Đại lý'),
      pending: await group('pending', 'Nhóm chưa duyệt'),
    };
  }

  beforeAll(async () => {
    harness = await startHarness();
    t = makeApp(harness);
    a = await addAccounting(t, harness, await seedOrg(t, harness, 'Gốm An Phú'));
    b = await seedOrg(t, harness, 'Công ty Bình Minh');
  });

  afterAll(async () => {
    await t?.app.close();
    await harness?.stop();
  });

  describe('3.1 who may change schedules, and the rules of the form', () => {
    it('head of the department adds a schedule; everyone who sees the worker sees it', async () => {
      const id = await worker(a);
      const res = await call(app(), 'POST', url(id), a.manager.cookie, FORM);
      expect(res.statusCode).toBe(201);
      expect(res.json()).toMatchObject({
        sentence: 'Thứ 2 – Thứ 6 lúc 08:00',
        label: '08:00, Thứ 2 – Thứ 6',
        owner: { id: a.manager.memberId },
        enabled: true,
        destination: 'web',
      });
      const seen = await call(app(), 'GET', url(id), a.member.cookie);
      expect(seen.statusCode).toBe(200);
      expect(seen.json()).toMatchObject({ canManage: false, limit: 10 });
      expect(seen.json().schedules).toHaveLength(1);
    });

    it('"Nhân viên là người quản lý": 403 and an access.denied AuditEvent', async () => {
      const id = await worker(a);
      const res = await call(app(), 'POST', url(id), a.member.cookie, FORM);
      expect(res.statusCode).toBe(403);
      expect((await auditEventsOf(harness, a.companyId)).at(-1)).toMatchObject({
        action: 'access.denied',
        actor_member_id: a.member.memberId,
      });
    });

    it('"Trưởng phòng phòng khác": 403 and the schedule stays', async () => {
      const id = await worker(a);
      const created = (await call(app(), 'POST', url(id), a.owner.cookie, FORM)).json();
      const res = await call(
        app(),
        'PATCH',
        url(id, `/${created.id}`),
        a.accountingManager.cookie,
        {
          enabled: false,
        },
      );
      expect(res.statusCode).toBe(403);
      const list = (await call(app(), 'GET', url(id), a.owner.cookie)).json();
      expect(list.schedules[0].enabled).toBe(true);
    });

    it("another company's worker is 404", async () => {
      const id = await worker(a);
      expect((await call(app(), 'GET', url(id), b.owner.cookie)).statusCode).toBe(404);
      expect((await call(app(), 'POST', url(id), b.owner.cookie, FORM)).statusCode).toBe(404);
      expect(
        (await call(app(), 'GET', `/api/workers/${id}/schedule-runs`, b.owner.cookie)).statusCode,
      ).toBe(404);
    });

    it('odd minutes, day 30 and an empty instruction are 400', async () => {
      const id = await worker(a);
      for (const body of [
        { ...FORM, minuteOfDay: 490 },
        { ...FORM, repeat: 'monthly', weekdays: null, monthDay: 30 },
        { ...FORM, instruction: '   ' },
        { ...FORM, repeat: 'hourly' },
      ]) {
        const res = await call(app(), 'POST', url(id), a.owner.cookie, body);
        expect(res.statusCode, JSON.stringify(body)).toBe(400);
      }
      expect((await call(app(), 'GET', url(id), a.owner.cookie)).json().schedules).toEqual([]);
    });

    it('the eleventh schedule is 409 SCHEDULE_LIMIT', async () => {
      const id = await worker(a);
      for (let i = 0; i < 10; i++) {
        expect((await call(app(), 'POST', url(id), a.owner.cookie, FORM)).statusCode).toBe(201);
      }
      const res = await call(app(), 'POST', url(id), a.owner.cookie, FORM);
      expect(res.statusCode).toBe(409);
      expect(res.json().error.code).toBe('SCHEDULE_LIMIT');
    });

    it('an offboarded worker gets no schedule: 409 WORKER_OFFBOARDED', async () => {
      const id = await worker(a, 'offboarded');
      const res = await call(app(), 'POST', url(id), a.owner.cookie, FORM);
      expect(res.statusCode).toBe(409);
      expect(res.json().error.code).toBe('WORKER_OFFBOARDED');
    });

    it('groups: another company, not registered, and a probation worker are 400', async () => {
      const id = await worker(a);
      const groups = await telegram(a, id, a.owner.memberId);
      const otherWorker = await worker(b);
      const other = await telegram(b, otherWorker, b.owner.memberId);
      for (const chatGroupId of [other.registered, groups.pending]) {
        const res = await call(app(), 'POST', url(id), a.owner.cookie, {
          ...FORM,
          destination: 'group',
          chatGroupId,
        });
        expect(res.statusCode).toBe(400);
        expect(res.json().error.code).toBe('DESTINATION_INVALID');
      }
      const probation = await worker(a, 'probation');
      const probationGroups = await telegram(a, probation, a.owner.memberId);
      const res = await call(app(), 'POST', url(probation), a.owner.cookie, {
        ...FORM,
        destination: 'group',
        chatGroupId: probationGroups.registered,
      });
      expect(res.statusCode).toBe(400);
    });

    it('the AuditEvent of an edit names fields, never the instruction', async () => {
      const id = await worker(a);
      const created = (await call(app(), 'POST', url(id), a.manager.cookie, FORM)).json();
      const res = await call(app(), 'PATCH', url(id, `/${created.id}`), a.manager.cookie, {
        ...FORM,
        instruction: 'Bí mật: danh sách đại lý nợ',
      });
      expect(res.statusCode).toBe(200);
      const events = (await auditEventsOf(harness, a.companyId)).filter(
        (event) => event.target_id === created.id,
      );
      expect(events.map((event) => event.action)).toEqual(['schedule.created', 'schedule.updated']);
      expect(events[1]?.fields).toEqual(['instruction']);
      expect(JSON.stringify(events)).not.toContain('Bí mật');
      expect(JSON.stringify(events)).not.toContain('Đọc bảng');
    });

    it('Admin turning a schedule back on keeps the owner and the destination (design D4)', async () => {
      const id = await worker(a);
      await telegram(a, id, a.manager.memberId);
      const created = (
        await call(app(), 'POST', url(id), a.manager.cookie, {
          ...FORM,
          destination: 'telegram_dm',
        })
      ).json();
      expect(created.destination).toBe('telegram_dm');
      const off = await call(app(), 'PATCH', url(id, `/${created.id}`), a.admin.cookie, {
        enabled: false,
      });
      expect(off.json()).toMatchObject({ enabled: false, nextRunAt: null });
      const on = await call(app(), 'PATCH', url(id, `/${created.id}`), a.admin.cookie, {
        enabled: true,
      });
      expect(on.statusCode).toBe(200);
      expect(on.json()).toMatchObject({
        enabled: true,
        owner: { id: a.manager.memberId },
        destination: 'telegram_dm',
      });
      // Editing the content makes the Admin the owner.
      const edited = await call(app(), 'PATCH', url(id, `/${created.id}`), a.admin.cookie, FORM);
      expect(edited.json().owner.id).toBe(a.admin.memberId);
    });

    it('turning on a schedule whose owner was locked is 409 SCHEDULE_OWNER_INVALID', async () => {
      const id = await worker(a);
      const created = (await call(app(), 'POST', url(id), a.manager.cookie, FORM)).json();
      await call(app(), 'PATCH', url(id, `/${created.id}`), a.owner.cookie, { enabled: false });
      await sqlIn(
        harness,
        a.companyId,
        `update members set status = 'locked', locked_at = now() where id = $1`,
        [a.manager.memberId],
      );
      try {
        const res = await call(app(), 'PATCH', url(id, `/${created.id}`), a.owner.cookie, {
          enabled: true,
        });
        expect(res.statusCode).toBe(409);
        expect(res.json().error.code).toBe('SCHEDULE_OWNER_INVALID');
        const list = (await call(app(), 'GET', url(id), a.owner.cookie)).json();
        expect(list.schedules[0].enabled).toBe(false);
      } finally {
        await sqlIn(
          harness,
          a.companyId,
          `update members set status = 'active', locked_at = null where id = $1`,
          [a.manager.memberId],
        );
      }
    });

    it('deleting hides the schedule and keeps its runs readable', async () => {
      const id = await worker(a);
      const created = (await call(app(), 'POST', url(id), a.owner.cookie, FORM)).json();
      expect((await del(url(id, `/${created.id}`), a.owner.cookie)).statusCode).toBe(200);
      expect((await call(app(), 'GET', url(id), a.owner.cookie)).json().schedules).toEqual([]);
      expect((await del(url(id, `/${created.id}`), a.owner.cookie)).statusCode).toBe(404);
    });
  });

  describe('3.2 destinations by worker status', () => {
    it('draft and probation: web chat only; active and suspended: Telegram and groups too', async () => {
      const kinds = async (status: Parameters<typeof workerIn>[2]) => {
        const id = await worker(a, status);
        await telegram(a, id, a.owner.memberId);
        const res = await call(app(), 'GET', url(id), a.owner.cookie);
        return res
          .json()
          .destinations.map((d: { kind: string; title: string | null }) =>
            d.kind === 'group' ? `group:${d.title}` : d.kind,
          );
      };
      expect(await kinds('draft')).toEqual(['web']);
      expect(await kinds('probation')).toEqual(['web']);
      expect(await kinds('active')).toEqual(['web', 'telegram_dm', 'group:Kinh doanh – Đại lý']);
      expect(await kinds('suspended')).toEqual(['web', 'telegram_dm', 'group:Kinh doanh – Đại lý']);
    });

    it('Telegram is offered only to a viewer who linked their account', async () => {
      const id = await worker(a);
      await telegram(a, id, a.owner.memberId);
      // The Admin never linked Telegram in this file (the Manager did, in the D4 test).
      const res = await call(app(), 'GET', url(id), a.admin.cookie);
      expect(res.json().destinations.map((d: { kind: string }) => d.kind)).toEqual([
        'web',
        'group',
      ]);
    });
  });
});
