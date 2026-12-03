import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ScheduleRule } from '@dw/core';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  auditEvents,
  claimDueSchedule,
  createDatabase,
  createSchedule,
  createScheduledTask,
  type Database,
  deleteSchedule,
  lastScheduleRuns,
  listSchedules,
  onWorkerOffboarded,
  openConversation,
  recordScheduleRun,
  type ScheduleContent,
  scheduleRuns,
  setScheduleEnabled,
  taskMessages,
  tasks,
  updateScheduleContent,
  withCompany,
  workerSchedules,
} from '../src/index.ts';
import { migrationsFolder, runMigrations } from '../src/migrate.ts';
import { addMember, addWorker, seedTenant, type TenantFixture } from './fixtures.ts';
import { startTestPostgres, type TestPostgres } from './pg.ts';

const MON_FRI = 0b0011111;
const RULE: ScheduleRule = {
  repeat: 'weekly',
  weekdays: MON_FRI,
  monthDay: null,
  minuteOfDay: 480,
};
const content = (extra: Partial<ScheduleContent> = {}): ScheduleContent => ({
  ...RULE,
  instruction: 'Đọc bảng đơn hàng, nhắc đại lý chưa đặt.',
  destination: 'web',
  chatGroupId: null,
  ...extra,
});
/** Thursday 2026-12-03 15:00 in Vietnam. */
const THURSDAY_PM = new Date('2026-12-03T08:00:00Z');
/** Friday 2026-12-04 08:00 in Vietnam. */
const FRIDAY_8 = new Date('2026-12-04T01:00:00Z');
const DAY = 24 * 60 * 60 * 1000;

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
  readonly headId: string;
  readonly workerId: string;
}

describe('schedules in the database (add-schedules tasks 2.2, 2.3)', () => {
  let pgTest: TestPostgres;
  let folder: string;
  let app: Database;
  let a: World;
  let b: World;

  async function world(label: string): Promise<World> {
    const tenant = await seedTenant(app, label);
    const headId = await addMember(app, tenant, 'manager');
    const workerId = await addWorker(app, tenant, { managerMemberId: headId });
    return { ...tenant, headId, workerId };
  }

  async function schedule(w: World, extra: Partial<ScheduleContent> = {}) {
    const row = await withCompany(app, w.companyId, (tx) =>
      createSchedule(tx, {
        companyId: w.companyId,
        workerId: w.workerId,
        ownerMemberId: w.headId,
        content: content(extra),
        now: THURSDAY_PM,
      }),
    );
    if (!row) throw new Error('limit reached');
    return row;
  }

  beforeAll(async () => {
    pgTest = await startTestPostgres({ migrate: false });
    // Task 2.2: the schema of `main` (0000–0012) first, then 0013 on top.
    folder = await mkdtemp(join(tmpdir(), 'dw-migrations-'));
    await cp(migrationsFolder, folder, { recursive: true });
    const journalPath = join(folder, 'meta', '_journal.json');
    const journal = JSON.parse(await readFile(journalPath, 'utf8'));
    const full = structuredClone(journal);
    journal.entries = journal.entries.filter((entry: { idx: number }) => entry.idx <= 12);
    await writeFile(journalPath, JSON.stringify(journal));
    await runMigrations(pgTest.ownerUrl, folder);
    app = createDatabase(pgTest.appUrl, { max: 8 });
    a = await world('a');
    b = await world('b');
    await writeFile(journalPath, JSON.stringify(full));
    await runMigrations(pgTest.ownerUrl, folder);
  });

  afterAll(async () => {
    await rm(folder, { recursive: true, force: true });
    await app?.close();
    await pgTest?.stop();
  });

  describe('2.2 migration 0013', () => {
    it('the previous release still writes Tasks and messages (new columns stay NULL)', async () => {
      // What the running release does: plain SQL without schedule_id / schedule_label.
      const rows = await withCompany(app, a.companyId, async (tx) => {
        const result = await tx.execute<{
          schedule_id: string | null;
          schedule_label: string | null;
        }>(sql`
          with conv as (insert into chat_conversations (company_id, worker_id, member_id)
                          values (${a.companyId}::uuid, ${a.workerId}::uuid, ${a.headId}::uuid) returning id),
               t as (insert into tasks (company_id, worker_id, conversation_id, requested_by_member_id, source)
                       select ${a.companyId}::uuid, ${a.workerId}::uuid, conv.id, ${a.headId}::uuid, 'web'
                         from conv returning id, conversation_id, schedule_id),
               m as (insert into task_messages (company_id, conversation_id, task_id, role, content)
                       select ${a.companyId}::uuid, t.conversation_id, t.id, 'user', 'Chào' from t
                       returning schedule_label)
          select t.schedule_id, m.schedule_label from t, m`);
        return result.rows;
      });
      expect(rows[0]).toEqual({ schedule_id: null, schedule_label: null });
    });

    it('dw_app cannot delete or change audit events, schedules or runs', async () => {
      await withCompany(app, a.companyId, async (tx) => {
        await tx.insert(auditEvents).values({
          companyId: a.companyId,
          actorMemberId: a.headId,
          action: 'test.event',
          targetType: 'test',
        });
      });
      const s = await schedule(a);
      expect(await dbError(withCompany(app, a.companyId, (tx) => tx.delete(auditEvents)))).toMatch(
        /permission denied/,
      );
      expect(
        await dbError(
          withCompany(app, a.companyId, (tx) =>
            tx.update(auditEvents).set({ action: 'x' }).where(eq(auditEvents.action, 'test.event')),
          ),
        ),
      ).toMatch(/permission denied/);
      expect(
        await dbError(
          withCompany(app, a.companyId, (tx) =>
            tx.delete(workerSchedules).where(eq(workerSchedules.id, s.id)),
          ),
        ),
      ).toMatch(/permission denied/);
      expect(await dbError(withCompany(app, a.companyId, (tx) => tx.delete(scheduleRuns)))).toMatch(
        /permission denied/,
      );
    });

    it("company B reads none of A's schedules or runs and cannot write into them", async () => {
      const s = await schedule(a);
      await withCompany(app, a.companyId, async (tx) => {
        await recordScheduleRun(tx, {
          schedule: s,
          dueAt: new Date('2026-11-30T01:00:00Z'),
          outcome: 'skipped',
          reason: 'worker_paused',
        });
      });
      await withCompany(app, b.companyId, async (tx) => {
        expect(await tx.select().from(workerSchedules).where(eq(workerSchedules.id, s.id))).toEqual(
          [],
        );
        expect(
          await tx.select().from(scheduleRuns).where(eq(scheduleRuns.scheduleId, s.id)),
        ).toEqual([]);
        const changed = await tx
          .update(workerSchedules)
          .set({ enabled: false })
          .where(eq(workerSchedules.id, s.id))
          .returning();
        expect(changed).toEqual([]);
      });
      expect(
        await dbError(
          withCompany(app, b.companyId, (tx) =>
            tx.insert(workerSchedules).values({
              companyId: a.companyId,
              workerId: a.workerId,
              ownerMemberId: a.headId,
              ...content(),
              nextRunAt: FRIDAY_8,
            }),
          ),
        ),
      ).toMatch(/row-level security/);
    });

    it('CHECKs reject a schedule the form could never produce', async () => {
      const bad = [
        { minuteOfDay: 490 },
        { repeat: 'monthly' as const, weekdays: null, monthDay: 30 },
        { weekdays: 0 },
        { destination: 'group' as const, chatGroupId: null },
        { instruction: 'x'.repeat(2001) },
      ];
      for (const extra of bad) {
        const message = await dbError(
          withCompany(app, a.companyId, (tx) =>
            tx.insert(workerSchedules).values({
              companyId: a.companyId,
              workerId: a.workerId,
              ownerMemberId: a.headId,
              ...content(extra),
              nextRunAt: FRIDAY_8,
            }),
          ),
        );
        expect(message, JSON.stringify(extra)).toMatch(/check constraint/);
      }
    });
  });

  describe('2.3 reading and writing schedules', () => {
    it('counts at most 10 live schedules per worker, deleted ones excluded', async () => {
      const w = await world('limit');
      const made: Array<{ id: string }> = [];
      for (let i = 0; i < 10; i++) made.push(await schedule(w));
      const eleventh = await withCompany(app, w.companyId, (tx) =>
        createSchedule(tx, {
          companyId: w.companyId,
          workerId: w.workerId,
          ownerMemberId: w.headId,
          content: content(),
          now: THURSDAY_PM,
        }),
      );
      expect(eleventh).toBeNull();
      await withCompany(app, w.companyId, (tx) => deleteSchedule(tx, made[0]?.id ?? ''));
      expect(await schedule(w)).toBeTruthy();
      const rows = await withCompany(app, w.companyId, (tx) => listSchedules(tx, w.workerId));
      expect(rows).toHaveLength(10);
    });

    it('deleting drops the instruction and turns the schedule off', async () => {
      const s = await schedule(a);
      await withCompany(app, a.companyId, (tx) => deleteSchedule(tx, s.id));
      const [row] = await withCompany(app, a.companyId, (tx) =>
        tx.select().from(workerSchedules).where(eq(workerSchedules.id, s.id)),
      );
      expect(row).toMatchObject({ instruction: null, enabled: false });
      expect(row?.deletedAt).toBeInstanceOf(Date);
    });

    it('editing makes the editor the owner; toggling keeps the owner (design D4)', async () => {
      const s = await schedule(a);
      const adminId = await addMember(app, a, 'admin', { departmentId: null });
      const later = new Date(THURSDAY_PM.getTime() + 7 * DAY);
      await withCompany(app, a.companyId, async (tx) => {
        const off = await setScheduleEnabled(tx, { schedule: s, enabled: false, now: THURSDAY_PM });
        const on = await setScheduleEnabled(tx, {
          schedule: off ?? s,
          enabled: true,
          now: later,
        });
        expect(on?.ownerMemberId).toBe(a.headId);
        // Turned on a week later at 15:00 Thursday → Friday 08:00 of that week.
        expect(on?.nextRunAt.toISOString()).toBe('2026-12-11T01:00:00.000Z');
        const edited = await updateScheduleContent(tx, {
          scheduleId: s.id,
          ownerMemberId: adminId,
          content: content({ instruction: 'Chỉ dẫn mới' }),
          now: later,
        });
        expect(edited?.ownerMemberId).toBe(adminId);
      });
    });

    it('two claims of the same due schedule at once → one run, one Task', async () => {
      const w = await world('race');
      const s = await schedule(w);
      const conversationId = await withCompany(app, w.companyId, async (tx) => {
        const conversation = await openConversation(tx, w.companyId, w.workerId, w.headId);
        return conversation.id;
      });
      const now = new Date(FRIDAY_8.getTime() + 30_000);
      const attempt = () =>
        withCompany(app, w.companyId, async (tx) => {
          const claimed = await claimDueSchedule(tx, s.id, now);
          if (!claimed) return null;
          return createScheduledTask(tx, {
            schedule: claimed.schedule,
            dueAt: claimed.dueAt,
            conversationId,
            label: '08:00, Thứ 2 – Thứ 6',
          });
        });
      const results = await Promise.all([attempt(), attempt()]);
      expect(results.filter(Boolean)).toHaveLength(1);
      const created = results.find(Boolean);
      expect(created?.runNow).toBe(true);
      await withCompany(app, w.companyId, async (tx) => {
        const runs = await tx.select().from(scheduleRuns).where(eq(scheduleRuns.scheduleId, s.id));
        expect(runs).toHaveLength(1);
        expect(runs[0]).toMatchObject({ outcome: 'task', dueAt: FRIDAY_8 });
        const [task] = await tx.select().from(tasks).where(eq(tasks.scheduleId, s.id));
        expect(task).toMatchObject({
          source: 'schedule',
          status: 'queued',
          requestedByMemberId: w.headId,
          conversationId,
          workerId: w.workerId,
        });
        const messages = await tx
          .select()
          .from(taskMessages)
          .where(eq(taskMessages.taskId, task?.id ?? ''));
        expect(messages).toHaveLength(1);
        expect(messages[0]).toMatchObject({
          role: 'user',
          content: 'Đọc bảng đơn hàng, nhắc đại lý chưa đặt.',
          scheduleLabel: '08:00, Thứ 2 – Thứ 6',
        });
        const [moved] = await tx.select().from(workerSchedules).where(eq(workerSchedules.id, s.id));
        // Next due: Monday 2026-12-07 08:00 Vietnam.
        expect(moved?.nextRunAt.toISOString()).toBe('2026-12-07T01:00:00.000Z');
      });
      // The same due time again: nothing to claim.
      expect(await attempt()).toBeNull();
    });

    it('a runner down for days moves next_run_at past now, without catch-up', async () => {
      const w = await world('late');
      const s = await schedule(w);
      const now = new Date(FRIDAY_8.getTime() + 5 * DAY); // Wednesday 08:00 + 0
      const claimed = await withCompany(app, w.companyId, (tx) =>
        claimDueSchedule(tx, s.id, new Date(now.getTime() + 60_000)),
      );
      expect(claimed?.dueAt.toISOString()).toBe(FRIDAY_8.toISOString());
      expect(claimed?.schedule.nextRunAt.toISOString()).toBe('2026-12-10T01:00:00.000Z');
    });

    it('offboarding turns every schedule of the worker off', async () => {
      const w = await world('off');
      await schedule(w);
      await schedule(w);
      await withCompany(app, w.companyId, (tx) => onWorkerOffboarded(tx, w.workerId));
      const rows = await withCompany(app, w.companyId, (tx) => listSchedules(tx, w.workerId));
      expect(rows.map((row) => row.enabled)).toEqual([false, false]);
    });
  });

  it('the last run of a quiet schedule is found however many runs the others have', async () => {
    const w = await world('last-run');
    const busy = await schedule(w);
    const quiet = await schedule(w, { repeat: 'monthly', weekdays: null, monthDay: 0 });
    await withCompany(app, w.companyId, async (tx) => {
      await recordScheduleRun(tx, {
        schedule: quiet,
        dueAt: new Date('2026-10-31T10:00:00Z'),
        outcome: 'skipped',
        reason: 'late',
      });
      for (let day = 0; day < 210; day += 1) {
        await recordScheduleRun(tx, {
          schedule: busy,
          dueAt: new Date(Date.UTC(2026, 10, 1, 1) + day * 3_600_000),
          outcome: 'skipped',
          reason: 'worker_paused',
        });
      }
    });
    const last = await withCompany(app, w.companyId, (tx) =>
      lastScheduleRuns(tx, [busy.id, quiet.id]),
    );
    expect(last.map((run) => [run.scheduleId, run.reason])).toEqual(
      expect.arrayContaining([
        [busy.id, 'worker_paused'],
        [quiet.id, 'late'],
      ]),
    );
    expect(last).toHaveLength(2);
  });

  describe('retention function (design D11)', () => {
    it('deletes one batch per call, only rows past their age, for every company', async () => {
      const old = sql`now() - interval '91 days'`;
      const yearOld = sql`now() - interval '366 days'`;
      for (const w of [a, b]) {
        await withCompany(app, w.companyId, async (tx) => {
          const conversation = await openConversation(tx, w.companyId, w.workerId, w.headId);
          for (const createdAt of [old, old, old, sql`now() - interval '1 day'`]) {
            await tx.insert(taskMessages).values({
              companyId: w.companyId,
              conversationId: conversation.id,
              role: 'notice',
              content: 'Tin cũ',
              createdAt,
            });
          }
          for (const createdAt of [yearOld, sql`now() - interval '300 days'`]) {
            await tx.insert(auditEvents).values({
              companyId: w.companyId,
              actorMemberId: null,
              action: 'test.old',
              targetType: 'test',
              createdAt,
            });
          }
        });
      }
      const call = async () => {
        const { rows } = await app.pool.query('select * from app.retention_cleanup(2)');
        return rows[0] as { messages_deleted: string; audit_deleted: string; runs_deleted: string };
      };
      const first = await call();
      expect(Number(first.messages_deleted)).toBe(2);
      let rounds = 1;
      while (Number((await call()).messages_deleted) > 0) rounds += 1;
      expect(rounds).toBe(3); // 6 old messages, 2 per call
      for (const w of [a, b]) {
        await withCompany(app, w.companyId, async (tx) => {
          const left = await tx
            .select({ content: taskMessages.content, createdAt: taskMessages.createdAt })
            .from(taskMessages)
            .where(sql`${taskMessages.createdAt} < now() - interval '90 days'`);
          expect(left).toEqual([]);
          const audit = await tx
            .select({ createdAt: auditEvents.createdAt })
            .from(auditEvents)
            .where(eq(auditEvents.action, 'test.old'));
          expect(audit).toHaveLength(1);
        });
      }
      const again = await call();
      expect(again).toEqual({ messages_deleted: '0', audit_deleted: '0', runs_deleted: '0' });
    });
  });
});
