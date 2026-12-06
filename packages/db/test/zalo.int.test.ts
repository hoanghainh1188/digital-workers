import { createHash } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  activeBotChannel,
  channelCleanup,
  channelIdentities,
  chatUserIds,
  createDatabase,
  type Database,
  directConversationFor,
  memberByChatUser,
  withCompany,
  workerChannels,
  zaloConfirmFailures,
  zaloQuotaNotices,
} from '../src/index.ts';
import { addMember, addWorker, seedTenant, type TenantFixture } from './fixtures.ts';
import { startTestPostgres, type TestPostgres } from './pg.ts';

/** Migration 0018 (change add-channel-zalo-dm task 1.1, design D7, D9, D10). */

async function dbError(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    const { message, cause } = error as { message: string; cause?: { message?: string } };
    return `${message} ${cause?.message ?? ''}`;
  }
  throw new Error('expected the database to reject the statement');
}

type Seeded = TenantFixture & { workerId: string; channelId: string; memberId: string };

const hash = (value: string) => createHash('sha256').update(value).digest();

describe('Zalo tables (migration 0018)', () => {
  let pgTest: TestPostgres;
  let app: Database;
  let owner: Database;
  let a: Seeded;
  let b: Seeded;

  async function seed(label: string): Promise<Seeded> {
    const tenant = await seedTenant(app, `zalo-${label}`);
    const workerId = await addWorker(app, tenant);
    const memberId = await addMember(app, tenant, 'manager');
    const channelId = await withCompany(app, tenant.companyId, async (tx) => {
      const [channel] = await tx
        .insert(workerChannels)
        .values({
          companyId: tenant.companyId,
          workerId,
          kind: 'zalo',
          status: 'active',
          botExternalId: `zbot-${label}`,
          botUsername: `bot.${label}`,
          botName: `Bot ${label}`,
          tokenCiphertext: 'v1:sealed',
          webhookSecretHash: hash(`secret-${label}`),
          connectedByMemberId: tenant.ownerMemberId,
          connectedAt: new Date(),
        })
        .returning({ id: workerChannels.id });
      const id = channel?.id ?? '';
      await tx.insert(zaloQuotaNotices).values({
        companyId: tenant.companyId,
        workerChannelId: id,
        monthKey: '2026-12',
      });
      await tx.insert(zaloConfirmFailures).values({
        companyId: tenant.companyId,
        workerChannelId: id,
        memberId,
      });
      return id;
    });
    return { ...tenant, workerId, channelId, memberId };
  }

  const zaloIdentity = (
    tenant: Seeded,
    values: { memberId: string; externalUserId: string; botExternalId: string | null },
  ) =>
    withCompany(app, tenant.companyId, (tx) =>
      tx.insert(channelIdentities).values({
        companyId: tenant.companyId,
        memberId: values.memberId,
        kind: 'zalo',
        externalUserId: values.externalUserId,
        displayName: 'Tên Zalo',
        botExternalId: values.botExternalId,
      }),
    );

  beforeAll(async () => {
    pgTest = await startTestPostgres();
    app = createDatabase(pgTest.appUrl, { max: 6 });
    owner = createDatabase(pgTest.ownerUrl, { max: 2 });
    a = await seed('a');
    b = await seed('b');
  });

  afterAll(async () => {
    await app?.close();
    await owner?.close();
    await pgTest?.stop();
  });

  describe('tenancy', () => {
    it('company A reads only its own quota notices and confirm failures', async () => {
      const rows = await withCompany(app, a.companyId, async (tx) => ({
        notices: await tx.select().from(zaloQuotaNotices),
        failures: await tx.select().from(zaloConfirmFailures),
      }));
      expect(rows.notices.map((row) => row.companyId)).toEqual([a.companyId]);
      expect(rows.failures.map((row) => row.companyId)).toEqual([a.companyId]);
    });

    it("company A cannot insert a row pointing at company B's channel", async () => {
      const notice = await dbError(
        withCompany(app, a.companyId, (tx) =>
          tx.insert(zaloQuotaNotices).values({
            companyId: a.companyId,
            workerChannelId: b.channelId,
            monthKey: '2026-12',
          }),
        ),
      );
      expect(notice).toMatch(/foreign key|violates/);
      const failure = await dbError(
        withCompany(app, a.companyId, (tx) =>
          tx.insert(zaloConfirmFailures).values({
            companyId: b.companyId,
            workerChannelId: b.channelId,
            memberId: b.memberId,
          }),
        ),
      );
      expect(failure).toMatch(/row-level security|violates/);
    });

    it('a quota notice is claimed once per bot and month', async () => {
      const again = await withCompany(app, a.companyId, (tx) =>
        tx
          .insert(zaloQuotaNotices)
          .values({ companyId: a.companyId, workerChannelId: a.channelId, monthKey: '2026-12' })
          .onConflictDoNothing()
          .returning({ month: zaloQuotaNotices.monthKey }),
      );
      expect(again).toHaveLength(0);
    });

    it('dw_app can only add rows to both tables', async () => {
      for (const statement of [
        sql`update zalo_quota_notices set month_key = '2027-01'`,
        sql`delete from zalo_quota_notices`,
        sql`update zalo_confirm_failures set attempted_at = now()`,
        sql`delete from zalo_confirm_failures`,
      ]) {
        const error = await dbError(withCompany(app, a.companyId, (tx) => tx.execute(statement)));
        expect(error).toMatch(/permission denied/);
      }
    });
  });

  describe('Zalo links are per bot (D9)', () => {
    it('one member links Zalo with two bots, but twice with the same bot is refused', async () => {
      await zaloIdentity(a, {
        memberId: a.memberId,
        externalUserId: 'zu-1',
        botExternalId: 'zbot-a',
      });
      await zaloIdentity(a, {
        memberId: a.memberId,
        externalUserId: 'zu-2',
        botExternalId: 'zbot-other',
      });
      const twice = await dbError(
        zaloIdentity(a, { memberId: a.memberId, externalUserId: 'zu-3', botExternalId: 'zbot-a' }),
      );
      expect(twice).toMatch(/channel_identities_zalo_member_uq/);
    });

    it('a Zalo account of one bot links with one member only; another bot may reuse the id', async () => {
      const taken = await dbError(
        zaloIdentity(a, {
          memberId: a.ownerMemberId,
          externalUserId: 'zu-1',
          botExternalId: 'zbot-a',
        }),
      );
      expect(taken).toMatch(/channel_identities_zalo_external_uq/);
      await zaloIdentity(a, {
        memberId: a.ownerMemberId,
        externalUserId: 'zu-1',
        botExternalId: 'zbot-third',
      });
    });

    it('Telegram still allows one linked account per member', async () => {
      const insert = (externalUserId: string) =>
        withCompany(app, a.companyId, (tx) =>
          tx.insert(channelIdentities).values({
            companyId: a.companyId,
            memberId: a.memberId,
            kind: 'telegram',
            externalUserId,
            displayName: 'Tele',
          }),
        );
      await insert('tg-1');
      expect(await dbError(insert('tg-2'))).toMatch(/channel_identities_member_uq/);
    });

    it('a Zalo link needs its bot, and a Telegram link must not have one', async () => {
      const zalo = await dbError(
        zaloIdentity(a, { memberId: a.ownerMemberId, externalUserId: 'zu-9', botExternalId: null }),
      );
      expect(zalo).toMatch(/channel_identities_zalo_bot_check/);
      const telegram = await dbError(
        withCompany(app, a.companyId, (tx) =>
          tx.insert(channelIdentities).values({
            companyId: a.companyId,
            memberId: a.ownerMemberId,
            kind: 'telegram',
            externalUserId: 'tg-9',
            displayName: 'Tele',
            botExternalId: 'zbot-a',
          }),
        ),
      );
      expect(telegram).toMatch(/channel_identities_zalo_bot_check/);
    });
  });

  describe('lookups by kind (task 1.2)', () => {
    it('finds Zalo links only through the bot they were made with', async () => {
      const found = await withCompany(app, a.companyId, async (tx) => ({
        bot: await activeBotChannel(tx, a.workerId, 'zalo'),
        telegramBot: await activeBotChannel(tx, a.workerId, 'telegram'),
        ids: await chatUserIds(tx, 'zalo', [a.memberId], 'zbot-a'),
        otherBot: await chatUserIds(tx, 'zalo', [a.memberId], 'zbot-unknown'),
        member: await memberByChatUser(tx, 'zalo', 'zu-1', 'zbot-a'),
        telegramMember: await memberByChatUser(tx, 'telegram', 'zu-1'),
        conversation: await directConversationFor(tx, {
          companyId: a.companyId,
          workerId: a.workerId,
          memberId: a.memberId,
          workerChannelId: a.channelId,
          kind: 'zalo',
          botExternalId: 'zbot-a',
        }),
      }));
      expect(found.bot).toEqual({ id: a.channelId, botExternalId: 'zbot-a' });
      expect(found.telegramBot).toBeNull();
      expect(found.ids.get(a.memberId)).toBe('zu-1');
      expect(found.otherBot.size).toBe(0);
      expect(found.member).toBe(a.memberId);
      expect(found.telegramMember).toBeNull();
      expect(found.conversation).toEqual(expect.any(String));
    });

    it('company B cannot see company A links', async () => {
      const member = await withCompany(app, b.companyId, (tx) =>
        memberByChatUser(tx, 'zalo', 'zu-1', 'zbot-a'),
      );
      expect(member).toBeNull();
    });

    it('a Zalo lookup without the bot is a programming error', async () => {
      await expect(
        withCompany(app, a.companyId, (tx) => memberByChatUser(tx, 'zalo', 'zu-1')),
      ).rejects.toThrow(/needs the bot/);
    });
  });

  describe('daily clean-up', () => {
    it('removes wrong confirm codes older than a day, in every company', async () => {
      await owner.pool.query(
        `update zalo_confirm_failures set attempted_at = now() - interval '25 hours' where company_id = $1`,
        [a.companyId],
      );
      await channelCleanup(app, 600);
      const left = await owner.pool.query<{ company_id: string }>(
        'select company_id from zalo_confirm_failures where company_id = any($1)',
        [[a.companyId, b.companyId]],
      );
      expect(left.rows.map((row) => row.company_id)).toEqual([b.companyId]);
    });
  });
});
