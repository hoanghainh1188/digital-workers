import { randomUUID } from 'node:crypto';
import { createBudgetWarner } from '@dw/channels';
import { workerActions } from '@dw/connectors';
import {
  type Database,
  insertApprovalRule,
  recordTaskSkill,
  tasks,
  withCompany,
  workers,
} from '@dw/db';
import { eq } from '@dw/db/drizzle';
import { createRecordingApprovalQueue } from '@dw/db/queue';
import {
  addMember,
  addSkill,
  addSkillVersion,
  addWorker,
  assignSkill,
  seedTenant,
  type TenantFixture,
} from '@dw/db/testing/fixtures';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeRuntime, rows, startDatabase, taskOf } from './support.ts';

/** Change add-payroll-and-morning-report: the runner's part (tasks 1.3, 3.1). */

type Db = Awaited<ReturnType<typeof startDatabase>>;

describe('payroll in the runner', () => {
  let db: Db;
  let app: Database;
  let tenant: TenantFixture;
  let other: TenantFixture;

  beforeAll(async () => {
    db = await startDatabase();
    app = db.app;
    tenant = await seedTenant(app, 'payroll-runner', { balanceVnd: 1_000_000 });
    other = await seedTenant(app, 'payroll-runner-b', { balanceVnd: 1_000_000 });
  });

  afterAll(async () => {
    await db?.stop();
  });

  async function skill(t: TenantFixture, workerId: string | null, name: string) {
    const skillId = await addSkill(app, t, name);
    await addSkillVersion(app, t, skillId, {
      number: 1,
      description: name,
      files: { 'SKILL.md': `# ${name}` },
      approve: true,
    });
    if (workerId) await assignSkill(app, t, workerId, skillId);
    return skillId;
  }

  /** Runs one Task whose model calls `load_skill` for `names` (one call per step). */
  async function runWithLoads(workerId: string, steps: ReadonlyArray<readonly string[]>) {
    const rt = makeRuntime(app);
    for (const names of steps) {
      rt.fake.script.push({
        inputTokens: 1,
        outputTokens: 1,
        toolCalls: names.map((name) => ({ toolName: 'load_skill', input: { name } })),
      });
    }
    rt.fake.script.push({ text: 'Xong', inputTokens: 1, outputTokens: 1 });
    const { result } = await rt.say(tenant.companyId, workerId, tenant.ownerMemberId, 'Làm việc');
    if (result.kind !== 'stored' || !result.taskId) throw new Error('not accepted');
    await rt.drain();
    return taskOf(app, tenant.companyId, result.taskId);
  }

  async function skillOf(taskId: string) {
    const [row] = await withCompany(app, tenant.companyId, (tx) =>
      tx.select({ skillId: tasks.skillId }).from(tasks).where(eq(tasks.id, taskId)),
    );
    return row?.skillId ?? null;
  }

  describe('kind of work of a Task (1.3)', () => {
    it('two skills loaded → the first one is recorded', async () => {
      const workerId = await addWorker(app, tenant);
      const first = await skill(tenant, workerId, 'bao-gia-1');
      await skill(tenant, workerId, 'ton-kho-1');
      const task = await runWithLoads(workerId, [['bao-gia-1'], ['ton-kho-1']]);
      expect(task.status).toBe('succeeded');
      expect(await skillOf(task.id)).toBe(first);
    });

    it('a failed load first → the skill that loaded is recorded', async () => {
      const workerId = await addWorker(app, tenant);
      const loaded = await skill(tenant, workerId, 'bao-gia-2');
      const task = await runWithLoads(workerId, [['khong-co'], ['bao-gia-2']]);
      expect(await skillOf(task.id)).toBe(loaded);
    });

    it('no skill loaded → NULL', async () => {
      const workerId = await addWorker(app, tenant);
      const task = await runWithLoads(workerId, []);
      expect(task.status).toBe('succeeded');
      expect(await skillOf(task.id)).toBeNull();
    });

    it("company B's skill is never recorded in company A's Task", async () => {
      const workerId = await addWorker(app, tenant);
      const foreign = await skill(other, null, 'cua-cong-ty-b');
      const task = await runWithLoads(workerId, [['cua-cong-ty-b']]);
      expect(await skillOf(task.id)).toBeNull();
      // Even handed the id directly, the write is skipped without failing the step.
      await withCompany(app, tenant.companyId, (tx) => recordTaskSkill(tx, task.id, foreign));
      expect(await skillOf(task.id)).toBeNull();
    });
  });
  describe('80% budget warning (3.1)', () => {
    const DAY = 24 * 60 * 60 * 1000;
    const SECRET = 'Báo giá riêng cho khách Hoà Bình';

    /** A past CostEntry of `vnd` đồng for the worker, outside any Task. */
    async function spend(t: TenantFixture, workerId: string, vnd: number, at = new Date()) {
      await rows(
        app,
        t.companyId,
        `insert into cost_entries (company_id, worker_id, provider, model, price_id, input_tokens,
           output_tokens, cache_read_tokens, cache_write_tokens, vnd_per_usd, multiplier_permille,
           real_cost_microvnd, charge_microvnd, created_at)
         select $1, $2, provider, model, id, 1, 1, 0, 0, 25400, 1300, 0, $3::bigint * 1000000, $4
           from model_prices limit 1`,
        [t.companyId, workerId, vnd, at.toISOString()],
      );
    }

    /** A runtime whose 80% emails land in `emails`; `shift` moves the runner's clock. */
    function runtime(clock: { shift: number }, extra: Parameters<typeof makeRuntime>[1] = {}) {
      const rt0 = makeRuntime(app);
      const onBudgetWarning = createBudgetWarner({
        mailer: rt0.mailer,
        webOrigin: 'http://localhost:5173',
        logger: rt0.log.logger,
      });
      const rt = makeRuntime(app, {
        extra: { ...extra?.extra, onBudgetWarning, now: () => Date.now() + clock.shift },
      });
      return { rt, emails: rt0.emails, log: rt0.log };
    }

    async function managed(t: TenantFixture, name: string, budgetVnd: number) {
      // A worker's manager may be any active member; a department has one Trưởng phòng.
      const manager = await addMember(app, t, 'admin', {
        departmentId: null,
        email: `quanly-${randomUUID().slice(0, 8)}@example.com`,
      });
      const workerId = await addWorker(app, t, { name, budgetVnd, managerMemberId: manager });
      return workerId;
    }

    it('80% → one email; 95% → none; raised budget back to 80% → none; next month → one', async () => {
      const clock = { shift: 0 };
      const { rt, emails } = runtime(clock);
      const workerId = await managed(tenant, 'Huy Ngân Sách', 10_000);
      await spend(tenant, workerId, 7_990);
      const first = await rt.say(tenant.companyId, workerId, tenant.ownerMemberId, SECRET);
      await rt.drain();
      expect(emails).toHaveLength(1);
      expect(emails[0]?.subject).toContain('Huy Ngân Sách đã dùng 80% ngân sách');
      expect(emails[0]?.text).toContain('10.000');
      expect(emails[0]?.text).toContain(`/workers/${workerId}`);
      expect(JSON.stringify(emails[0])).not.toContain('Hoà Bình');
      expect(JSON.stringify(emails[0])).not.toContain('Dạ, em gửi báo giá');

      await spend(tenant, workerId, 1_500);
      await rt.say(tenant.companyId, workerId, tenant.ownerMemberId, 'Tiếp', first.conversationId);
      await rt.drain();
      expect(emails).toHaveLength(1);

      await withCompany(app, tenant.companyId, (tx) =>
        tx.update(workers).set({ monthlyBudgetVnd: 20_000 }).where(eq(workers.id, workerId)),
      );
      await spend(tenant, workerId, 6_600);
      await rt.say(tenant.companyId, workerId, tenant.ownerMemberId, 'Nữa', first.conversationId);
      await rt.drain();
      expect(emails).toHaveLength(1);

      // The runner's clock in the next Vietnam month, with that month's spend at 80%.
      clock.shift = 35 * DAY;
      await spend(tenant, workerId, 16_000, new Date(Date.now() + 34 * DAY));
      await rt.say(
        tenant.companyId,
        workerId,
        tenant.ownerMemberId,
        'Tháng sau',
        first.conversationId,
      );
      await rt.drain();
      expect(emails).toHaveLength(2);
      const months = await rows<{ month: string }>(
        app,
        tenant.companyId,
        'select month from worker_budget_warnings where worker_id = $1 order by month',
        [workerId],
      );
      expect(months).toHaveLength(2);
    });

    it('two Tasks ending at the same time → one email; company B gets nothing', async () => {
      const { rt, emails } = runtime({ shift: 0 });
      const workerId = await managed(tenant, 'Lan Song Song', 10_000);
      const bWorker = await managed(other, 'Của B', 10_000);
      await spend(tenant, workerId, 7_990);
      await rt.say(tenant.companyId, workerId, tenant.ownerMemberId, 'Việc một');
      // Another person's conversation: the two Tasks are not serialised by one conversation.
      const admin = await addMember(app, tenant, 'admin', { departmentId: null });
      await rt.say(tenant.companyId, workerId, admin, 'Việc hai');
      for (let job = rt.queue.starts.shift(); job; job = rt.queue.starts.shift()) {
        await rt.handlers.start(job.job);
      }
      const runs = rt.queue.runs.splice(0);
      expect(runs).toHaveLength(2);
      await Promise.all(runs.map((run) => rt.handlers.run(run)));
      await rt.drain();
      expect(emails).toHaveLength(1);
      expect(emails[0]?.subject).toContain('Lan Song Song');
      const inB = await rows(app, other.companyId, 'select 1 from worker_budget_warnings');
      expect(inB).toEqual([]);
      expect(JSON.stringify(emails)).not.toContain('Của B');
      expect(bWorker).toBeTruthy();
    });

    it('a Task that stops for an Approval → the email at that stop (review #99)', async () => {
      const { rt, emails } = runtime(
        { shift: 0 },
        {
          extra: {
            approvals: {
              actions: workerActions({ demo: true }),
              queue: createRecordingApprovalQueue(),
            },
          },
        },
      );
      const workerId = await managed(tenant, 'Thu Chờ Duyệt', 10_000);
      await withCompany(app, tenant.companyId, (tx) =>
        insertApprovalRule(tx, {
          workerId,
          input: {
            actionKey: 'demo.send',
            condition: { kind: 'external_recipient' },
            approver: { kind: 'manager' },
          },
          mandatory: true,
          createdByMemberId: tenant.ownerMemberId,
        }),
      );
      // This step costs only ~6đ: start just under 80%.
      await spend(tenant, workerId, 7_999);
      rt.fake.script.push({
        inputTokens: 10,
        outputTokens: 10,
        toolCalls: [
          {
            toolName: 'demo_send',
            input: {
              to: 'minhphat.dl@gmail.com',
              subject: 'Báo giá',
              body: SECRET,
              amountVnd: 285_000,
            },
          },
        ],
      });
      const { result } = await rt.say(tenant.companyId, workerId, tenant.ownerMemberId, 'Gửi');
      await rt.drain();
      if (result.kind !== 'stored' || !result.taskId) throw new Error('not accepted');
      // A rejection or expiry later ends the Task outside the runner: no second chance.
      expect((await taskOf(app, tenant.companyId, result.taskId)).status).toBe('waiting_approval');
      expect(emails).toHaveLength(1);
      expect(emails[0]?.subject).toContain('Thu Chờ Duyệt');
      expect(JSON.stringify(emails[0])).not.toContain('Hoà Bình');
    });

    it('no manager → no email, a log line without the name', async () => {
      const { rt, emails, log } = runtime({ shift: 0 });
      const workerId = await addWorker(app, tenant, { name: 'Minh Không Sếp', budgetVnd: 10_000 });
      await spend(tenant, workerId, 7_990);
      await rt.say(tenant.companyId, workerId, tenant.ownerMemberId, 'Làm');
      await rt.drain();
      expect(emails).toHaveLength(0);
      expect(log.text()).toContain('budget warning skipped: no manager');
      expect(log.text()).not.toContain('Minh Không Sếp');
    });
  });
});
