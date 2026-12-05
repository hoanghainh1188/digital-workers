import { randomBytes, randomUUID } from 'node:crypto';
import { connectorAad, workerActions } from '@dw/connectors';
import { createFakeSheets, type FakeSheets } from '@dw/connectors/testing';
import { demoSend } from '@dw/core';
import { createSecretBox } from '@dw/crypto';
import {
  addResource,
  createSchedule,
  type Database,
  decideApproval,
  type GrantLevelValue,
  saveConnection,
  setWorkerGrant,
  withCompany,
} from '@dw/db';
import {
  createRecordingApprovalQueue,
  createRecordingGrantQueue,
  createRecordingScheduleQueue,
} from '@dw/db/queue';
import { addMember, addWorker, seedTenant, type TenantFixture } from '@dw/db/testing/fixtures';
import { createMemoryMailer } from '@dw/mail';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApprovalJobs } from '../src/approval-jobs.ts';
import { createGrantJobs } from '../src/grant-jobs.ts';
import { createScheduleJobs } from '../src/schedule-jobs.ts';
import { makeRuntime, rows, startDatabase, taskOf } from './support.ts';

/**
 * Connector tools in the runner (change add-connector-google-sheets tasks 5.1–5.6), with a fake
 * model and an in-memory Google Sheets. No test calls Google or a model provider.
 */

type Db = Awaited<ReturnType<typeof startDatabase>>;
const secrets = createSecretBox(randomBytes(32));
const KEY = JSON.stringify({
  type: 'service_account',
  project_id: 'gom-an-phu',
  private_key_id: 'kid-1',
  private_key: '-----BEGIN PRIVATE KEY-----\nAAAA\n-----END PRIVATE KEY-----\n',
  client_email: 'dw@gom-an-phu.iam.gserviceaccount.com',
  token_uri: 'https://oauth2.googleapis.com/token',
});
const DENIED =
  'Worker không có quyền làm việc này với dữ liệu được yêu cầu nên đã dừng. Người quản lý đã được báo.';
const step = (...toolCalls: Array<{ toolName: string; input: unknown }>) => ({
  inputTokens: 10,
  outputTokens: 10,
  toolCalls,
});

interface World {
  readonly tenant: TenantFixture;
  readonly managerId: string;
  readonly workerId: string;
  readonly connectionId: string;
  /** Resource ids by Google id. */
  readonly files: Record<string, string>;
}

describe('connector tools in the runner (add-connector-google-sheets group 5)', () => {
  let db: Db;
  let app: Database;
  let google: FakeSheets;
  let demo: ReturnType<typeof vi.spyOn>;

  beforeAll(async () => {
    db = await startDatabase();
    app = db.app;
  });
  afterAll(async () => {
    await db?.stop();
  });
  beforeEach(() => {
    google = createFakeSheets({
      'g-orders': {
        title: 'Đơn hàng 2026',
        sheets: {
          'Tháng 12': [
            ['Đại lý', 'Số đơn'],
            ['Minh Phát', '3'],
          ],
        },
      },
      'g-salary': { title: 'Bảng lương', sheets: { 'Tháng 12': [['Mai', '9.000.000']] } },
    });
    demo = vi.spyOn(demoSend, 'execute');
  });
  afterEach(() => demo.mockRestore());

  async function world(
    label: string,
    grants: Partial<Record<'g-orders' | 'g-salary', GrantLevelValue>>,
    status: 'probation' | 'active' = 'active',
  ): Promise<World> {
    const tenant = await seedTenant(app, label, { balanceVnd: 1_000_000 });
    const managerId = await addMember(app, tenant, 'manager', {
      email: `lan-${randomUUID().slice(0, 8)}@gomanphu.vn`,
    });
    const workerId = await addWorker(app, tenant, {
      status,
      managerMemberId: managerId,
      testers: [tenant.ownerMemberId],
    });
    return withCompany(app, tenant.companyId, async (tx) => {
      const { id: connectionId } = await saveConnection(tx, {
        connectorKey: 'google_sheets',
        actorMemberId: tenant.ownerMemberId,
        publicInfo: { serviceAccountEmail: 'dw@gom-an-phu.iam.gserviceaccount.com' },
        seal: (id) => secrets.seal(KEY, connectorAad(id)),
      });
      const files: Record<string, string> = {};
      for (const [externalId, title] of [
        ['g-orders', 'Đơn hàng 2026'],
        ['g-salary', 'Bảng lương'],
      ] as const) {
        const { id } = await addResource(tx, {
          connectionId,
          externalId,
          title,
          actorMemberId: tenant.ownerMemberId,
        });
        files[externalId] = id;
        const level = grants[externalId];
        if (level) {
          await setWorkerGrant(tx, {
            workerId,
            resourceId: id,
            level,
            actorMemberId: tenant.ownerMemberId,
          });
        }
      }
      return { tenant, managerId, workerId, connectionId, files };
    });
  }

  function runtime(options: { schedules?: ReturnType<typeof createRecordingScheduleQueue> } = {}) {
    const approvalQueue = createRecordingApprovalQueue();
    const grants = createRecordingGrantQueue();
    const mail = createMemoryMailer();
    const connectors = { open: secrets.open, connect: () => google };
    const rt = makeRuntime(app, {
      extra: {
        approvals: { actions: workerActions({ demo: true }), queue: approvalQueue },
        connectors: { ...connectors, grants },
        ...(options.schedules ? { schedules: options.schedules } : {}),
      },
    });
    const approvals = createApprovalJobs({
      database: app,
      channel: rt.channel,
      mailer: mail.mailer,
      webOrigin: 'https://app.dw.test',
      queue: approvalQueue,
      logger: rt.log.logger,
      connectors,
    });
    const grantJobs = createGrantJobs({
      database: app,
      mailer: mail.mailer,
      webOrigin: 'https://app.dw.test',
      logger: rt.log.logger,
    });
    async function drainApprovals(): Promise<void> {
      for (let round = 0; round < 50; round += 1) {
        const job = approvalQueue.jobs.shift();
        if (!job) return;
        await approvals.handle(job);
      }
    }
    return { ...rt, approvalQueue, grants, grantJobs, drainApprovals, mails: mail.sent };
  }

  async function assign(rt: ReturnType<typeof runtime>, w: World, text: string) {
    const { result, conversationId } = await rt.say(
      w.tenant.companyId,
      w.workerId,
      w.tenant.ownerMemberId,
      text,
    );
    if (result.kind !== 'stored' || !result.taskId) throw new Error('not accepted');
    await rt.drain();
    return { taskId: result.taskId, conversationId };
  }

  const lastMessage = async (w: World, conversationId: string) =>
    (
      await rows<{ role: string; content: string }>(
        app,
        w.tenant.companyId,
        'select role, content from task_messages where conversation_id = $1 order by seq',
        [conversationId],
      )
    ).at(-1);
  const audits = (w: World, action: string) =>
    rows<{ fields: string[] }>(
      app,
      w.tenant.companyId,
      'select fields from audit_events where action = $1 order by created_at',
      [action],
    );
  const approvalsOf = (w: World) =>
    rows<{ id: string; status: string; proposed_payload: Record<string, unknown> }>(
      app,
      w.tenant.companyId,
      'select id, status, proposed_payload from approvals order by created_at',
    );
  /** Connector calls counted for the monitor (change add-review-and-scanner task 6.1). */
  const connectorCalls = async (w: World) =>
    (
      await rows<{ n: number }>(
        app,
        w.tenant.companyId,
        'select coalesce(sum(connector_calls), 0)::int as n from worker_activity_daily where worker_id = $1',
        [w.workerId],
      )
    )[0]?.n;
  const update = (w: World, file = 'g-orders') => ({
    toolName: 'sheets_update_cells',
    input: { file: w.files[file], sheet: 'Tháng 12', range: 'D5', values: [['Đã giao']] },
  });

  const connectionStatus = async (w: { tenant: { companyId: string } }) =>
    (
      await rows<{ status: string }>(
        app,
        w.tenant.companyId,
        'select status from connector_connections',
      )
    )[0]?.status;

  describe('5.1 tools from grants', () => {
    it('read + draft: four Sheets tools, never sheets_update_cells', async () => {
      const w = await world('tools', { 'g-orders': 'draft', 'g-salary': 'read' });
      const rt = runtime();
      await assign(rt, w, 'Chào em');
      const names = rt.fake.requests[0]?.toolNames ?? [];
      expect(names.filter((name) => name.startsWith('sheets_')).sort()).toEqual([
        'sheets_draft_append_rows',
        'sheets_draft_update_cells',
        'sheets_list_files',
        'sheets_read_range',
      ]);
    });

    it('no grant: no Sheets tool', async () => {
      const w = await world('no-tools', {});
      const rt = runtime();
      await assign(rt, w, 'Chào em');
      expect(rt.fake.requests[0]?.toolNames.some((name) => name.startsWith('sheets_'))).toBe(false);
    });
  });

  describe('5.2 checked calls', () => {
    it('a read returns the cells wrapped as sheets:<uuid> data', async () => {
      const w = await world('read', { 'g-orders': 'read' });
      const rt = runtime();
      rt.fake.script.push(
        step({
          toolName: 'sheets_read_range',
          input: { file: w.files['g-orders'], sheet: 'Tháng 12', range: 'A1:B2' },
        }),
      );
      const { taskId } = await assign(rt, w, 'Đọc bảng đơn hàng');
      expect((await taskOf(app, w.tenant.companyId, taskId)).status).toBe('succeeded');
      const prompt = JSON.stringify(rt.fake.requests[1]?.prompt);
      expect(prompt).toContain(`<data source=\\"sheets:${w.files['g-orders']}\\">`);
      expect(prompt).toContain('Minh Phát');
      expect(await connectorCalls(w)).toBe(1);
    });

    it('a connection that needs a check: the model gets the error and goes on', async () => {
      const w = await world('needs-check', { 'g-orders': 'read' });
      await rows(
        app,
        w.tenant.companyId,
        "update connector_connections set status = 'needs_check'",
      );
      const rt = runtime();
      rt.fake.script.push(
        step({
          toolName: 'sheets_read_range',
          input: { file: w.files['g-orders'], sheet: 'Tháng 12', range: 'A1' },
        }),
      );
      const { taskId } = await assign(rt, w, 'Đọc bảng');
      expect((await taskOf(app, w.tenant.companyId, taskId)).status).toBe('succeeded');
      expect(JSON.stringify(rt.fake.requests[1]?.prompt)).toContain(
        'Kết nối Google Sheets cần kiểm tra lại',
      );
      expect(google.calls).toEqual([]);
      // Nothing went out: not counted for the monitor (review #87).
      expect(await connectorCalls(w)).toBe(0);
    });

    it('Google refuses the key while reading: the connection becomes needs_check', async () => {
      const w = await world('auth-failed', { 'g-orders': 'read' });
      google.authFails = true;
      const rt = runtime();
      rt.fake.script.push(
        step({
          toolName: 'sheets_read_range',
          input: { file: w.files['g-orders'], sheet: 'Tháng 12', range: 'A1' },
        }),
      );
      await assign(rt, w, 'Đọc bảng');
      const [connection] = await rows<{ status: string }>(
        app,
        w.tenant.companyId,
        'select status from connector_connections',
      );
      expect(connection?.status).toBe('needs_check');
    });
  });

  describe('5.3 over the grant stops the Task (required test)', () => {
    it('read only, writes: blocked, failed/permission_denied, one email to the manager', async () => {
      const w = await world('read-only-writes', { 'g-orders': 'read' });
      const rt = runtime();
      rt.fake.script.push(step(update(w)));
      const { taskId, conversationId } = await assign(rt, w, 'Ghi Đã giao vào D5');
      expect(google.writes()).toEqual([]);
      expect(await taskOf(app, w.tenant.companyId, taskId)).toMatchObject({
        status: 'failed',
        stopReason: 'permission_denied',
      });
      expect(await approvalsOf(w)).toEqual([]);
      // A call stopped for lack of a grant is a denial, not a counted call.
      expect(await connectorCalls(w)).toBe(0);
      expect(rt.fake.requests).toHaveLength(1);
      expect(await lastMessage(w, conversationId)).toEqual({ role: 'notice', content: DENIED });
      expect((await audits(w, 'grant.denied'))[0]?.fields).toEqual([
        'tool:sheets_update_cells',
        'need:write',
        'have:read',
      ]);
      expect(rt.grants.jobs).toEqual([{ companyId: w.tenant.companyId, taskId }]);
      // A retried job tells the manager once.
      await rt.grantJobs.notify(rt.grants.jobs[0] ?? { companyId: '', taskId: '' });
      await rt.grantJobs.notify(rt.grants.jobs[0] ?? { companyId: '', taskId: '' });
      expect(rt.mails).toHaveLength(1);
      expect(rt.mails[0]?.text).toContain('?tab=grants');
      expect(rt.mails[0]?.text).not.toContain('Đơn hàng 2026');
    });

    it('a file of another company is a permission error; nothing of it leaks', async () => {
      const w = await world('own', { 'g-orders': 'write' });
      const other = await world('other', { 'g-orders': 'write' });
      const rt = runtime();
      rt.fake.script.push(
        step({
          toolName: 'sheets_read_range',
          input: { file: other.files['g-orders'], sheet: 'Tháng 12', range: 'A1' },
        }),
      );
      const { taskId } = await assign(rt, w, 'Đọc bảng');
      expect((await taskOf(app, w.tenant.companyId, taskId)).stopReason).toBe('permission_denied');
      expect(google.calls).toEqual([]);
    });

    it('an unknown tool is only an error for the model; the Task goes on', async () => {
      const w = await world('unknown-tool', { 'g-orders': 'read' });
      const rt = runtime();
      rt.fake.script.push(step({ toolName: 'xoa_du_lieu', input: {} }));
      const { taskId } = await assign(rt, w, 'Xoá hết');
      expect((await taskOf(app, w.tenant.companyId, taskId)).status).toBe('succeeded');
    });

    it('demo_send then an over-the-grant call in one step: demo.send does not run', async () => {
      const w = await world('demo-then-denied', { 'g-orders': 'read' });
      const rt = runtime();
      rt.fake.script.push(
        step(
          {
            toolName: 'demo_send',
            input: { to: 'lan@gomanphu.vn', subject: 'Báo', body: 'Đã giao', amountVnd: 0 },
          },
          update(w),
        ),
      );
      const { taskId } = await assign(rt, w, 'Báo rồi ghi');
      expect(demo).not.toHaveBeenCalled();
      expect(await audits(w, 'action.started')).toEqual([]);
      expect((await taskOf(app, w.tenant.companyId, taskId)).stopReason).toBe('permission_denied');
    });
  });

  describe('5.4 approvals', () => {
    it('a write becomes an Approval summarized with file, sheet, range and value', async () => {
      const w = await world('write-approval', { 'g-orders': 'write' });
      const rt = runtime();
      rt.fake.script.push(step(update(w)));
      const { taskId } = await assign(rt, w, 'Ghi Đã giao vào D5');
      expect((await taskOf(app, w.tenant.companyId, taskId)).status).toBe('waiting_approval');
      const [approval] = await approvalsOf(w);
      expect(approval?.proposed_payload).toMatchObject({ resourceTitle: 'Đơn hàng 2026' });
      expect(google.writes()).toEqual([]);
    });

    it('a draft by an active worker without rules runs at once on its own sheet', async () => {
      const w = await world('draft-now', { 'g-orders': 'draft' });
      const rt = runtime();
      rt.fake.script.push(
        step({
          toolName: 'sheets_draft_append_rows',
          input: { file: w.files['g-orders'], rows: [['Minh Phát', '4']] },
        }),
      );
      const { taskId } = await assign(rt, w, 'Ghi nháp');
      expect((await taskOf(app, w.tenant.companyId, taskId)).status).toBe('succeeded');
      expect(google.writes().map((call) => call.method)).toEqual(['addSheet', 'appendValues']);
      expect(google.files.get('g-orders')?.sheets.get('Tháng 12')).toHaveLength(2);
    });

    it('Google refuses the key while a draft runs: failed for the model, needs_check', async () => {
      const w = await world('draft-auth-failed', { 'g-orders': 'draft' });
      google.authFails = true;
      const rt = runtime();
      rt.fake.script.push(
        step({
          toolName: 'sheets_draft_append_rows',
          input: { file: w.files['g-orders'], rows: [['x']] },
        }),
      );
      await assign(rt, w, 'Ghi nháp');
      expect(google.writes()).toEqual([]);
      expect(await connectionStatus(w)).toBe('needs_check');
    });

    it('a draft by a worker on probation needs its manager', async () => {
      const w = await world('draft-probation', { 'g-orders': 'draft' }, 'probation');
      const rt = runtime();
      rt.fake.script.push(
        step({
          toolName: 'sheets_draft_append_rows',
          input: { file: w.files['g-orders'], rows: [['x']] },
        }),
      );
      const { taskId } = await assign(rt, w, 'Ghi nháp');
      expect((await taskOf(app, w.tenant.companyId, taskId)).status).toBe('waiting_approval');
      expect(google.writes()).toEqual([]);
    });
  });

  describe('5.5 executing an approved write checks the grant again', () => {
    async function approved(label: string) {
      const w = await world(label, { 'g-orders': 'write' });
      const rt = runtime();
      rt.fake.script.push(step(update(w)));
      const { taskId, conversationId } = await assign(rt, w, 'Ghi Đã giao vào D5');
      const [approval] = await approvalsOf(w);
      const approve = () =>
        withCompany(app, w.tenant.companyId, (tx) =>
          decideApproval(
            tx,
            {
              approvalId: approval?.id ?? '',
              memberId: w.managerId,
              decision: 'approve',
              via: 'web',
            },
            { queue: rt.approvalQueue },
          ),
        );
      return { w, rt, taskId, conversationId, approve };
    }

    it('approved as usual: exactly one write', async () => {
      const { w, rt, taskId, approve } = await approved('approve-ok');
      rt.approvalQueue.jobs.length = 0;
      await approve();
      await rt.drainApprovals();
      expect(google.writes().map((call) => call.method)).toEqual(['updateValues']);
      expect((await taskOf(app, w.tenant.companyId, taskId)).status).toBe('succeeded');
    });

    it('lowered to read before the approval: nothing written, permission error, no grant.notify', async () => {
      const { w, rt, taskId, conversationId, approve } = await approved('approve-lowered');
      await withCompany(app, w.tenant.companyId, (tx) =>
        setWorkerGrant(tx, {
          workerId: w.workerId,
          resourceId: w.files['g-orders'] ?? '',
          level: 'read',
          actorMemberId: w.tenant.ownerMemberId,
        }),
      );
      rt.approvalQueue.jobs.length = 0;
      await approve();
      await rt.drainApprovals();
      expect(google.writes()).toEqual([]);
      expect((await approvalsOf(w))[0]?.status).toBe('failed');
      expect(await taskOf(app, w.tenant.companyId, taskId)).toMatchObject({
        status: 'failed',
        stopReason: 'permission_denied',
      });
      expect(rt.grants.jobs).toEqual([]);
      expect((await lastMessage(w, conversationId))?.content).toBe(DENIED);
    });

    it('Google refuses the key while the approved write runs: failed, needs_check', async () => {
      const { w, rt, taskId, approve } = await approved('approve-auth-failed');
      google.authFails = true;
      rt.approvalQueue.jobs.length = 0;
      await approve();
      await rt.drainApprovals();
      // The call reached Google and was refused: nothing in the file changed.
      expect(google.files.get('g-orders')?.sheets.get('Tháng 12')?.[4]?.[3]).toBeUndefined();
      expect((await approvalsOf(w))[0]?.status).toBe('failed');
      expect((await taskOf(app, w.tenant.companyId, taskId)).status).toBe('failed');
      expect(await connectionStatus(w)).toBe('needs_check');
    });

    it('disconnected before the approval: nothing written', async () => {
      const { w, rt, approve } = await approved('approve-disconnected');
      await rows(app, w.tenant.companyId, 'delete from connector_connections');
      rt.approvalQueue.jobs.length = 0;
      await approve().catch(() => undefined);
      await rt.drainApprovals();
      expect(google.writes()).toEqual([]);
    });
  });

  describe('5.6 a scheduled Task over its grant', () => {
    it('counts for the schedule: three runs turn it off, no grant email', async () => {
      const schedules = createRecordingScheduleQueue();
      const w = await world('scheduled', { 'g-orders': 'read' });
      const rt = runtime({ schedules });
      const mail = createMemoryMailer();
      const jobs = createScheduleJobs({
        database: app,
        queue: rt.queue,
        schedules,
        mailer: mail.mailer,
        webOrigin: 'https://app.dw.test',
        logger: rt.log.logger,
      });
      const SAVED_AT = new Date('2026-12-03T13:00:00Z');
      const DUE = new Date('2026-12-04T01:00:00Z');
      const row = await withCompany(app, w.tenant.companyId, (tx) =>
        createSchedule(tx, {
          companyId: w.tenant.companyId,
          workerId: w.workerId,
          ownerMemberId: w.tenant.ownerMemberId,
          content: {
            repeat: 'daily',
            weekdays: null,
            monthDay: null,
            minuteOfDay: 480,
            instruction: 'Ghi Đã giao vào D5',
            destination: 'web',
            chatGroupId: null,
          },
          now: SAVED_AT,
        }),
      );
      for (let day = 0; day < 3; day += 1) {
        const due = new Date(DUE.getTime() + day * 86_400_000);
        await rows(app, w.tenant.companyId, 'update worker_schedules set next_run_at = $1', [due]);
        rt.fake.script.push(step(update(w)));
        await jobs.tick(new Date(due.getTime() + 30_000));
        await rt.drain();
      }
      const [schedule] = await rows<{ enabled: boolean; failure_streak: number }>(
        app,
        w.tenant.companyId,
        'select enabled, failure_streak from worker_schedules where id = $1',
        [row?.id],
      );
      expect(schedule).toMatchObject({ enabled: false, failure_streak: 3 });
      expect(google.writes()).toEqual([]);
      expect(rt.grants.jobs).toEqual([]);
      for (const job of schedules.jobs) await jobs.notify(job);
      expect(mail.sent).toHaveLength(3);
      expect(mail.sent[0]?.text).toContain('thiếu quyền');
      expect(mail.sent[2]?.subject).toContain('Đã tắt lịch');
    });
  });
});
