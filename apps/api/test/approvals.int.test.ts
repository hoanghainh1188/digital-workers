import { randomBytes, randomUUID } from 'node:crypto';
import { type FakeTelegram, startFakeTelegram } from '@dw/channels/testing-telegram';
import { DEFAULT_COALESCE_WINDOW, type RequiredGroup } from '@dw/core';
import {
  createApproval,
  insertMessage,
  joinOrCreateTask,
  lockConversation,
  openConversation,
  tasks,
  withCompany,
} from '@dw/db';
import { eq, sql } from '@dw/db/drizzle';
import { createRecordingApprovalQueue } from '@dw/db/queue';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { auditEventsOf, type Harness, makeApp, startHarness } from './support/harness.ts';
import { call, type OrgTenant, seedOrg, sqlIn } from './support/org.ts';
import { addAccounting, transition, type WorkerTenant, workerIn } from './support/workers.ts';

/** API of change add-approval-inbox (tasks 6.1–6.4, D10), with a fake Bot API for 6.3. */

const PUBLIC = 'https://dw.test';
const MANAGER: RequiredGroup = { approver: { kind: 'manager' }, reasons: [{ kind: 'probation' }] };
const PAYLOAD = {
  to: 'minhphat.dl@gmail.com',
  subject: 'Báo giá',
  body: 'Bình men lam 285.000đ',
  amountVnd: 285_000,
};

describe('approvals API (add-approval-inbox group 6)', () => {
  let harness: Harness;
  let fake: FakeTelegram;
  let t: ReturnType<typeof makeApp>;
  const approvalQueue = createRecordingApprovalQueue();
  let a: WorkerTenant;
  let b: OrgTenant;

  const app = () => t.app;
  const del = (url: string, cookie: string) =>
    app().inject({ method: 'DELETE', url, headers: { origin: 'http://localhost:5173', cookie } });

  /** An active worker of Kinh doanh whose manager is `managerMemberId`. */
  async function worker(org: OrgTenant, managerMemberId: string): Promise<string> {
    const id = await workerIn(t, org, 'active');
    await sqlIn(harness, org.companyId, 'update workers set manager_member_id = $1 where id = $2', [
      managerMemberId,
      id,
    ]);
    return id;
  }

  /** A pending Approval as the runner leaves it (Task waiting_approval). */
  async function pending(
    org: OrgTenant,
    workerId: string,
    assignerMemberId: string,
    groups: readonly RequiredGroup[] = [MANAGER],
  ): Promise<{ id: string; code: string; taskId: string; conversationId: string }> {
    return withCompany(harness.database, org.companyId, async (tx) => {
      const conversation = await openConversation(tx, org.companyId, workerId, assignerMemberId);
      await lockConversation(tx, conversation.id);
      const { task } = await joinOrCreateTask(tx, {
        companyId: org.companyId,
        workerId,
        conversationId: conversation.id,
        memberId: assignerMemberId,
        source: 'web',
        window: DEFAULT_COALESCE_WINDOW,
      });
      await insertMessage(tx, {
        companyId: org.companyId,
        conversationId: conversation.id,
        taskId: task.id,
        role: 'user',
        content: 'Gửi báo giá cho anh Phát',
      });
      await tx
        .update(tasks)
        .set({ status: 'running', startedAt: sql`now()` })
        .where(eq(tasks.id, task.id));
      const created = await createApproval(tx, {
        taskId: task.id,
        workerId,
        assignerMemberId,
        actionKey: 'demo.send',
        payload: { ...PAYLOAD, body: `${PAYLOAD.body} ${randomUUID()}` },
        groups,
      });
      if (created.kind !== 'created') throw new Error(created.kind);
      return {
        id: created.approval.id,
        code: created.approval.code,
        taskId: task.id,
        conversationId: conversation.id,
      };
    });
  }

  const statusOf = async (org: OrgTenant, id: string) =>
    (await sqlIn(harness, org.companyId, 'select status from approvals where id = $1', [id]))[0]
      ?.status;

  beforeAll(async () => {
    harness = await startHarness();
    fake = await startFakeTelegram();
    t = makeApp(harness, {
      approvalQueue,
      demoActions: true,
      channels: { publicBaseUrl: PUBLIC, telegramApiRoot: fake.apiRoot, linkReplyGapMs: 0 },
    });
    a = await addAccounting(t, harness, await seedOrg(t, harness, 'Gốm An Phú'));
    b = await seedOrg(t, harness, 'Công ty Bình Minh');
  });

  afterAll(async () => {
    await t?.app.close();
    await fake?.close();
    await harness?.stop();
  });

  beforeEach(() => {
    approvalQueue.jobs.length = 0;
    fake.reset();
  });

  describe('6.1 approval rules', () => {
    it('everyone who sees the worker sees its rules, with the virtual mandatory rule', async () => {
      const id = await worker(a, a.member.memberId);
      const res = await call(app(), 'GET', `/api/workers/${id}/approval-rules`, a.member.cookie);
      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.canManage).toBe(false);
      expect(body.rules).toEqual([
        expect.objectContaining({
          id: 'mandatory:demo.send',
          virtual: true,
          mandatory: true,
          sentence: expect.stringMatching(
            /^Khi .+ gửi tin thử ra ngoài \(luôn luôn\) thì cần người quản lý \(Hoàng Văn Việt\) duyệt\.$/,
          ),
        }),
        // Connector writes are in the catalog for every worker (change 9, spec approval-rules).
        expect.objectContaining({
          id: 'mandatory:google_sheets.sheets_append_rows',
          virtual: true,
        }),
        expect.objectContaining({
          id: 'mandatory:google_sheets.sheets_update_cells',
          virtual: true,
        }),
        // Change 10: sending email is high risk, its mandatory rule is "luôn luôn".
        expect.objectContaining({
          id: 'mandatory:email.email_send',
          virtual: true,
          condition: { kind: 'always' },
        }),
      ]);
      expect(body.actions.map((action: { key: string }) => action.key)).toEqual([
        'demo.send',
        'google_sheets.sheets_draft_append_rows',
        'google_sheets.sheets_draft_update_cells',
        'google_sheets.sheets_append_rows',
        'google_sheets.sheets_update_cells',
        'email.email_create_draft',
        'email.email_send',
      ]);
    });

    it('"Người quản lý là Nhân viên": 403 and an access.denied AuditEvent', async () => {
      const id = await worker(a, a.member.memberId);
      const res = await call(app(), 'POST', `/api/workers/${id}/approval-rules`, a.member.cookie, {
        actionKey: 'demo.send',
        condition: { kind: 'always' },
        approver: { kind: 'owner_admin' },
      });
      expect(res.statusCode).toBe(403);
      const audit = await auditEventsOf(harness, a.companyId);
      expect(audit.at(-1)).toMatchObject({
        action: 'access.denied',
        actor_member_id: a.member.memberId,
      });
    });

    it('"Trưởng phòng phòng khác": 403 and the rule stays', async () => {
      const id = await worker(a, a.manager.memberId);
      const res = await call(
        app(),
        'PATCH',
        `/api/workers/${id}/approval-rules/mandatory:demo.send`,
        a.accountingManager.cookie,
        { condition: { kind: 'external_recipient' }, approver: { kind: 'manager' } },
      );
      expect(res.statusCode).toBe(403);
      const rules = await sqlIn(
        harness,
        a.companyId,
        'select id from approval_rules where worker_id = $1',
        [id],
      );
      expect(rules).toHaveLength(0);
    });

    it('"Thêm quy tắc ngưỡng số": head of the department adds it; the sentence reads right; the log has no threshold', async () => {
      const id = await worker(a, a.manager.memberId);
      const res = await call(app(), 'POST', `/api/workers/${id}/approval-rules`, a.manager.cookie, {
        actionKey: 'demo.send',
        condition: { kind: 'amount_gt', gtVnd: 50_000_000 },
        approver: { kind: 'owner_admin' },
      });
      expect(res.statusCode).toBe(201);
      const list = (
        await call(app(), 'GET', `/api/workers/${id}/approval-rules`, a.manager.cookie)
      ).json();
      expect(list.canManage).toBe(true);
      expect(list.rules.map((rule: { sentence: string }) => rule.sentence)).toContainEqual(
        expect.stringMatching(
          /gửi tin thử ra ngoài với số tiền lớn hơn 50\.000\.000đ thì cần Owner hoặc Admin duyệt\.$/,
        ),
      );
      const audit = (await auditEventsOf(harness, a.companyId)).filter(
        (event) => event.action === 'approval_rule.created',
      );
      expect(audit).toHaveLength(1);
      expect(JSON.stringify(audit)).not.toContain('50000000');
    });

    it('a condition outside the action → 400; a locked approver → 400', async () => {
      const id = await worker(a, a.manager.memberId);
      const table = await call(app(), 'POST', `/api/workers/${id}/approval-rules`, a.owner.cookie, {
        actionKey: 'demo.send',
        condition: { kind: 'table', table: 'Công nợ' },
        approver: { kind: 'manager' },
      });
      expect(table.statusCode).toBe(400);
      expect(table.json().error.code).toBe('CONDITION_NOT_ALLOWED');
      await sqlIn(
        harness,
        a.companyId,
        "update members set status = 'locked', locked_at = now() where id = $1",
        [a.accountingMember.memberId],
      );
      const locked = await call(
        app(),
        'POST',
        `/api/workers/${id}/approval-rules`,
        a.owner.cookie,
        {
          actionKey: 'demo.send',
          condition: { kind: 'always' },
          approver: { kind: 'member', memberId: a.accountingMember.memberId },
        },
      );
      expect(locked.statusCode).toBe(400);
      await sqlIn(
        harness,
        a.companyId,
        "update members set status = 'active', locked_at = null where id = $1",
        [a.accountingMember.memberId],
      );
    });

    it('the mandatory rule: narrowed to external recipients, never deleted (409)', async () => {
      const id = await worker(a, a.manager.memberId);
      expect(
        (await del(`/api/workers/${id}/approval-rules/mandatory:demo.send`, a.owner.cookie))
          .statusCode,
      ).toBe(409);
      const narrowed = await call(
        app(),
        'PATCH',
        `/api/workers/${id}/approval-rules/mandatory:demo.send`,
        a.manager.cookie,
        { condition: { kind: 'external_recipient' }, approver: { kind: 'manager' } },
      );
      expect(narrowed.statusCode).toBe(200);
      const stored = narrowed.json().id as string;
      const [row] = await sqlIn(
        harness,
        a.companyId,
        'select mandatory, condition from approval_rules where id = $1',
        [stored],
      );
      expect(row).toMatchObject({ mandatory: true, condition: { kind: 'external_recipient' } });
      expect(
        (await del(`/api/workers/${id}/approval-rules/${stored}`, a.owner.cookie)).statusCode,
      ).toBe(409);
      const threshold = await call(
        app(),
        'PATCH',
        `/api/workers/${id}/approval-rules/${stored}`,
        a.owner.cookie,
        { condition: { kind: 'amount_gt', gtVnd: 1 }, approver: { kind: 'manager' } },
      );
      expect(threshold.statusCode).toBe(400);
    });

    it('sending email: the mandatory rule cannot be narrowed to external recipients (400)', async () => {
      const id = await worker(a, a.manager.memberId);
      const narrowed = await call(
        app(),
        'PATCH',
        `/api/workers/${id}/approval-rules/mandatory:email.email_send`,
        a.owner.cookie,
        { condition: { kind: 'external_recipient' }, approver: { kind: 'manager' } },
      );
      expect(narrowed.statusCode).toBe(400);
      expect(
        await sqlIn(harness, a.companyId, 'select id from approval_rules where worker_id = $1', [
          id,
        ]),
      ).toEqual([]);
    });

    it("another company's worker → 404, as if it did not exist", async () => {
      const id = await worker(a, a.manager.memberId);
      expect(
        (await call(app(), 'GET', `/api/workers/${id}/approval-rules`, b.owner.cookie)).statusCode,
      ).toBe(404);
      expect(
        (await call(app(), 'GET', `/api/approval-actions?workerId=${id}`, b.owner.cookie))
          .statusCode,
      ).toBe(404);
    });
  });

  describe('6.2 the inbox and decisions', () => {
    it('someone without the right to approve is refused (required test): 403, AuditEvent, still pending, nothing executed', async () => {
      const id = await worker(a, a.manager.memberId);
      const approval = await pending(a, id, a.member.memberId);
      const res = await call(
        app(),
        'POST',
        `/api/approvals/${approval.id}/approve`,
        a.member.cookie,
        {},
      );
      expect(res.statusCode).toBe(403);
      expect(await statusOf(a, approval.id)).toBe('pending');
      expect(approvalQueue.jobs.filter((job) => job.kind === 'execute')).toHaveLength(0);
      const audit = await auditEventsOf(harness, a.companyId);
      expect(audit.at(-1)).toMatchObject({
        action: 'access.denied',
        target_type: 'approval',
        target_id: approval.id,
        actor_member_id: a.member.memberId,
      });
      // Owner who is not the manager does not stand in (#177).
      const owner = await call(
        app(),
        'POST',
        `/api/approvals/${approval.id}/approve`,
        a.owner.cookie,
        {},
      );
      expect(owner.statusCode).toBe(403);
    });

    it('who sees what: approver and assigner see it, an unrelated Owner gets 404 (#190)', async () => {
      const id = await worker(a, a.manager.memberId);
      const approval = await pending(a, id, a.member.memberId);
      const forManager = await call(
        app(),
        'GET',
        `/api/approvals/${approval.id}`,
        a.manager.cookie,
      );
      expect(forManager.json()).toMatchObject({
        code: approval.code,
        canDecide: true,
        canEdit: true,
      });
      expect(forManager.json().request).toEqual(['Gửi báo giá cho anh Phát']);
      const forAssigner = await call(
        app(),
        'GET',
        `/api/approvals/${approval.id}`,
        a.member.cookie,
      );
      expect(forAssigner.statusCode).toBe(200);
      expect(forAssigner.json().canDecide).toBe(false);
      expect(
        (await call(app(), 'GET', `/api/approvals/${approval.id}`, a.owner.cookie)).statusCode,
      ).toBe(404);
    });

    it('lists and count; approving queues execute in the same transaction; a second click → 409', async () => {
      const id = await worker(a, a.manager.memberId);
      const approval = await pending(a, id, a.member.memberId);
      const toMe = (await call(app(), 'GET', '/api/approvals?box=to_me', a.manager.cookie)).json();
      expect(toMe.items.map((item: { id: string }) => item.id)).toContain(approval.id);
      const count = (await call(app(), 'GET', '/api/approvals/count', a.manager.cookie)).json()
        .count;
      expect(count).toBeGreaterThanOrEqual(1);
      const mine = (await call(app(), 'GET', '/api/approvals?box=mine', a.member.cookie)).json();
      expect(mine.items.map((item: { id: string }) => item.id)).toContain(approval.id);
      const item = toMe.items.find((row: { id: string }) => row.id === approval.id);
      expect(item.summary).toContain('minhphat.dl@gmail.com');

      const ok = await call(
        app(),
        'POST',
        `/api/approvals/${approval.id}/approve`,
        a.manager.cookie,
        {},
      );
      expect(ok.statusCode).toBe(200);
      expect(ok.json()).toEqual({ id: approval.id, status: 'approved' });
      expect(approvalQueue.jobs.map((job) => job.kind)).toEqual(['execute', 'sync']);
      const again = await call(
        app(),
        'POST',
        `/api/approvals/${approval.id}/reject`,
        a.manager.cookie,
        {},
      );
      expect(again.statusCode).toBe(409);
      expect(again.json().error.code).toBe('ALREADY_DECIDED');
      const done = (await call(app(), 'GET', '/api/approvals?box=done', a.member.cookie)).json();
      expect(done.items).toEqual([]);
    });

    it('reject with a reason: Task cancelled; the reason is kept but not logged', async () => {
      const id = await worker(a, a.manager.memberId);
      const approval = await pending(a, id, a.member.memberId);
      const res = await call(
        app(),
        'POST',
        `/api/approvals/${approval.id}/reject`,
        a.manager.cookie,
        {
          reason: 'Đã gọi điện rồi',
        },
      );
      expect(res.json()).toEqual({ id: approval.id, status: 'rejected' });
      const [task] = await sqlIn(
        harness,
        a.companyId,
        'select status, stop_reason from tasks where id = $1',
        [approval.taskId],
      );
      expect(task).toMatchObject({ status: 'cancelled', stop_reason: 'approval_rejected' });
      expect(JSON.stringify(await auditEventsOf(harness, a.companyId))).not.toContain('gọi điện');
      const done = (await call(app(), 'GET', '/api/approvals?box=done', a.member.cookie)).json();
      expect(done.items.map((row: { id: string }) => row.id)).toContain(approval.id);
      expect(done.items.find((row: { id: string }) => row.id === approval.id).edited).toBe(false);
    });

    it('an edit of a field that is not editable → 400', async () => {
      const id = await worker(a, a.manager.memberId);
      const approval = await pending(a, id, a.member.memberId);
      const res = await call(
        app(),
        'POST',
        `/api/approvals/${approval.id}/approve`,
        a.manager.cookie,
        {
          edited: { to: 'x@y.vn' },
        },
      );
      expect(res.statusCode).toBe(400);
      expect(await statusOf(a, approval.id)).toBe('pending');
    });

    it("another company: every route answers 404 for A's Approval", async () => {
      const id = await worker(a, a.manager.memberId);
      const approval = await pending(a, id, a.member.memberId);
      expect(
        (await call(app(), 'GET', `/api/approvals/${approval.id}`, b.owner.cookie)).statusCode,
      ).toBe(404);
      expect(
        (await call(app(), 'POST', `/api/approvals/${approval.id}/approve`, b.owner.cookie, {}))
          .statusCode,
      ).toBe(404);
      expect(
        (await call(app(), 'POST', `/api/approvals/${approval.id}/reject`, b.owner.cookie, {}))
          .statusCode,
      ).toBe(404);
      const list = (await call(app(), 'GET', '/api/approvals?box=to_me', b.owner.cookie)).json();
      expect(list.items.map((row: { id: string }) => row.id)).not.toContain(approval.id);
    });

    it('30 decisions a minute per member, then 429', async () => {
      const unknown = randomUUID();
      const codes: number[] = [];
      for (let index = 0; index < 31; index += 1) {
        codes.push(
          (await call(app(), 'POST', `/api/approvals/${unknown}/reject`, b.manager.cookie, {}))
            .statusCode,
        );
      }
      expect(codes.slice(0, 30).every((code) => code === 404)).toBe(true);
      expect(codes[30]).toBe(429);
    });
  });

  it('D10: suspending the worker cancels its pending Approval, then a click → 409', async () => {
    const id = await worker(a, a.manager.memberId);
    const approval = await pending(a, id, a.member.memberId);
    const res = await transition(app(), a.owner.cookie, id, 'suspend', 'active');
    expect(res.statusCode).toBe(200);
    expect(await statusOf(a, approval.id)).toBe('cancelled');
    expect(approvalQueue.jobs).toContainEqual({
      kind: 'sync',
      companyId: a.companyId,
      approvalId: approval.id,
    });
    const [task] = await sqlIn(
      harness,
      a.companyId,
      'select status, stop_reason from tasks where id = $1',
      [approval.taskId],
    );
    expect(task).toMatchObject({ status: 'cancelled', stop_reason: 'worker_suspended' });
    const click = await call(
      app(),
      'POST',
      `/api/approvals/${approval.id}/approve`,
      a.manager.cookie,
      {},
    );
    expect(click.statusCode).toBe(409);
  });

  it('6.4 web chat: the card carries the Approval state and canDecide for the viewer', async () => {
    const id = await worker(a, a.manager.memberId);
    // The manager assigned the work and must approve it too (#178): a card in their conversation.
    const approval = await pending(a, id, a.manager.memberId);
    await withCompany(harness.database, a.companyId, (tx) =>
      insertMessage(tx, {
        companyId: a.companyId,
        conversationId: approval.conversationId,
        taskId: approval.taskId,
        role: 'approval',
        content: 'Gửi tới minhphat.dl@gmail.com',
        approvalId: approval.id,
      }),
    );
    const read = async () =>
      (
        await call(
          app(),
          'GET',
          `/api/chat/conversations/${approval.conversationId}/messages`,
          a.manager.cookie,
        )
      ).json().messages as Array<{ role: string; approval: unknown; noticeKind: unknown }>;
    const card = (await read()).find((message) => message.role === 'approval');
    expect(card?.approval).toEqual({
      id: approval.id,
      code: approval.code,
      status: 'pending',
      canDecide: true,
    });
    await call(app(), 'POST', `/api/approvals/${approval.id}/reject`, a.manager.cookie, {});
    const after = (await read()).find((message) => message.role === 'approval');
    expect(after?.approval).toMatchObject({ status: 'rejected', canDecide: false });
    // Another company cannot read the conversation at all.
    expect(
      (
        await call(
          app(),
          'GET',
          `/api/chat/conversations/${approval.conversationId}/messages`,
          b.owner.cookie,
        )
      ).statusCode,
    ).toBe(404);
  });

  describe('6.3 Telegram buttons', () => {
    interface Bot {
      readonly channelId: string;
      readonly token: string;
      readonly secret: string;
      readonly workerId: string;
    }
    let nextUpdate = 10_000;

    async function bot(org: OrgTenant, managerId: string): Promise<Bot> {
      const workerId = await worker(org, managerId);
      const botId = 100_000 + Math.floor(Math.random() * 900_000);
      const token = `${botId}:${randomBytes(27).toString('base64url')}`;
      fake.addBot(token, {
        id: botId,
        username: `AnBot${botId}`,
        firstName: 'An',
        canReadAllGroupMessages: true,
      });
      const res = await call(
        app(),
        'POST',
        `/api/workers/${workerId}/channels/telegram`,
        org.owner.cookie,
        { token },
      );
      if (res.statusCode !== 201) throw new Error(`connect: ${res.statusCode} ${res.body}`);
      const set = fake.callsOf('setWebhook').find((c) => c.token === token);
      return {
        channelId:
          String(set?.payload.url ?? '')
            .split('/')
            .at(-1) ?? '',
        token,
        secret: String(set?.payload.secret_token ?? ''),
        workerId,
      };
    }

    async function link(org: OrgTenant, memberId: string, telegramId: number) {
      await sqlIn(
        harness,
        org.companyId,
        "delete from channel_identities where kind = 'telegram' and member_id = $1",
        [memberId],
      );
      await sqlIn(
        harness,
        org.companyId,
        `insert into channel_identities (company_id, member_id, kind, external_user_id, display_name)
         values ($1, $2, 'telegram', $3, 'Lan')`,
        [org.companyId, memberId, String(telegramId)],
      );
    }

    const press = (
      b: Bot,
      from: number,
      data: string,
      chatType: 'private' | 'group' = 'private',
      messageId = 777,
    ) => {
      nextUpdate += 1;
      return app().inject({
        method: 'POST',
        url: `/webhooks/telegram/${b.channelId}`,
        headers: { 'x-telegram-bot-api-secret-token': b.secret },
        payload: {
          update_id: nextUpdate,
          callback_query: {
            id: `cb-${nextUpdate}`,
            from: { id: from, is_bot: false, first_name: 'Lan' },
            data,
            message: {
              message_id: messageId,
              chat: { id: chatType === 'private' ? from : -1001, type: chatType },
              date: Math.floor(Date.now() / 1000),
            },
          },
        },
      });
    };
    const answers = () =>
      fake.callsOf('answerCallbackQuery').map((c) => String(c.payload.text ?? ''));
    const edits = () => fake.callsOf('editMessageText');

    it('Đồng ý only shows the confirm step; Thôi goes back; Gửi approves (#192)', async () => {
      const b1 = await bot(a, a.manager.memberId);
      await link(a, a.manager.memberId, 8101);
      const approval = await pending(a, b1.workerId, a.member.memberId);
      expect((await press(b1, 8101, `ap:${approval.id}:a`)).statusCode).toBe(200);
      expect(await statusOf(a, approval.id)).toBe('pending');
      expect(String(edits().at(-1)?.payload.text)).toBe(
        'Chắc chắn đồng ý? Việc này không lấy lại được.',
      );
      expect(JSON.stringify(edits().at(-1)?.payload.reply_markup)).toContain(`ap:${approval.id}:c`);
      await press(b1, 8101, `ap:${approval.id}:x`);
      expect(String(edits().at(-1)?.payload.text)).toContain(approval.code);
      expect(JSON.stringify(edits().at(-1)?.payload.reply_markup)).toContain(`ap:${approval.id}:a`);
      expect(await statusOf(a, approval.id)).toBe('pending');
      await press(b1, 8101, `ap:${approval.id}:c`);
      expect(await statusOf(a, approval.id)).toBe('approved');
      expect(String(edits().at(-1)?.payload.text)).toBe(`Đã đồng ý · ${approval.code}`);
      expect(edits().at(-1)?.payload.reply_markup).toEqual({ inline_keyboard: [] });
      const audit = await auditEventsOf(harness, a.companyId);
      expect(
        audit.filter(
          (event) => event.target_id === approval.id && event.action === 'approval.approved',
        ),
      ).toEqual([
        expect.objectContaining({ actor_member_id: a.manager.memberId, fields: ['via:telegram'] }),
      ]);
      expect(JSON.stringify(audit)).not.toContain('minhphat');
    });

    it('Gửi after it was decided on the web → "Việc này đã được xử lý." and nothing runs twice', async () => {
      const b1 = await bot(a, a.manager.memberId);
      await link(a, a.manager.memberId, 8102);
      const approval = await pending(a, b1.workerId, a.member.memberId);
      await call(app(), 'POST', `/api/approvals/${approval.id}/approve`, a.manager.cookie, {});
      approvalQueue.jobs.length = 0;
      await press(b1, 8102, `ap:${approval.id}:c`);
      expect(answers().at(-1)).toBe('Việc này đã được xử lý.');
      expect(approvalQueue.jobs).toEqual([]);
    });

    it('an unlinked account, or a press in a group, is refused with an AuditEvent', async () => {
      const b1 = await bot(a, a.manager.memberId);
      const approval = await pending(a, b1.workerId, a.member.memberId);
      await press(b1, 8199, `ap:${approval.id}:c`);
      expect(answers().at(-1)).toBe('Bạn không có quyền duyệt việc này.');
      expect(await statusOf(a, approval.id)).toBe('pending');
      const audit = await auditEventsOf(harness, a.companyId);
      expect(audit.at(-1)).toMatchObject({ action: 'access.denied', target_id: approval.id });
      await link(a, a.manager.memberId, 8103);
      await press(b1, 8103, `ap:${approval.id}:c`, 'group');
      expect(answers().at(-1)).toBe('Bạn không có quyền duyệt việc này.');
      expect(await statusOf(a, approval.id)).toBe('pending');
    });

    it('an Approval id of another company → no right, nothing changes', async () => {
      const b1 = await bot(a, a.manager.memberId);
      await link(a, a.manager.memberId, 8104);
      const workerB = await worker(b, b.manager.memberId);
      const other = await pending(b, workerB, b.member.memberId);
      await press(b1, 8104, `ap:${other.id}:c`);
      expect(answers().at(-1)).toBe('Bạn không có quyền duyệt việc này.');
      expect(await statusOf(b, other.id)).toBe('pending');
    });

    it("another worker's bot: refused like an unknown Approval, nothing changes", async () => {
      const b1 = await bot(a, a.manager.memberId);
      const b2 = await bot(a, a.manager.memberId);
      await link(a, a.manager.memberId, 8107);
      const approval = await pending(a, b1.workerId, a.member.memberId);
      await press(b2, 8107, `ap:${approval.id}:a`);
      expect(answers().at(-1)).toBe('Bạn không có quyền duyệt việc này.');
      await press(b2, 8107, `ap:${approval.id}:c`);
      expect(answers().at(-1)).toBe('Bạn không có quyền duyệt việc này.');
      expect(await statusOf(a, approval.id)).toBe('pending');
      const audit = await auditEventsOf(harness, a.companyId);
      expect(audit.at(-1)).toMatchObject({ action: 'access.denied', target_id: approval.id });
    });

    it('Từ chối decides at once (one tap)', async () => {
      const b1 = await bot(a, a.manager.memberId);
      await link(a, a.manager.memberId, 8105);
      const approval = await pending(a, b1.workerId, a.member.memberId);
      await press(b1, 8105, `ap:${approval.id}:r`);
      expect(await statusOf(a, approval.id)).toBe('rejected');
      expect(String(edits().at(-1)?.payload.text)).toBe(`Đã từ chối · ${approval.code}`);
    });

    describe('5.2 buttons on a morning report (change add-payroll-and-morning-report D8)', () => {
      const OWNER_ADMIN: RequiredGroup = {
        approver: { kind: 'owner_admin' },
        reasons: [{ kind: 'probation' }],
      };
      const REPORT_MESSAGE = 900;
      const keyboards = () => fake.callsOf('editMessageReplyMarkup');
      const lastRows = () =>
        (
          (keyboards().at(-1)?.payload.reply_markup ?? { inline_keyboard: [] }) as {
            inline_keyboard: Array<Array<{ text: string; callback_data: string }>>;
          }
        ).inline_keyboard;

      /** Bot "Huy" sent `memberId` (Telegram `tg`) a report with Approvals of worker "Minh". */
      async function report(memberId: string, tg: number, groups = [OWNER_ADMIN]) {
        const huy = await bot(a, a.manager.memberId);
        const minh = await worker(a, a.manager.memberId);
        await link(a, memberId, tg);
        const first = await pending(a, minh, a.member.memberId, groups);
        const second = await pending(a, minh, a.member.memberId, groups);
        await sqlIn(
          harness,
          a.companyId,
          `insert into morning_report_sends (company_id, member_id, kind, status, report_date,
             worker_channel_id, chat_id, message_id, approval_ids)
           values ($1, $2, 'daily', 'sent_telegram', current_date - (random() * 1000)::int, $3, $4,
             $5, $6::uuid[])`,
          [
            a.companyId,
            memberId,
            huy.channelId,
            String(tg),
            String(REPORT_MESSAGE),
            [first.id, second.id],
          ],
        );
        return { huy, first, second };
      }

      it("Owner: Đồng ý → Gửi on Minh's Approval from bot Huy's report; only that row changes", async () => {
        const { huy, first, second } = await report(a.owner.memberId, 8201);
        await press(huy, 8201, `ap:${first.id}:a`, 'private', REPORT_MESSAGE);
        expect(await statusOf(a, first.id)).toBe('pending');
        expect(fake.callsOf('editMessageText')).toEqual([]);
        expect(lastRows()).toEqual([
          [
            { text: `Gửi ${first.code}`, callback_data: `ap:${first.id}:c` },
            { text: 'Thôi', callback_data: `ap:${first.id}:x` },
          ],
          [
            { text: `✅ Đồng ý ${second.code}`, callback_data: `ap:${second.id}:a` },
            { text: `❌ Từ chối ${second.code}`, callback_data: `ap:${second.id}:r` },
          ],
        ]);
        await press(huy, 8201, `ap:${first.id}:c`, 'private', REPORT_MESSAGE);
        expect(await statusOf(a, first.id)).toBe('approved');
        expect(lastRows()[0]).toEqual([
          { text: `Đã đồng ý · ${first.code}`, callback_data: `ap:${first.id}:n` },
        ]);
        expect(lastRows()[1]?.[0]?.callback_data).toBe(`ap:${second.id}:a`);
        expect(keyboards().at(-1)?.payload.message_id).toBe(REPORT_MESSAGE);
        expect(fake.callsOf('editMessageText')).toEqual([]);
        // The decided row does nothing.
        const before = keyboards().length;
        await press(huy, 8201, `ap:${first.id}:n`, 'private', REPORT_MESSAGE);
        expect(keyboards()).toHaveLength(before);
        expect(approvalQueue.jobs.filter((job) => job.kind === 'execute')).toHaveLength(1);
      });

      it('Từ chối on a report decides at once', async () => {
        const { huy, second } = await report(a.owner.memberId, 8202);
        await press(huy, 8202, `ap:${second.id}:r`, 'private', REPORT_MESSAGE);
        expect(await statusOf(a, second.id)).toBe('rejected');
        expect(lastRows()[1]).toEqual([
          { text: `Đã từ chối · ${second.code}`, callback_data: `ap:${second.id}:n` },
        ]);
      });

      it('another group still has to approve → the press is acknowledged and the row keeps its buttons', async () => {
        const { huy, first } = await report(a.owner.memberId, 8207, [OWNER_ADMIN, MANAGER]);
        await press(huy, 8207, `ap:${first.id}:c`, 'private', REPORT_MESSAGE);
        expect(await statusOf(a, first.id)).toBe('pending');
        expect(answers().at(-1)).toBe(`Bạn đã đồng ý · ${first.code}. Đang chờ người duyệt khác.`);
        expect(lastRows()[0]?.[0]?.callback_data).toBe(`ap:${first.id}:a`);
        expect(approvalQueue.jobs.filter((job) => job.kind === 'execute')).toEqual([]);
      });

      it("another worker's Approval on a message that is not the report, in another chat, or on another message → no right", async () => {
        const { huy, first } = await report(a.owner.memberId, 8203);
        await link(a, a.admin.memberId, 8204);
        for (const [from, message] of [
          [8203, 777],
          [8204, REPORT_MESSAGE],
          [8203, REPORT_MESSAGE + 1],
        ] as const) {
          await press(huy, from, `ap:${first.id}:c`, 'private', message);
          expect(answers().at(-1)).toBe('Bạn không có quyền duyệt việc này.');
        }
        expect(await statusOf(a, first.id)).toBe('pending');
        const audit = await auditEventsOf(harness, a.companyId);
        expect(audit.at(-1)).toMatchObject({ action: 'access.denied', target_id: first.id });
        expect(keyboards()).toEqual([]);
      });

      it('someone who lost the right since the report → no right', async () => {
        const { huy, first } = await report(a.admin.memberId, 8205);
        await sqlIn(
          harness,
          a.companyId,
          "update members set status = 'locked', locked_at = now() where id = $1",
          [a.admin.memberId],
        );
        try {
          await press(huy, 8205, `ap:${first.id}:c`, 'private', REPORT_MESSAGE);
          expect(answers().at(-1)).toBe('Bạn không có quyền duyệt việc này.');
          expect(await statusOf(a, first.id)).toBe('pending');
        } finally {
          await sqlIn(
            harness,
            a.companyId,
            "update members set status = 'active', locked_at = null where id = $1",
            [a.admin.memberId],
          );
        }
      });

      it('decided on the web → "Việc này đã được xử lý." and the row shows the real state', async () => {
        const { huy, first } = await report(a.owner.memberId, 8206);
        await call(app(), 'POST', `/api/approvals/${first.id}/approve`, a.owner.cookie, {});
        approvalQueue.jobs.length = 0;
        await press(huy, 8206, `ap:${first.id}:a`, 'private', REPORT_MESSAGE);
        expect(answers().at(-1)).toBe('Việc này đã được xử lý.');
        expect(lastRows()[0]?.[0]?.text).toBe(`Đã đồng ý · ${first.code}`);
        expect(approvalQueue.jobs).toEqual([]);
      });
    });

    it('a press delivered twice (same update id) is handled once', async () => {
      const b1 = await bot(a, a.manager.memberId);
      await link(a, a.manager.memberId, 8106);
      const approval = await pending(a, b1.workerId, a.member.memberId);
      nextUpdate += 1;
      const payload = {
        update_id: nextUpdate,
        callback_query: {
          id: 'cb-dup',
          from: { id: 8106, is_bot: false, first_name: 'Lan' },
          data: `ap:${approval.id}:c`,
          message: { message_id: 1, chat: { id: 8106, type: 'private' }, date: 1 },
        },
      };
      for (let index = 0; index < 2; index += 1) {
        await app().inject({
          method: 'POST',
          url: `/webhooks/telegram/${b1.channelId}`,
          headers: { 'x-telegram-bot-api-secret-token': b1.secret },
          payload,
        });
      }
      expect(approvalQueue.jobs.filter((job) => job.kind === 'execute')).toHaveLength(1);
    });
  });
});
