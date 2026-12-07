import { createHash } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createDatabase,
  type Database,
  morningReportSends,
  morningReportSettings,
  tasks,
  withCompany,
  workerBudgetWarnings,
  workerChannels,
  workTimeEstimates,
} from '../src/index.ts';
import { addMember, addSkill, addWorker, seedTenant, type TenantFixture } from './fixtures.ts';
import { startTestPostgres, type TestPostgres } from './pg.ts';

/** Migration 0019 (change add-payroll-and-morning-report task 1.1, design D3 – D5, D10, D11). */

async function dbError(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    const { message, cause } = error as { message: string; cause?: { message?: string } };
    return `${message} ${cause?.message ?? ''}`;
  }
  throw new Error('expected the database to reject the statement');
}

type Seeded = TenantFixture & {
  workerId: string;
  skillId: string;
  managerId: string;
  channelId: string;
};

const hash = (value: string) => createHash('sha256').update(value).digest();

describe('payroll and morning report tables (migration 0019)', () => {
  let pgTest: TestPostgres;
  let app: Database;
  let a: Seeded;
  let b: Seeded;

  async function seed(label: string): Promise<Seeded> {
    const tenant = await seedTenant(app, `payroll-${label}`);
    const workerId = await addWorker(app, tenant);
    const skillId = await addSkill(app, tenant, `bao-gia-${label}`);
    const managerId = await addMember(app, tenant, 'manager');
    const channelId = await withCompany(app, tenant.companyId, async (tx) => {
      const [channel] = await tx
        .insert(workerChannels)
        .values({
          companyId: tenant.companyId,
          workerId,
          kind: 'telegram',
          status: 'active',
          botExternalId: `tbot-${label}`,
          botUsername: `bot_${label}`,
          botName: `Bot ${label}`,
          tokenCiphertext: 'v1:sealed',
          webhookSecretHash: hash(`secret-${label}`),
          connectedByMemberId: tenant.ownerMemberId,
          connectedAt: new Date(),
        })
        .returning({ id: workerChannels.id });
      const id = channel?.id ?? '';
      await tx
        .insert(workTimeEstimates)
        .values({ companyId: tenant.companyId, workerId, skillId, minutes: 15 });
      await tx
        .insert(workerBudgetWarnings)
        .values({ companyId: tenant.companyId, workerId, month: '2026-12' });
      await tx.insert(morningReportSettings).values({
        companyId: tenant.companyId,
        memberId: managerId,
        enabled: true,
        sendMinute: 480,
        days: 'weekdays',
        telegramWorkerChannelId: id,
      });
      await tx.insert(morningReportSends).values({
        companyId: tenant.companyId,
        memberId: managerId,
        kind: 'daily',
        reportDate: '2026-12-07',
      });
      return id;
    });
    return { ...tenant, workerId, skillId, managerId, channelId };
  }

  beforeAll(async () => {
    pgTest = await startTestPostgres();
    app = createDatabase(pgTest.appUrl, { max: 6 });
    a = await seed('a');
    b = await seed('b');
  });

  afterAll(async () => {
    await app?.close();
    await pgTest?.stop();
  });

  describe('tenancy', () => {
    it('company A reads only its own rows of every new table', async () => {
      const rows = await withCompany(app, a.companyId, async (tx) => ({
        estimates: await tx.select().from(workTimeEstimates),
        warnings: await tx.select().from(workerBudgetWarnings),
        settings: await tx.select().from(morningReportSettings),
        sends: await tx.select().from(morningReportSends),
      }));
      for (const list of Object.values(rows)) {
        expect(list.map((row) => row.companyId)).toEqual([a.companyId]);
      }
    });

    it("company A cannot point a row at company B's worker, skill, member or bot", async () => {
      const attempts = [
        (companyId: string) =>
          withCompany(app, a.companyId, (tx) =>
            tx
              .insert(workTimeEstimates)
              .values({ companyId, workerId: a.workerId, skillId: b.skillId, minutes: 10 }),
          ),
        (companyId: string) =>
          withCompany(app, a.companyId, (tx) =>
            tx
              .insert(workerBudgetWarnings)
              .values({ companyId, workerId: b.workerId, month: '2026-11' }),
          ),
        (companyId: string) =>
          withCompany(app, a.companyId, (tx) =>
            tx.insert(morningReportSettings).values({
              companyId,
              memberId: a.ownerMemberId,
              enabled: true,
              sendMinute: 480,
              days: 'daily',
              telegramWorkerChannelId: b.channelId,
            }),
          ),
        (companyId: string) =>
          withCompany(app, a.companyId, (tx) =>
            tx
              .insert(morningReportSends)
              .values({ companyId, memberId: b.managerId, kind: 'test', reportDate: '2026-12-07' }),
          ),
      ];
      for (const attempt of attempts) {
        expect(await dbError(attempt(a.companyId))).toMatch(/foreign key|violates/);
        expect(await dbError(attempt(b.companyId))).toMatch(/row-level security|violates/);
      }
    });

    it("a Task cannot record company B's skill", async () => {
      const error = await dbError(
        withCompany(app, a.companyId, (tx) =>
          tx.insert(tasks).values({
            companyId: a.companyId,
            workerId: a.workerId,
            source: 'schedule',
            skillId: b.skillId,
          }),
        ),
      );
      expect(error).toMatch(/foreign key|violates/);
    });
  });

  describe('checks', () => {
    it.each([0, 481])('refuses an estimate of %i minutes', async (minutes) => {
      const error = await dbError(
        withCompany(app, a.companyId, (tx) =>
          tx
            .insert(workTimeEstimates)
            .values({ companyId: a.companyId, workerId: a.workerId, minutes }),
        ),
      );
      expect(error).toMatch(/work_time_estimates_minutes_range/);
    });

    it('keeps one estimate per skill and one default per worker', async () => {
      const add = (skillId: string | null) =>
        withCompany(app, a.companyId, (tx) =>
          tx
            .insert(workTimeEstimates)
            .values({ companyId: a.companyId, workerId: a.workerId, skillId, minutes: 5 }),
        );
      await add(null);
      expect(await dbError(add(null))).toMatch(/work_time_estimates_default_uq/);
      expect(await dbError(add(a.skillId))).toMatch(/work_time_estimates_skill_uq/);
    });

    it.each([
      ['08:15', 495],
      ['05:30', 330],
      ['10:30', 630],
    ])('refuses a send time of %s', async (_label, sendMinute) => {
      const error = await dbError(
        withCompany(app, a.companyId, (tx) =>
          tx.insert(morningReportSettings).values({
            companyId: a.companyId,
            memberId: a.ownerMemberId,
            enabled: true,
            sendMinute,
            days: 'weekdays',
          }),
        ),
      );
      expect(error).toMatch(/morning_report_settings_send_minute/);
    });

    it('refuses an unknown schedule and a malformed month', async () => {
      const days = await dbError(
        withCompany(app, a.companyId, (tx) =>
          tx.insert(morningReportSettings).values({
            companyId: a.companyId,
            memberId: a.ownerMemberId,
            enabled: true,
            sendMinute: 480,
            days: 'weekends' as 'daily',
          }),
        ),
      );
      expect(days).toMatch(/morning_report_settings_days/);
      const month = await dbError(
        withCompany(app, a.companyId, (tx) =>
          tx
            .insert(workerBudgetWarnings)
            .values({ companyId: a.companyId, workerId: a.workerId, month: '2026-12-01' }),
        ),
      );
      expect(month).toMatch(/worker_budget_warnings_month_format/);
    });

    it('a daily report goes once per member and day; test sends do not count', async () => {
      const send = (kind: 'daily' | 'test') =>
        withCompany(app, a.companyId, (tx) =>
          tx.insert(morningReportSends).values({
            companyId: a.companyId,
            memberId: a.managerId,
            kind,
            reportDate: '2026-12-07',
          }),
        );
      expect(await dbError(send('daily'))).toMatch(/morning_report_sends_daily_uq/);
      await send('test');
      await send('test');
      const claimed = await withCompany(app, a.companyId, (tx) =>
        tx
          .insert(morningReportSends)
          .values({
            companyId: a.companyId,
            memberId: a.managerId,
            kind: 'daily',
            reportDate: '2026-12-07',
          })
          .onConflictDoNothing()
          .returning({ id: morningReportSends.id }),
      );
      expect(claimed).toEqual([]);
    });
  });

  describe('grants', () => {
    it('dw_app cannot change or delete a budget warning, nor delete a send', async () => {
      const update = await dbError(
        withCompany(app, a.companyId, (tx) =>
          tx.update(workerBudgetWarnings).set({ month: '2026-01' }),
        ),
      );
      expect(update).toMatch(/permission denied/);
      const remove = await dbError(
        withCompany(app, a.companyId, (tx) => tx.delete(morningReportSends)),
      );
      expect(remove).toMatch(/permission denied/);
    });
  });

  describe('cleanup (D11)', () => {
    it('deletes sends older than 400 days of the current company only', async () => {
      const aged = async (tenant: Seeded, days: number) => {
        const [row] = await withCompany(app, tenant.companyId, (tx) =>
          tx
            .insert(morningReportSends)
            .values({
              companyId: tenant.companyId,
              memberId: tenant.managerId,
              kind: 'test',
              reportDate: '2025-01-01',
              createdAt: sql`now() - make_interval(days => ${days})`,
            })
            .returning({ id: morningReportSends.id }),
        );
        return row?.id ?? '';
      };
      const old = await aged(a, 401);
      const recent = await aged(a, 399);
      const otherOld = await aged(b, 401);
      const deleted = await withCompany(app, a.companyId, async (tx) => {
        const result = await tx.execute(sql`select app.morning_report_cleanup() as deleted`);
        return Number((result.rows[0] as { deleted: string }).deleted);
      });
      expect(deleted).toBe(1);
      const left = async (tenant: Seeded) =>
        (
          await withCompany(app, tenant.companyId, (tx) =>
            tx.select({ id: morningReportSends.id }).from(morningReportSends),
          )
        ).map((row) => row.id);
      expect(await left(a)).not.toContain(old);
      expect(await left(a)).toContain(recent);
      expect(await left(b)).toContain(otherOld);
    });
  });
});
