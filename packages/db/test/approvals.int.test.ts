import { randomUUID } from 'node:crypto';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DEFAULT_COALESCE_WINDOW, type RequiredGroup } from '@dw/core';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  approvalById,
  approvalContentCleanup,
  approvalNotifications,
  approvalRequirements,
  approvalRules,
  approvals,
  approvalsDue,
  auditEvents,
  cancelWorkerApprovals,
  claimNotice,
  claimTask,
  closeWindowIfDue,
  createApproval,
  createDatabase,
  type Database,
  decideApproval,
  deleteApprovalRule,
  expireApproval,
  finishedApprovalsOf,
  insertApprovalRule,
  insertMessage,
  joinOrCreateTask,
  listApprovalRules,
  lockConversation,
  markReminded,
  nextRunnable,
  openApprovalsAssignedBy,
  openConversation,
  pendingApprovals,
  pendingApprovalsOfConversation,
  requirementsOf,
  tasks,
  updateApprovalRule,
  withCompany,
} from '../src/index.ts';
import { migrationsFolder, runMigrations } from '../src/migrate.ts';
import { createRecordingApprovalQueue } from '../src/queue.ts';
import { addMember, addWorker, seedTenant, type TenantFixture } from './fixtures.ts';
import { startTestPostgres, type TestPostgres } from './pg.ts';

const MANAGER: RequiredGroup = { approver: { kind: 'manager' }, reasons: [{ kind: 'probation' }] };
const OWNER_ADMIN: RequiredGroup = {
  approver: { kind: 'owner_admin' },
  reasons: [
    {
      kind: 'rule',
      ruleId: null,
      condition: { kind: 'amount_gt', gtVnd: 50_000_000 },
      mandatory: false,
    },
  ],
};
const payload = ({ nonce, ...extra }: Record<string, unknown> = {}) => ({
  to: 'minhphat.dl@gmail.com',
  subject: 'Báo giá',
  body: `Gửi anh Phát báo giá bình men lam. ${String(nonce ?? '')}`.trim(),
  ...extra,
});

async function dbError(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    const { message, cause } = error as { message: string; cause?: { message?: string } };
    return `${message} ${cause?.message ?? ''}`;
  }
  throw new Error('expected the database to reject the statement');
}

interface World extends TenantFixture {
  readonly managerId: string;
  readonly employeeId: string;
  readonly adminId: string;
  readonly workerId: string;
  readonly conversationId: string;
}

describe('approvals in the database (add-approval-inbox group 2, task 4.2)', () => {
  let pgTest: TestPostgres;
  let folder: string;
  let app: Database;
  let owner: Database;
  let a: World;
  let b: World;

  async function world(label: string): Promise<World> {
    const tenant = await seedTenant(app, label);
    const managerId = await addMember(app, tenant, 'manager');
    const employeeId = await addMember(app, tenant, 'member');
    const adminId = await addMember(app, tenant, 'admin', { departmentId: null });
    const workerId = await addWorker(app, tenant, { managerMemberId: managerId });
    const conversationId = await withCompany(app, tenant.companyId, async (tx) => {
      const conversation = await openConversation(tx, tenant.companyId, workerId, employeeId);
      return conversation.id;
    });
    return { ...tenant, managerId, employeeId, adminId, workerId, conversationId };
  }

  /** A Task of `w` that is running (as the runner would have it). */
  async function runningTask(w: World): Promise<string> {
    return withCompany(app, w.companyId, async (tx) => {
      await lockConversation(tx, w.conversationId);
      const { task } = await joinOrCreateTask(tx, {
        companyId: w.companyId,
        workerId: w.workerId,
        conversationId: w.conversationId,
        memberId: w.employeeId,
        source: 'web',
        window: { ...DEFAULT_COALESCE_WINDOW, gapMs: 0, maxMs: 0 },
      });
      await insertMessage(tx, {
        companyId: w.companyId,
        conversationId: w.conversationId,
        taskId: task.id,
        role: 'user',
        content: 'Gửi báo giá cho anh Phát',
      });
      await tx
        .update(tasks)
        .set({ status: 'running', startedAt: sql`now()`, heartbeatAt: sql`now()` })
        .where(eq(tasks.id, task.id));
      return task.id;
    });
  }

  async function pending(w: World, groups: readonly RequiredGroup[], extra = {}) {
    const taskId = await runningTask(w);
    const outcome = await withCompany(app, w.companyId, (tx) =>
      createApproval(tx, {
        taskId,
        workerId: w.workerId,
        assignerMemberId: w.employeeId,
        actionKey: 'demo.send',
        payload: payload({ nonce: randomUUID(), ...extra }),
        groups,
      }),
    );
    if (outcome.kind !== 'created') throw new Error(`not created: ${outcome.kind}`);
    return { taskId, approval: outcome.approval };
  }

  beforeAll(async () => {
    pgTest = await startTestPostgres({ migrate: false });
    // Task 2.1: the schema of `main` (0000–0010) first, then 0011 + 0012 in ONE run.
    folder = await mkdtemp(join(tmpdir(), 'dw-migrations-'));
    await cp(migrationsFolder, folder, { recursive: true });
    const journalPath = join(folder, 'meta', '_journal.json');
    const journal = JSON.parse(await readFile(journalPath, 'utf8'));
    const full = structuredClone(journal);
    journal.entries = journal.entries.filter((entry: { idx: number }) => entry.idx <= 10);
    await writeFile(journalPath, JSON.stringify(journal));
    await runMigrations(pgTest.ownerUrl, folder);
    await writeFile(journalPath, JSON.stringify(full));
    await runMigrations(pgTest.ownerUrl, folder);
    app = createDatabase(pgTest.appUrl, { max: 8 });
    owner = createDatabase(pgTest.ownerUrl, { max: 2 });
    a = await world('a');
    b = await world('b');
  });

  afterAll(async () => {
    await rm(folder, { recursive: true, force: true });
    await app?.close();
    await owner?.close();
    await pgTest?.stop();
  });

  it('2.1: migrations A + B applied in one run from the schema of main', async () => {
    const { rows } = await owner.pool.query(
      `select enum_range(null::task_status)::text as s, enum_range(null::task_message_role)::text as r`,
    );
    expect(rows[0].s).toContain('waiting_approval');
    expect(rows[0].r).toContain('approval');
  });

  describe('2.2 tenant isolation of the four tables', () => {
    it("company B reads none of A's rows and cannot write into them", async () => {
      const { approval } = await pending(a, [MANAGER]);
      await withCompany(app, a.companyId, async (tx) => {
        await insertApprovalRule(tx, {
          workerId: a.workerId,
          input: {
            actionKey: 'demo.send',
            condition: { kind: 'always' },
            approver: { kind: 'manager' },
          },
          mandatory: false,
          createdByMemberId: a.ownerMemberId,
        });
        await claimNotice(tx, {
          approvalId: approval.id,
          memberId: a.managerId,
          via: 'email',
          kind: 'notify',
        });
      });
      for (const table of [approvalRules, approvals, approvalRequirements, approvalNotifications]) {
        const seenByB = await withCompany(app, b.companyId, (tx) => tx.select().from(table));
        expect(seenByB.every((row) => row.companyId === b.companyId)).toBe(true);
        const updated = await withCompany(app, b.companyId, (tx) =>
          tx
            .update(table)
            .set({ companyId: b.companyId })
            .where(eq(table.companyId, a.companyId))
            .returning(),
        );
        expect(updated).toHaveLength(0);
      }
      const message = await dbError(
        withCompany(app, b.companyId, (tx) =>
          tx.insert(approvalRules).values({
            companyId: a.companyId,
            workerId: a.workerId,
            actionKey: 'demo.send',
            condition: { kind: 'always' },
            approverKind: 'manager',
            createdByMemberId: a.ownerMemberId,
          }),
        ),
      );
      expect(message).toMatch(/row-level security/);
    });

    it('dw_app cannot delete approvals (kept as a log)', async () => {
      const message = await dbError(withCompany(app, a.companyId, (tx) => tx.delete(approvals)));
      expect(message).toMatch(/permission denied/);
    });

    it('the stop reasons of change 7 are accepted by tasks_stop_reason_known', async () => {
      const taskId = await runningTask(a);
      await withCompany(app, a.companyId, (tx) =>
        tx
          .update(tasks)
          .set({ status: 'cancelled', stopReason: 'approval_expired', finishedAt: sql`now()` })
          .where(eq(tasks.id, taskId)),
      );
    });
  });

  describe('2.3 queries', () => {
    it('rules: create, list, update, delete (mandatory rows are not deleted)', async () => {
      const worker = await addWorker(app, a, { managerMemberId: a.managerId });
      await withCompany(app, a.companyId, async (tx) => {
        const mandatory = await insertApprovalRule(tx, {
          workerId: worker,
          input: {
            actionKey: 'demo.send',
            condition: { kind: 'external_recipient' },
            approver: { kind: 'manager' },
          },
          mandatory: true,
          createdByMemberId: a.ownerMemberId,
        });
        const extra = await insertApprovalRule(tx, {
          workerId: worker,
          input: {
            actionKey: 'demo.send',
            condition: { kind: 'amount_gt', gtVnd: 50_000_000 },
            approver: { kind: 'member', memberId: a.adminId },
          },
          mandatory: false,
          createdByMemberId: a.ownerMemberId,
        });
        expect((await listApprovalRules(tx, worker)).map((rule) => rule.id)).toEqual([
          mandatory.id,
          extra.id,
        ]);
        const updated = await updateApprovalRule(tx, extra.id, {
          condition: { kind: 'amount_gt', gtVnd: 60_000_000 },
          approver: { kind: 'owner_admin' },
        });
        expect(updated?.approver).toEqual({ kind: 'owner_admin' });
        expect(await deleteApprovalRule(tx, mandatory.id)).toBe(false);
        expect(await deleteApprovalRule(tx, extra.id)).toBe(true);
      });
      const other = await withCompany(app, b.companyId, (tx) => listApprovalRules(tx, worker));
      expect(other).toEqual([]);
    });

    it('a second mandatory rule for the same action is refused', async () => {
      const worker = await addWorker(app, a);
      const insert = () =>
        withCompany(app, a.companyId, (tx) =>
          insertApprovalRule(tx, {
            workerId: worker,
            input: {
              actionKey: 'demo.send',
              condition: { kind: 'always' },
              approver: { kind: 'manager' },
            },
            mandatory: true,
            createdByMemberId: a.ownerMemberId,
          }),
        );
      await insert();
      expect(await dbError(insert())).toMatch(/approval_rules_one_mandatory_uq/);
    });

    it('createApproval: requirements + Task waiting_approval, code without 0 O 1 I, 24 / 72 hours by the database clock', async () => {
      const { taskId, approval } = await pending(a, [MANAGER, OWNER_ADMIN]);
      expect(approval.code).toMatch(/^[A-HJ-NP-Z2-9]{4}$/);
      expect(approval.expiresAt.getTime() - approval.createdAt.getTime()).toBe(72 * 3600_000);
      expect(approval.remindAt.getTime() - approval.createdAt.getTime()).toBe(24 * 3600_000);
      await withCompany(app, a.companyId, async (tx) => {
        const [task] = await tx.select().from(tasks).where(eq(tasks.id, taskId));
        expect(task?.status).toBe('waiting_approval');
        expect(task?.finishedAt).toBeNull();
        expect(await requirementsOf(tx, [approval.id])).toHaveLength(2);
      });
    });

    it('createApproval on a Task that is not running writes nothing', async () => {
      const taskId = await runningTask(a);
      await withCompany(app, a.companyId, (tx) =>
        tx
          .update(tasks)
          .set({ status: 'failed', stopReason: 'runner_lost', finishedAt: sql`now()` })
          .where(eq(tasks.id, taskId)),
      );
      const outcome = await withCompany(app, a.companyId, (tx) =>
        createApproval(tx, {
          taskId,
          workerId: a.workerId,
          assignerMemberId: a.employeeId,
          actionKey: 'demo.send',
          payload: payload({ nonce: 'x' }),
          groups: [MANAGER],
        }),
      );
      expect(outcome.kind).toBe('task_not_running');
      const rows = await withCompany(app, a.companyId, (tx) =>
        tx.select().from(approvals).where(eq(approvals.taskId, taskId)),
      );
      expect(rows).toHaveLength(0);
    });

    it('dedupe (#194): same call → duplicate; other parameters → new; two at once → one', async () => {
      const same = payload({ nonce: 'dup' });
      const first = await pending(a, [MANAGER], { nonce: 'dup' });
      const secondTask = await runningTask(a);
      const again = await withCompany(app, a.companyId, (tx) =>
        createApproval(tx, {
          taskId: secondTask,
          workerId: a.workerId,
          assignerMemberId: a.employeeId,
          actionKey: 'demo.send',
          payload: same,
          groups: [MANAGER],
        }),
      );
      expect(again).toEqual({ kind: 'duplicate', code: first.approval.code });
      const [task] = await withCompany(app, a.companyId, (tx) =>
        tx.select().from(tasks).where(eq(tasks.id, secondTask)),
      );
      expect(task?.status).toBe('running');

      const raceTasks = [await runningTask(b), await runningTask(b)];
      const results = await Promise.all(
        raceTasks.map((taskId) =>
          withCompany(app, b.companyId, (tx) =>
            createApproval(tx, {
              taskId,
              workerId: b.workerId,
              assignerMemberId: b.employeeId,
              actionKey: 'demo.send',
              payload: payload({ nonce: 'race' }),
              groups: [MANAGER],
            }),
          ),
        ),
      );
      expect(results.map((result) => result.kind).sort()).toEqual(['created', 'duplicate']);
    });

    it('inbox lists: pending, assigned by me, finished with a cursor; pending of a conversation', async () => {
      const w = await world('inbox');
      const one = await pending(w, [MANAGER]);
      const two = await pending(w, [MANAGER]);
      await withCompany(app, w.companyId, async (tx) => {
        expect((await pendingApprovals(tx)).map((row) => row.id).sort()).toEqual(
          [one.approval.id, two.approval.id].sort(),
        );
        expect(await openApprovalsAssignedBy(tx, w.employeeId, 50)).toHaveLength(2);
        expect(
          await pendingApprovalsOfConversation(tx, w.conversationId, w.employeeId),
        ).toHaveLength(2);
      });
      const queue = createRecordingApprovalQueue();
      for (const id of [one.approval.id, two.approval.id]) {
        await withCompany(app, w.companyId, (tx) =>
          decideApproval(
            tx,
            { approvalId: id, memberId: w.managerId, decision: 'reject', via: 'web' },
            { queue },
          ),
        );
      }
      await withCompany(app, w.companyId, async (tx) => {
        const page1 = await finishedApprovalsOf(tx, w.managerId, { cursor: null, limit: 1 });
        expect(page1).toHaveLength(1);
        const first = page1[0];
        if (!first) throw new Error('no row');
        const page2 = await finishedApprovalsOf(tx, w.managerId, {
          cursor: { at: first.decidedAt ?? first.createdAt, id: first.id },
          limit: 5,
        });
        expect(page2.map((row) => row.id)).not.toContain(first.id);
        expect(page2).toHaveLength(1);
      });
    });
  });

  it('2.4: a Task waiting for approval does not hold the conversation', async () => {
    const w = await world('next');
    await pending(w, [MANAGER]);
    const queued = await withCompany(app, w.companyId, async (tx) => {
      await lockConversation(tx, w.conversationId);
      const { task } = await joinOrCreateTask(tx, {
        companyId: w.companyId,
        workerId: w.workerId,
        conversationId: w.conversationId,
        memberId: w.employeeId,
        source: 'web',
        window: { ...DEFAULT_COALESCE_WINDOW, gapMs: 0, maxMs: 0 },
      });
      const outcome = await closeWindowIfDue(tx, task.id, {
        ...DEFAULT_COALESCE_WINDOW,
        gapMs: 0,
        maxMs: 0,
      });
      expect(outcome).toEqual({ kind: 'queued', runnable: true });
      expect(await nextRunnable(tx, w.conversationId)).toBe(task.id);
      return task.id;
    });
    const claimed = await withCompany(app, w.companyId, (tx) => claimTask(tx, queued));
    expect(claimed?.status).toBe('running');
  });

  it('2.5: the 90-day clean-up empties content and keeps status, code, who and when', async () => {
    const w = await world('old');
    const { approval } = await pending(w, [MANAGER]);
    const queue = createRecordingApprovalQueue();
    await withCompany(app, w.companyId, (tx) =>
      decideApproval(
        tx,
        {
          approvalId: approval.id,
          memberId: w.managerId,
          decision: 'reject',
          via: 'web',
          reason: 'Đã gọi điện rồi',
        },
        { queue },
      ),
    );
    await owner.pool.query(
      `update approvals set created_at = now() - interval '91 days' where id = $1`,
      [approval.id],
    );
    expect(await approvalContentCleanup(app)).toBeGreaterThanOrEqual(1);
    const row = await withCompany(app, w.companyId, (tx) => approvalById(tx, approval.id));
    expect(row).toMatchObject({
      status: 'rejected',
      code: approval.code,
      proposedPayload: null,
      approvedPayload: null,
      rejectReason: null,
    });
    expect(row?.decidedAt).not.toBeNull();
    const [requirement] = await withCompany(app, w.companyId, (tx) =>
      requirementsOf(tx, [approval.id]),
    );
    expect(requirement?.decidedByMemberId).toBe(w.managerId);
  });

  describe('sweep helpers (design D9)', () => {
    it('remind once, expire after 72 hours, both by the database clock', async () => {
      const w = await world('sweep');
      const { approval } = await pending(w, [MANAGER]);
      await owner.pool.query(
        `update approvals set remind_at = now() - interval '1 minute' where id = $1`,
        [approval.id],
      );
      const due = await approvalsDue(app, 300);
      expect(due).toContainEqual({
        companyId: w.companyId,
        approvalId: approval.id,
        kind: 'remind',
      });
      expect(await withCompany(app, w.companyId, (tx) => markReminded(tx, approval.id))).toBe(true);
      expect(await withCompany(app, w.companyId, (tx) => markReminded(tx, approval.id))).toBe(
        false,
      );
      expect(
        await withCompany(app, w.companyId, (tx) => expireApproval(tx, approval.id)),
      ).toBeNull();
      await owner.pool.query(
        `update approvals set expires_at = now() - interval '1 minute' where id = $1`,
        [approval.id],
      );
      expect(
        (await approvalsDue(app, 300)).find((item) => item.approvalId === approval.id)?.kind,
      ).toBe('expire');
      const expired = await withCompany(app, w.companyId, (tx) => expireApproval(tx, approval.id));
      expect(expired?.status).toBe('expired');
    });

    it('cancelWorkerApprovals cancels pending ones and their Tasks (D10)', async () => {
      const w = await world('suspend');
      const { approval, taskId } = await pending(w, [MANAGER]);
      const cancelled = await withCompany(app, w.companyId, (tx) =>
        cancelWorkerApprovals(tx, w.workerId, 'worker_suspended'),
      );
      expect(cancelled.map((row) => row.id)).toEqual([approval.id]);
      const [task] = await withCompany(app, w.companyId, (tx) =>
        tx.select().from(tasks).where(eq(tasks.id, taskId)),
      );
      expect(task).toMatchObject({ status: 'cancelled', stopReason: 'worker_suspended' });
    });
  });

  describe('decideApproval (task 4.2)', () => {
    it('two clicks at once: one wins, the other gets already_decided', async () => {
      const w = await world('race');
      const { approval } = await pending(w, [MANAGER]);
      const queue = createRecordingApprovalQueue();
      const results = await Promise.all(
        (['approve', 'reject'] as const).map((decision) =>
          withCompany(app, w.companyId, (tx) =>
            decideApproval(
              tx,
              { approvalId: approval.id, memberId: w.managerId, decision, via: 'web' },
              { queue },
            ),
          ),
        ),
      );
      expect(results.map((result) => result.kind).sort()).toEqual(['already_decided', 'recorded']);
      expect(queue.jobs.filter((job) => job.kind === 'execute').length).toBeLessThanOrEqual(1);
    });

    it('someone outside the group is refused with an AuditEvent and nothing changes', async () => {
      const w = await world('denied');
      const { approval } = await pending(w, [MANAGER]);
      const queue = createRecordingApprovalQueue();
      const outcome = await withCompany(app, w.companyId, (tx) =>
        decideApproval(
          tx,
          { approvalId: approval.id, memberId: w.ownerMemberId, decision: 'approve', via: 'web' },
          { queue },
        ),
      );
      expect(outcome.kind).toBe('forbidden');
      expect(queue.jobs).toEqual([]);
      const audit = await withCompany(app, w.companyId, (tx) =>
        tx.select().from(auditEvents).where(eq(auditEvents.targetId, approval.id)),
      );
      expect(audit.map((event) => event.action)).toEqual(['access.denied']);
      expect(
        (await withCompany(app, w.companyId, (tx) => approvalById(tx, approval.id)))?.status,
      ).toBe('pending');
    });

    it('two groups: one approval records, both approve → approved + execute job in the transaction', async () => {
      const w = await world('two');
      const { approval } = await pending(w, [MANAGER, OWNER_ADMIN]);
      const queue = createRecordingApprovalQueue();
      const first = await withCompany(app, w.companyId, (tx) =>
        decideApproval(
          tx,
          { approvalId: approval.id, memberId: w.managerId, decision: 'approve', via: 'telegram' },
          { queue },
        ),
      );
      expect(first).toMatchObject({ kind: 'recorded', status: 'pending' });
      const second = await withCompany(app, w.companyId, (tx) =>
        decideApproval(
          tx,
          { approvalId: approval.id, memberId: w.adminId, decision: 'approve', via: 'web' },
          { queue },
        ),
      );
      expect(second).toMatchObject({ kind: 'recorded', status: 'approved' });
      expect(queue.jobs.filter((job) => job.kind === 'execute')).toHaveLength(1);
      const audit = await withCompany(app, w.companyId, (tx) =>
        tx.select().from(auditEvents).where(eq(auditEvents.targetId, approval.id)),
      );
      expect(audit.map((event) => event.fields)).toContainEqual(['via:telegram']);
    });

    it('edit after one group approved → edit_locked (#193), approved_payload stays NULL', async () => {
      const w = await world('locked');
      const { approval } = await pending(w, [MANAGER, OWNER_ADMIN], { amountVnd: 80_000_000 });
      const queue = createRecordingApprovalQueue();
      await withCompany(app, w.companyId, (tx) =>
        decideApproval(
          tx,
          { approvalId: approval.id, memberId: w.managerId, decision: 'approve', via: 'web' },
          { queue },
        ),
      );
      const edit = await withCompany(app, w.companyId, (tx) =>
        decideApproval(
          tx,
          {
            approvalId: approval.id,
            memberId: w.adminId,
            decision: 'approve',
            via: 'web',
            edited: { body: 'Sửa' },
          },
          { queue },
        ),
      );
      expect(edit.kind).toBe('edit_locked');
      const row = await withCompany(app, w.companyId, (tx) => approvalById(tx, approval.id));
      expect(row).toMatchObject({ status: 'pending', approvedPayload: null });
    });

    it('edit over the threshold of an Owner / Admin rule → edit_needs_other (spec "Bản sửa vượt ngưỡng")', async () => {
      const w = await world('over');
      await withCompany(app, w.companyId, (tx) =>
        insertApprovalRule(tx, {
          workerId: w.workerId,
          input: {
            actionKey: 'demo.send',
            condition: { kind: 'amount_gt', gtVnd: 50_000_000 },
            approver: { kind: 'owner_admin' },
          },
          mandatory: false,
          createdByMemberId: w.ownerMemberId,
        }),
      );
      const ruleGroup: RequiredGroup = {
        approver: { kind: 'manager' },
        reasons: [{ kind: 'rule', ruleId: null, condition: { kind: 'always' }, mandatory: true }],
      };
      const { approval } = await pending(w, [ruleGroup], { amountVnd: 10_000_000 });
      const queue = createRecordingApprovalQueue();
      const edit = await withCompany(app, w.companyId, (tx) =>
        decideApproval(
          tx,
          {
            approvalId: approval.id,
            memberId: w.managerId,
            decision: 'approve',
            via: 'web',
            edited: { amountVnd: 90_000_000 },
          },
          { queue },
        ),
      );
      expect(edit.kind).toBe('edit_needs_other');
      const row = await withCompany(app, w.companyId, (tx) => approvalById(tx, approval.id));
      expect(row).toMatchObject({ status: 'pending', approvedPayload: null });
      expect(
        await withCompany(app, w.companyId, (tx) => requirementsOf(tx, [approval.id])),
      ).toHaveLength(1);
    });

    it('edit below the threshold drops "Owner hoặc Admin": the manager alone approves (re-review PR #64)', async () => {
      const w = await world('under');
      await withCompany(app, w.companyId, (tx) =>
        insertApprovalRule(tx, {
          workerId: w.workerId,
          input: {
            actionKey: 'demo.send',
            condition: { kind: 'amount_gt', gtVnd: 50_000_000 },
            approver: { kind: 'owner_admin' },
          },
          mandatory: false,
          createdByMemberId: w.ownerMemberId,
        }),
      );
      const mandatory: RequiredGroup = {
        approver: { kind: 'manager' },
        reasons: [{ kind: 'rule', ruleId: null, condition: { kind: 'always' }, mandatory: true }],
      };
      const { approval } = await pending(w, [mandatory, OWNER_ADMIN], { amountVnd: 80_000_000 });
      const queue = createRecordingApprovalQueue();
      const outcome = await withCompany(app, w.companyId, (tx) =>
        decideApproval(
          tx,
          {
            approvalId: approval.id,
            memberId: w.managerId,
            decision: 'approve',
            via: 'web',
            edited: { amountVnd: 40_000_000 },
          },
          { queue },
        ),
      );
      expect(outcome).toMatchObject({ kind: 'recorded', status: 'approved' });
      const row = await withCompany(app, w.companyId, (tx) => approvalById(tx, approval.id));
      expect(row?.approvedPayload).toMatchObject({ amountVnd: 40_000_000 });
      expect(row?.proposedPayload).toMatchObject({ amountVnd: 80_000_000 });
      const kinds = (
        await withCompany(app, w.companyId, (tx) => requirementsOf(tx, [approval.id]))
      ).map((requirement) => requirement.approverKind);
      expect(kinds).toEqual(['manager']);
    });

    it('a field that is not editable is refused', async () => {
      const w = await world('field');
      const { approval } = await pending(w, [MANAGER]);
      const outcome = await withCompany(app, w.companyId, (tx) =>
        decideApproval(
          tx,
          {
            approvalId: approval.id,
            memberId: w.managerId,
            decision: 'approve',
            via: 'web',
            edited: { to: 'x@y.vn' },
          },
          { queue: createRecordingApprovalQueue() },
        ),
      );
      expect(outcome).toEqual({ kind: 'edit_invalid', fields: ['to'] });
    });

    it('reject cancels the Task with approval_rejected and keeps the reason out of the log', async () => {
      const w = await world('reject');
      const { approval, taskId } = await pending(w, [MANAGER]);
      const outcome = await withCompany(app, w.companyId, (tx) =>
        decideApproval(
          tx,
          {
            approvalId: approval.id,
            memberId: w.managerId,
            decision: 'reject',
            via: 'web',
            reason: 'Đã gọi điện rồi',
          },
          { queue: createRecordingApprovalQueue() },
        ),
      );
      expect(outcome).toMatchObject({ kind: 'recorded', status: 'rejected' });
      const [task] = await withCompany(app, w.companyId, (tx) =>
        tx.select().from(tasks).where(eq(tasks.id, taskId)),
      );
      expect(task).toMatchObject({ status: 'cancelled', stopReason: 'approval_rejected' });
      const audit = await withCompany(app, w.companyId, (tx) =>
        tx.select().from(auditEvents).where(eq(auditEvents.targetId, approval.id)),
      );
      expect(JSON.stringify(audit)).not.toContain('gọi điện');
    });

    it('after 72 hours a click gets already_decided even before the sweep ran', async () => {
      const w = await world('late');
      const { approval } = await pending(w, [MANAGER]);
      await owner.pool.query(
        `update approvals set expires_at = now() - interval '1 second' where id = $1`,
        [approval.id],
      );
      const outcome = await withCompany(app, w.companyId, (tx) =>
        decideApproval(
          tx,
          { approvalId: approval.id, memberId: w.managerId, decision: 'approve', via: 'telegram' },
          { queue: createRecordingApprovalQueue() },
        ),
      );
      expect(outcome.kind).toBe('already_decided');
    });
  });
});
