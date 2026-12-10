import { notifySkillBuilder, releaseSession, vietnamDay, withCompany } from '@dw/db';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { startChatListener } from '../src/chat/listener.ts';
import {
  auditEventsOf,
  type Harness,
  makeApp,
  startHarness,
  WEB_ORIGIN,
} from './support/harness.ts';
import { call, type OrgTenant, type Person, seedOrg, sqlIn } from './support/org.ts';
import { giveCredit } from './support/platform.ts';
import { throughReview } from './support/reviews.ts';
import {
  approve,
  approvedSkill,
  assign,
  createSkill,
  detailOf,
  edit,
  raw,
  skillMd,
  skillName,
  submit,
  zipOf,
} from './support/skills.ts';
import { workerIn } from './support/workers.ts';

/** Skill builder api (change add-skill-builder-vi tasks 6.1, 6.2; spec skill-builder). */

const STORY = 'Xác nhận đơn đại lý\nKhi đại lý nhắn đặt hàng, em xem tồn kho rồi báo lại.';
const base = '/api/skill-builder/sessions';
/** An .xlsx is a zip: the file check reads its signature. */
const XLSX = zipOf({ '[Content_Types].xml': '<Types/>' });

describe('skill builder api (tasks 6.1, 6.2)', () => {
  let harness: Harness;
  let t: ReturnType<typeof makeApp>;
  let a: OrgTenant;
  let b: OrgTenant;

  const open = async (person: Person, body: unknown = { story: STORY }) =>
    call(t.app, 'POST', base, person.cookie, body);

  const opened = async (person: Person, body?: unknown): Promise<string> => {
    const res = await open(person, body);
    if (res.statusCode !== 201) throw new Error(`open: ${res.statusCode} ${res.body}`);
    return res.json().id as string;
  };

  const view = async (person: Person, id: string) => {
    const res = await call(t.app, 'GET', `${base}/${id}`, person.cookie);
    if (res.statusCode !== 200) throw new Error(`view: ${res.statusCode} ${res.body}`);
    return res.json();
  };

  const sessionRow = async (companyId: string, id: string) =>
    (
      await sqlIn(
        harness,
        companyId,
        'select id, skill_md, draft_revision, busy_token, spent_vnd, trial_count from skill_builder_sessions where id = $1',
        [id],
      )
    )[0];

  /** Marks the session started and free again, as after a finished turn. */
  const settle = (companyId: string, id: string, extra = '') =>
    sqlIn(
      harness,
      companyId,
      `update skill_builder_sessions set started = true, busy_token = null, busy_since = null,
         busy_until = null ${extra} where id = $1`,
      [id],
    );

  const upload = (person: Person, id: string, path: string, body: string | Buffer) =>
    raw(
      t.app,
      'PUT',
      `${base}/${id}/files/${path}`,
      person.cookie,
      typeof body === 'string' ? Buffer.from(body) : body,
      'application/octet-stream',
    );

  const audits = async (companyId: string, action: string) =>
    (await auditEventsOf(harness, companyId)).filter((event) => event.action === action);

  beforeAll(async () => {
    harness = await startHarness();
    t = makeApp(harness);
    a = await seedOrg(t, harness, 'Gốm An Phú');
    b = await seedOrg(t, harness, 'Công ty B');
    await giveCredit(harness, a.companyId, 500_000);
    await giveCredit(harness, b.companyId, 500_000);
  });

  afterAll(async () => {
    await t?.app.close();
    await harness?.stop();
  });

  beforeEach(() => {
    t.skillBuilderQueue.jobs.length = 0;
  });

  describe('Mở phiên, file đi kèm, bắt đầu (6.1)', () => {
    it('Nhân viên mở phiên, thêm file, bắt đầu → 201, 0đ / 20.000đ, job lượt 1', async () => {
      const id = await opened(a.member);
      const uploaded = await upload(a.member, id, 'references/bang-gia-2026.xlsx', XLSX);
      expect(uploaded.statusCode).toBe(200);
      const start = await call(t.app, 'POST', `${base}/${id}/start`, a.member.cookie);
      expect(start.statusCode).toBe(202);
      expect(t.skillBuilderQueue.jobs).toEqual([
        expect.objectContaining({
          kind: 'turn',
          turn: 'start',
          companyId: a.companyId,
          sessionId: id,
        }),
      ]);
      const state = await view(a.member, id);
      expect(state).toMatchObject({
        mode: 'create',
        started: true,
        busy: true,
        cost: { spentVnd: 0, maxVnd: 20_000, trialCount: 0, maxTrials: 10 },
        files: [{ path: 'references/bang-gia-2026.xlsx', size: XLSX.length }],
      });
      expect(state.checks.fileCount).toBe(1);
      expect(state.checks.missing.count).toBeGreaterThan(0);
      // No AuditEvent for opening a session (spec "Nhật ký trình tạo kỹ năng").
      expect(await audits(a.companyId, 'skill_builder.session_ended')).toEqual([]);
    });

    it('file .exe → 422 như khi nhập .zip, phiên không có thêm file', async () => {
      const id = await opened(a.member);
      const res = await upload(a.member, id, 'tools/setup.exe', 'MZ');
      expect(res.statusCode).toBe(422);
      expect(res.json().error.code).toBe('PACKAGE_INVALID');
      expect((await view(a.member, id)).files).toEqual([]);
    });

    it('công ty hết credit → 402, không tạo phiên', async () => {
      const c = await seedOrg(t, harness, 'Công ty hết tiền');
      const res = await open(c.member);
      expect(res.statusCode).toBe(402);
      expect(res.json().error.code).toBe('CREDIT_EXHAUSTED');
      expect(
        await sqlIn(harness, c.companyId, 'select id from skill_builder_sessions', []),
      ).toEqual([]);
    });

    it('đã dùng 100.000đ hôm nay → 409 khi mở phiên; người khác cùng công ty vẫn mở được', async () => {
      await sqlIn(
        harness,
        a.companyId,
        `insert into skill_builder_usage (company_id, member_id, day, spent_vnd, sessions)
         values ($1, $2, $3, 100000, 3)
         on conflict (company_id, member_id, day) do update set spent_vnd = 100000`,
        [a.companyId, a.manager.memberId, vietnamDay(new Date())],
      );
      const res = await open(a.manager);
      expect(res.statusCode).toBe(409);
      expect(res.json().error.code).toBe('DAILY_CAP');
      expect((await open(a.admin)).statusCode).toBe(201);
    });

    it('mở phiên thứ hai → phiên cũ và file của nó bị xoá', async () => {
      const first = await opened(a.admin);
      await upload(a.admin, first, 'references/a.md', 'A');
      const second = await opened(a.admin);
      expect((await call(t.app, 'GET', `${base}/${first}`, a.admin.cookie)).statusCode).toBe(404);
      expect(
        await sqlIn(
          harness,
          a.companyId,
          'select 1 from skill_builder_files where session_id = $1',
          [first],
        ),
      ).toEqual([]);
      expect((await view(a.admin, second)).files).toEqual([]);
    });

    it('bỏ phiên → 204, lệnh sau trả 404; phiên chưa tiêu gì không có AuditEvent', async () => {
      const id = await opened(a.member);
      expect((await call(t.app, 'DELETE', `${base}/${id}`, a.member.cookie)).statusCode).toBe(204);
      expect((await call(t.app, 'GET', `${base}/${id}`, a.member.cookie)).statusCode).toBe(404);
      expect((await call(t.app, 'POST', `${base}/${id}/start`, a.member.cookie)).statusCode).toBe(
        404,
      );
      expect(await audits(a.companyId, 'skill_builder.session_ended')).toEqual([]);
    });

    it('bỏ phiên đã tiêu 4.100đ, chạy thử 2 lần → đúng một AuditEvent kết thúc phiên', async () => {
      const c = await seedOrg(t, harness, 'Công ty nhật ký');
      await giveCredit(harness, c.companyId, 100_000);
      const id = await opened(c.member);
      await sqlIn(
        harness,
        c.companyId,
        'update skill_builder_sessions set spent_vnd = 4100, trial_count = 2 where id = $1',
        [id],
      );
      await call(t.app, 'DELETE', `${base}/${id}`, c.member.cookie);
      const events = await audits(c.companyId, 'skill_builder.session_ended');
      expect(events).toHaveLength(1);
      expect(events[0]?.actor_member_id).toBe(c.member.memberId);
      const [row] = await sqlIn(
        harness,
        c.companyId,
        "select details from audit_events where action = 'skill_builder.session_ended'",
        [],
      );
      expect(row?.details).toEqual({
        reason: 'discarded',
        spentVnd: 4100,
        trials: 2,
        mode: 'create',
      });
    });
  });

  describe('Phiên sửa (6.1)', () => {
    it('kỹ năng có v2 đang dùng, v3 chờ duyệt → phiên bắt đầu từ v3; thêm file → 422', async () => {
      const name = skillName('lap-bao-gia');
      const skill = await approvedSkill(t.app, a.owner.cookie, { name });
      expect(
        (await edit(t.app, a.owner.cookie, skill.id, skillMd(name, '# Báo giá v2\n'))).statusCode,
      ).toBe(200);
      expect((await submit(t.app, a.owner.cookie, skill.id)).statusCode).toBe(200);
      expect(
        await throughReview(t.app, a.owner.cookie, () =>
          approve(t.app, a.owner.cookie, skill.id, 2),
        ),
      ).toBe(200);
      await edit(t.app, a.owner.cookie, skill.id, skillMd(name, '# Báo giá v3\n'));
      expect((await submit(t.app, a.owner.cookie, skill.id)).statusCode).toBe(200);

      const id = await opened(a.member, { skillId: skill.id });
      const state = await view(a.member, id);
      expect(state.mode).toBe('edit');
      expect(state.skillMd).toContain('# Báo giá v3');
      const [row] = await sqlIn(
        harness,
        a.companyId,
        'select v.number from skill_builder_sessions s join skill_versions v on v.id = s.base_version_id where s.id = $1',
        [id],
      );
      expect(row?.number).toBe(3);

      const file = await upload(a.member, id, 'references/them.md', 'x');
      expect(file.statusCode).toBe(422);
      expect(file.json().error.code).toBe('EDIT_FILES_LOCKED');

      // name cannot change in an edit session.
      const renamed = await call(t.app, 'PUT', `${base}/${id}/draft`, a.member.cookie, {
        skillMd: skillMd(`${name}-2`),
        revision: state.revision,
      });
      expect(renamed.statusCode).toBe(422);
      expect(renamed.json().error.code).toBe('NAME_IMMUTABLE');
      expect((await view(a.member, id)).skillMd).toContain('# Báo giá v3');
    });

    it('người công ty A mở phiên sửa với id kỹ năng công ty B → 404, không tạo phiên', async () => {
      const skill = await createSkill(t.app, b.owner.cookie, skillMd(skillName('cua-b')));
      const before = await sqlIn(
        harness,
        a.companyId,
        'select id from skill_builder_sessions where member_id = $1',
        [a.manager.memberId],
      );
      const res = await open(a.manager, { skillId: skill });
      expect(res.statusCode).toBe(404);
      const after = await sqlIn(
        harness,
        a.companyId,
        'select id from skill_builder_sessions where member_id = $1',
        [a.manager.memberId],
      );
      expect(after).toEqual(before);
    });
  });

  describe('Bản gốc, thay đổi theo dòng, hết hạn (change add-skill-builder-ui 1.1)', () => {
    const steps = (third: string) =>
      `# Báo giá\n\n## Các bước\n1. Chào khách.\n2. Ghi tên món.\n${third}\n4. Cảm ơn khách.\n`;

    it('phiên sửa từ v3 chờ duyệt → base {3, pending}, sửa bước 3 → +3 −2; phiên tạo mới không có', async () => {
      const name = skillName('ban-goc');
      const skill = await approvedSkill(t.app, a.owner.cookie, { name });
      await edit(t.app, a.owner.cookie, skill.id, skillMd(name, '# v2\n'));
      expect((await submit(t.app, a.owner.cookie, skill.id)).statusCode).toBe(200);
      expect(
        await throughReview(t.app, a.owner.cookie, () =>
          approve(t.app, a.owner.cookie, skill.id, 2),
        ),
      ).toBe(200);
      const v3 = skillMd(name, steps('3. Viết lời chúc\n   thật ngắn gọn.'));
      await edit(t.app, a.owner.cookie, skill.id, v3);
      const sent = await submit(t.app, a.owner.cookie, skill.id);
      expect(sent.statusCode, sent.body).toBe(200);

      const id = await opened(a.member, { skillId: skill.id });
      const opened3 = await view(a.member, id);
      expect(opened3.base).toEqual({ number: 3, status: 'pending' });
      expect(opened3.diff).toMatchObject({ added: 0, removed: 0 });

      const changed = skillMd(
        name,
        steps('3. Viết lời chúc\n   thật ngắn gọn.\n   Thêm tên khách.'),
      ).replace('3. Viết lời chúc\n   thật ngắn', '3. Viết lời chúc mừng\n   thật vui và ngắn');
      const put = await call(t.app, 'PUT', `${base}/${id}/draft`, a.member.cookie, {
        skillMd: changed,
        revision: opened3.revision,
      });
      expect(put.statusCode).toBe(200);
      const state = await view(a.member, id);
      expect(state.diff.added).toBe(3);
      expect(state.diff.removed).toBe(2);
      const stepThree = state.diff.lines.filter(
        (line: { op: string; text: string }) => line.op !== 'same',
      );
      expect(stepThree.map((line: { op: string }) => line.op)).toEqual([
        'del',
        'del',
        'add',
        'add',
        'add',
      ]);
      expect(stepThree[0].text).toBe('3. Viết lời chúc');

      // Another company, and the Owner of the same company, never see it.
      expect((await call(t.app, 'GET', `${base}/${id}`, b.owner.cookie)).statusCode).toBe(404);
      expect((await call(t.app, 'GET', `${base}/${id}`, a.owner.cookie)).statusCode).toBe(404);

      const created = await opened(a.member);
      const fresh = await view(a.member, created);
      expect(fresh.base).toBeNull();
      expect(fresh.diff).toBeNull();
    });

    it('expiresAt = lần thao tác cuối + 2 giờ, dời theo khi runner xong lượt', async () => {
      const id = await opened(a.member);
      await sqlIn(
        harness,
        a.companyId,
        `update skill_builder_sessions set last_active_at = '2026-12-10T02:00:00Z',
           busy_token = '7d2b6a3e-1f4c-4a8b-9c0d-2e3f4a5b6c7d', busy_since = '2026-12-10T02:00:00Z' where id = $1`,
        [id],
      );
      expect((await view(a.member, id)).expiresAt).toBe('2026-12-10T04:00:00.000Z');
      await withCompany(harness.database, a.companyId, (tx) =>
        releaseSession(tx, {
          id,
          token: '7d2b6a3e-1f4c-4a8b-9c0d-2e3f4a5b6c7d',
          now: new Date('2026-12-10T02:01:00Z'),
        }),
      );
      expect((await view(a.member, id)).expiresAt).toBe('2026-12-10T04:01:00.000Z');
      expect((await call(t.app, 'GET', `${base}/${id}`, b.member.cookie)).statusCode).toBe(404);
    });
  });

  describe('Phiên thuộc riêng một người (6.1)', () => {
    it('Owner đọc phiên của Nhân viên → 404; người công ty B dùng id phiên công ty A → 404, phiên không đổi', async () => {
      const id = await opened(a.member);
      const before = await sessionRow(a.companyId, id);
      expect((await call(t.app, 'GET', `${base}/${id}`, a.owner.cookie)).statusCode).toBe(404);
      for (const [method, url, body] of [
        ['GET', `${base}/${id}`, undefined],
        ['POST', `${base}/${id}/start`, undefined],
        ['PUT', `${base}/${id}/draft`, { skillMd: skillMd('xam-nhap'), revision: 0 }],
        ['POST', `${base}/${id}/save`, { revision: 0 }],
        ['DELETE', `${base}/${id}`, undefined],
      ] as const) {
        const res = await call(t.app, method, url, b.owner.cookie, body);
        expect(res.statusCode, `${method} ${url}`).toBe(404);
      }
      expect((await upload(b.member, id, 'references/x.md', 'x')).statusCode).toBe(404);
      expect(await sessionRow(a.companyId, id)).toEqual(before);
      expect(t.skillBuilderQueue.jobs).toEqual([]);
    });
  });

  describe('Lệnh, sửa tay, dữ liệu giả, trần (6.1)', () => {
    it('gửi khi đang bận → 409; clientMessageId gửi lại không tạo job mới', async () => {
      const id = await opened(a.member);
      await call(t.app, 'POST', `${base}/${id}/start`, a.member.cookie);
      const busy = await call(t.app, 'POST', `${base}/${id}/messages`, a.member.cookie, {
        text: 'Giá lấy từ sheet',
        clientMessageId: 'm1',
      });
      expect(busy.statusCode).toBe(409);
      expect(busy.json().error.code).toBe('BUSY');

      await settle(a.companyId, id);
      const message = { text: 'Giá lấy từ sheet', clientMessageId: 'm2' };
      expect(
        (await call(t.app, 'POST', `${base}/${id}/messages`, a.member.cookie, message)).statusCode,
      ).toBe(202);
      await settle(a.companyId, id);
      expect(
        (await call(t.app, 'POST', `${base}/${id}/messages`, a.member.cookie, message)).statusCode,
      ).toBe(202);
      expect(
        t.skillBuilderQueue.jobs.map((job) => (job.kind === 'turn' ? job.turn : job.kind)),
      ).toEqual(['start', 'answer']);
      const answers = (await view(a.member, id)).transcript.filter(
        (entry: { kind: string }) => entry.kind === 'answer',
      );
      expect(answers).toHaveLength(1);
    });

    it('sửa tay hợp lệ → revision mới; sửa dựa trên bản cũ → 409, bản mới được giữ', async () => {
      const id = await opened(a.member);
      const name = skillName('sua-tay');
      const first = await call(t.app, 'PUT', `${base}/${id}/draft`, a.member.cookie, {
        skillMd: skillMd(name),
        revision: 0,
      });
      expect(first.statusCode).toBe(200);
      expect(first.json().revision).toBe(1);
      const stale = await call(t.app, 'PUT', `${base}/${id}/draft`, a.member.cookie, {
        skillMd: skillMd(name, '# Cũ\n'),
        revision: 0,
      });
      expect(stale.statusCode).toBe(409);
      expect(stale.json().error.code).toBe('DRAFT_CHANGED');
      expect((await view(a.member, id)).skillMd).toBe(skillMd(name));
    });

    it('6 bộ dữ liệu giả → 422; sửa và xoá một bộ', async () => {
      const id = await opened(a.member);
      const set = { label: 'Đơn 1', input: 'Đặt 10 thùng', toolData: 'SP01 | 12.000đ' };
      for (let n = 0; n < 5; n += 1) {
        expect(
          (await call(t.app, 'POST', `${base}/${id}/test-data`, a.member.cookie, set)).statusCode,
        ).toBe(201);
      }
      const sixth = await call(t.app, 'POST', `${base}/${id}/test-data`, a.member.cookie, set);
      expect(sixth.statusCode).toBe(422);
      expect(sixth.json().error.code).toBe('TEST_DATA_LIMIT');
      const [first] = (await view(a.member, id)).testData;
      const changed = await call(
        t.app,
        'PUT',
        `${base}/${id}/test-data/${first.id}`,
        a.member.cookie,
        {
          ...set,
          label: 'Đơn đã sửa',
        },
      );
      expect(changed.statusCode).toBe(200);
      expect(changed.json().testData[0]).toMatchObject({ label: 'Đơn đã sửa', author: 'user' });
      const removed = await call(
        t.app,
        'DELETE',
        `${base}/${id}/test-data/${first.id}`,
        a.member.cookie,
      );
      expect(removed.json().testData).toHaveLength(4);
    });

    it('chạm trần 20.000đ → 409, không job; 10 lần chạy thử → 409; vẫn sửa tay được', async () => {
      const id = await opened(a.member);
      await call(t.app, 'POST', `${base}/${id}/test-data`, a.member.cookie, {
        label: 'Đơn',
        input: 'Đặt hàng',
        toolData: '',
      });
      const [set] = (await view(a.member, id)).testData;
      await settle(a.companyId, id, ', spent_vnd = 20000');
      const capped = await call(t.app, 'POST', `${base}/${id}/messages`, a.member.cookie, {
        text: 'thêm',
        clientMessageId: 'c1',
      });
      expect(capped.statusCode).toBe(409);
      expect(capped.json().error.code).toBe('SESSION_CAP');

      await settle(a.companyId, id, ', spent_vnd = 100, trial_count = 10');
      const trial = await call(t.app, 'POST', `${base}/${id}/trials`, a.member.cookie, {
        testDataId: set.id,
      });
      expect(trial.statusCode).toBe(409);
      expect(trial.json().error.code).toBe('TRIAL_CAP');
      expect(t.skillBuilderQueue.jobs).toEqual([]);

      const manual = await call(t.app, 'PUT', `${base}/${id}/draft`, a.member.cookie, {
        skillMd: skillMd(skillName('van-sua-duoc')),
        revision: (await view(a.member, id)).revision,
      });
      expect(manual.statusCode).toBe(200);
    });

    it('chạy thử → 202 với job trial mang id bộ dữ liệu', async () => {
      const id = await opened(a.member);
      await call(t.app, 'POST', `${base}/${id}/test-data`, a.member.cookie, {
        label: 'Đơn',
        input: 'Đặt hàng',
        toolData: 'SP01',
      });
      const [set] = (await view(a.member, id)).testData;
      await settle(a.companyId, id);
      const res = await call(t.app, 'POST', `${base}/${id}/trials`, a.member.cookie, {
        testDataId: set.id,
      });
      expect(res.statusCode).toBe(202);
      expect(t.skillBuilderQueue.jobs).toEqual([
        expect.objectContaining({ kind: 'trial', testDataId: set.id, sessionId: id }),
      ]);
    });

    it('tên trùng → báo kèm tên hiển thị và gợi ý; chỉ xét công ty mình', async () => {
      const name = skillName('xac-nhan-don-dai-ly');
      await createSkill(t.app, b.owner.cookie, skillMd(name));
      const idA = await opened(a.member);
      await call(t.app, 'PUT', `${base}/${idA}/draft`, a.member.cookie, {
        skillMd: skillMd(name),
        revision: 0,
      });
      expect((await view(a.member, idA)).checks.name).toEqual({
        name,
        taken: false,
        takenTitle: null,
        suggestion: null,
      });
      const idB = await opened(b.member);
      await call(t.app, 'PUT', `${base}/${idB}/draft`, b.member.cookie, {
        skillMd: skillMd(name),
        revision: 0,
      });
      expect((await view(b.member, idB)).checks.name).toEqual({
        name,
        taken: true,
        takenTitle: 'Lập báo giá',
        suggestion: `${name}-2`,
      });
    });
  });

  describe('Lưu (6.2)', () => {
    it('lưu → kỹ năng Nháp v1 có SKILL.md + file, người tạo là người của phiên, phiên mất; AuditEvent 3 lần, 6.420đ', async () => {
      const id = await opened(a.member);
      const name = skillName('xac-nhan-don');
      // Markers left in the draft do not block saving.
      const md = skillMd(name, '# Xác nhận đơn\n\n## Cần có\n\n- [CẦN BỔ SUNG: bảng tồn kho]\n');
      await call(t.app, 'PUT', `${base}/${id}/draft`, a.member.cookie, {
        skillMd: md,
        revision: 0,
      });
      await upload(a.member, id, 'references/mau.md', 'Mẫu tin');
      await sqlIn(
        harness,
        a.companyId,
        'update skill_builder_sessions set spent_vnd = 6420, trial_count = 3 where id = $1',
        [id],
      );
      const res = await call(t.app, 'POST', `${base}/${id}/save`, a.member.cookie, { revision: 1 });
      expect(res.statusCode).toBe(201);
      const skillId = res.json().skillId as string;
      const detail = await detailOf(t.app, a.member.cookie, skillId);
      expect(detail).toMatchObject({ name, status: 'draft', draftNumber: 1, currentNumber: null });
      const files = await sqlIn(
        harness,
        a.companyId,
        'select f.path from skill_version_files f join skill_versions v on v.id = f.version_id where v.skill_id = $1 order by f.path',
        [skillId],
      );
      expect(files.map((row) => row.path)).toEqual(['SKILL.md', 'references/mau.md']);
      const [creator] = await sqlIn(
        harness,
        a.companyId,
        'select created_by_member_id from skills where id = $1',
        [skillId],
      );
      expect(creator?.created_by_member_id).toBe(a.member.memberId);
      expect((await call(t.app, 'GET', `${base}/${id}`, a.member.cookie)).statusCode).toBe(404);
      const [event] = await sqlIn(
        harness,
        a.companyId,
        "select actor_member_id, details from audit_events where action = 'skill.created_from_builder' and target_id = $1",
        [skillId],
      );
      expect(event).toEqual({
        actor_member_id: a.member.memberId,
        details: { trials: 3, spentVnd: 6420 },
      });
      // Saved, so no "ended" event for this session.
      expect(
        (await audits(a.companyId, 'skill_builder.session_ended')).filter(
          (event) => event.target_id === id,
        ),
      ).toEqual([]);

      // A skill saved from the builder has no approved version: an official worker cannot get it.
      const worker = await workerIn(t, a, 'active');
      const assigned = await assign(t.app, a.owner.cookie, worker, skillId);
      expect(assigned.statusCode).toBe(409);
      expect(assigned.json().error.code).toBe('SKILL_NOT_APPROVED');
    });

    it('tên đã có → 409, phiên còn nguyên', async () => {
      const name = skillName('trung-ten');
      await createSkill(t.app, a.owner.cookie, skillMd(name));
      const id = await opened(a.member);
      await call(t.app, 'PUT', `${base}/${id}/draft`, a.member.cookie, {
        skillMd: skillMd(name),
        revision: 0,
      });
      const res = await call(t.app, 'POST', `${base}/${id}/save`, a.member.cookie, { revision: 1 });
      expect(res.statusCode).toBe(409);
      expect(res.json().error.code).toBe('NAME_TAKEN');
      expect((await view(a.member, id)).skillMd).toBe(skillMd(name));
    });

    it('lưu phiên sửa từ v3 → v4 nháp có đúng file của v3, version đang dùng vẫn v2; có người lưu trước → 409', async () => {
      const name = skillName('lap-bao-gia');
      const skill = await approvedSkill(t.app, a.owner.cookie, { name });
      await edit(t.app, a.owner.cookie, skill.id, skillMd(name, '# Báo giá v2\n'));
      await submit(t.app, a.owner.cookie, skill.id);
      await throughReview(t.app, a.owner.cookie, () => approve(t.app, a.owner.cookie, skill.id, 2));
      await edit(t.app, a.owner.cookie, skill.id, skillMd(name, '# Báo giá v3\n'));
      await raw(
        t.app,
        'PUT',
        `/api/skills/${skill.id}/draft/files/references/bang-gia-mau.md?revision=1`,
        a.owner.cookie,
        Buffer.from('Bảng giá v3'),
        'application/octet-stream',
      );
      expect((await submit(t.app, a.owner.cookie, skill.id)).statusCode).toBe(200);

      // Somebody else opens a newer draft after the session started → 409, session kept.
      const stale = await opened(a.admin, { skillId: skill.id });
      const id = await opened(a.member, { skillId: skill.id });
      const state = await view(a.member, id);
      const md = state.skillMd.replace('# Báo giá v3', '# Báo giá v4');
      await call(t.app, 'PUT', `${base}/${id}/draft`, a.member.cookie, {
        skillMd: md,
        revision: 0,
      });
      const saved = await call(t.app, 'POST', `${base}/${id}/save`, a.member.cookie, {
        revision: 1,
      });
      expect(saved.statusCode).toBe(200);
      expect(saved.json()).toMatchObject({ mode: 'edit', skillId: skill.id, number: 4 });
      const files = await sqlIn(
        harness,
        a.companyId,
        `select f.path from skill_version_files f join skill_versions v on v.id = f.version_id
          where v.skill_id = $1 and v.number = 4 order by f.path`,
        [skill.id],
      );
      expect(files.map((row) => row.path)).toEqual(['SKILL.md', 'references/bang-gia-mau.md']);
      const after = await detailOf(t.app, a.owner.cookie, skill.id);
      expect(after.currentNumber).toBe(2);
      expect(after.draftNumber).toBe(4);
      expect(await audits(a.companyId, 'skill.draft_edited_from_builder')).toHaveLength(1);

      const other = await view(a.admin, stale);
      const late = await call(t.app, 'POST', `${base}/${stale}/save`, a.admin.cookie, {
        revision: other.revision,
      });
      expect(late.statusCode).toBe(409);
      expect(late.json().error.code).toBe('SKILL_CHANGED');
      expect((await call(t.app, 'GET', `${base}/${stale}`, a.admin.cookie)).statusCode).toBe(200);
    });
  });

  describe('WebSocket (6.3)', () => {
    let wsUrl = '';
    beforeAll(async () => {
      const address = await t.app.listen({ port: 0, host: '127.0.0.1' });
      wsUrl = `${address.replace('http', 'ws')}/api/chat/ws`;
    });

    it('người của phiên nhận frame sau lượt; người khác cùng công ty đăng ký → bị từ chối, không nhận gì', async () => {
      const listener = startChatListener({
        connectionString: harness.pg.appUrl,
        onEvent: (event) => t.platform.chat.hub.dispatch(event),
        onBuilderEvent: (event) => t.platform.chat.hub.dispatchBuilder(event),
        logger: { info: () => {}, warn: () => {} },
      });
      try {
        for (let i = 0; i < 50 && !listener.healthy(); i += 1)
          await new Promise((r) => setTimeout(r, 50));
        await new Promise((r) => setTimeout(r, 200));
        const id = await opened(a.member);
        const mine = await connect(wsUrl, { cookie: a.member.cookie, origin: WEB_ORIGIN });
        const other = await connect(wsUrl, { cookie: a.owner.cookie, origin: WEB_ORIGIN });
        mine.socket.send(JSON.stringify({ type: 'subscribe', conversationId: `builder:${id}` }));
        other.socket.send(JSON.stringify({ type: 'subscribe', conversationId: `builder:${id}` }));
        await waitFor(() => mine.frames.length >= 1 && other.frames.length >= 1);
        expect(mine.frames[0]).toEqual({ type: 'subscribed', conversationId: `builder:${id}` });
        expect(other.frames[0]).toEqual({ type: 'error', code: 'NOT_FOUND' });

        // What the runner does at the end of a job.
        await withCompany(harness.database, a.companyId, (tx) =>
          notifySkillBuilder(tx, {
            companyId: a.companyId,
            sessionId: id,
            memberId: a.member.memberId,
            kind: 'turn',
          }),
        );
        await waitFor(() => mine.frames.length >= 2);
        expect(mine.frames[1]).toEqual({ type: 'builder', sessionId: id, kind: 'turn' });
        await new Promise((r) => setTimeout(r, 200));
        expect(other.frames).toHaveLength(1);
        mine.socket.close();
        other.socket.close();
      } finally {
        await listener.close();
      }
    });
  });
});

type Frame = { type: string; [key: string]: unknown };
type Client = { socket: WebSocket; frames: Frame[] };

/** A real WebSocket client (Node's built-in), as in chat.int.test.ts. */
function connect(url: string, headers: Record<string, string>): Promise<Client> {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url, { headers } as unknown as string[]);
    const frames: Frame[] = [];
    let opened = false;
    socket.addEventListener('message', (event) => frames.push(JSON.parse(String(event.data))));
    socket.addEventListener('open', () => {
      opened = true;
      resolve({ socket, frames });
    });
    socket.addEventListener('error', () => {
      if (!opened) reject(new Error('refused'));
    });
  });
}

async function waitFor(predicate: () => boolean, timeoutMs = 3_000): Promise<void> {
  const until = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() > until) throw new Error('timed out');
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}
