import { createHash, randomUUID } from 'node:crypto';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  channelCleanup,
  channelGroupAlerts,
  channelIdentities,
  channelLinkAttempts,
  channelLinkCodes,
  channelUpdateFailures,
  channelUpdates,
  chatConversations,
  chatGroups,
  createDatabase,
  type Database,
  insertMessage,
  openConversation,
  taskMessages,
  withCompany,
  workerChannelForWebhook,
  workerChannels,
} from '../src/index.ts';
import { migrationsFolder, runMigrations } from '../src/migrate.ts';
import { startQueue } from '../src/queue.ts';
import { addWorker, seedTenant, type TenantFixture } from './fixtures.ts';
import { startTestPostgres, type TestPostgres } from './pg.ts';

/** Channel tables of migration 0009 (change add-channel-telegram, tasks 1.1–1.4). */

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
  channelId: string;
  groupId: string;
  botExternalId: string;
};

const secretHash = (secret: string) => createHash('sha256').update(secret).digest();

describe('channel tables (migration 0009, design D4)', () => {
  let pgTest: TestPostgres;
  let app: Database;
  let owner: Database;
  let a: Seeded;
  let b: Seeded;

  async function seed(label: string): Promise<Seeded> {
    const tenant = await seedTenant(app, label);
    const workerId = await addWorker(app, tenant);
    const botExternalId = String(1_000_000 + Math.floor(Math.random() * 1_000_000));
    return withCompany(app, tenant.companyId, async (tx) => {
      const [channel] = await tx
        .insert(workerChannels)
        .values({
          companyId: tenant.companyId,
          workerId,
          kind: 'telegram',
          status: 'active',
          botExternalId,
          botUsername: `bot_${label}`,
          botName: `Bot ${label}`,
          tokenCiphertext: 'v1:sealed',
          webhookSecretHash: secretHash(`secret-${label}`),
          connectedByMemberId: tenant.ownerMemberId,
          connectedAt: new Date(),
        })
        .returning({ id: workerChannels.id });
      const channelId = channel?.id ?? '';
      const [group] = await tx
        .insert(chatGroups)
        .values({
          companyId: tenant.companyId,
          workerChannelId: channelId,
          externalChatId: `-100${label.charCodeAt(0)}`,
          title: `Nhóm ${label}`,
        })
        .returning({ id: chatGroups.id });
      await tx.insert(channelIdentities).values({
        companyId: tenant.companyId,
        memberId: tenant.ownerMemberId,
        kind: 'telegram',
        externalUserId: `u-${label}`,
        displayName: `Chủ ${label}`,
      });
      await tx.insert(channelLinkCodes).values({
        companyId: tenant.companyId,
        workerChannelId: channelId,
        kind: 'telegram',
        externalUserId: `stranger-${label}`,
        displayName: 'Người lạ',
        codeHash: secretHash(`code-${label}`),
        expiresAt: new Date(Date.now() + 600_000),
      });
      await tx.insert(channelLinkAttempts).values({
        companyId: tenant.companyId,
        memberId: tenant.ownerMemberId,
        ok: false,
      });
      await tx.insert(channelUpdates).values({
        companyId: tenant.companyId,
        workerChannelId: channelId,
        updateId: 1,
      });
      await tx.insert(channelUpdateFailures).values({
        companyId: tenant.companyId,
        workerChannelId: channelId,
        updateId: 1,
      });
      await tx.insert(channelGroupAlerts).values({
        companyId: tenant.companyId,
        hour: new Date('2026-11-29T03:00:00Z'),
      });
      return { ...tenant, workerId, channelId, groupId: group?.id ?? '', botExternalId };
    });
  }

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

  describe('tenant isolation of the new tables (task 1.4)', () => {
    const tables = [
      ['worker_channels', workerChannels],
      ['channel_identities', channelIdentities],
      ['channel_link_codes', channelLinkCodes],
      ['channel_link_attempts', channelLinkAttempts],
      ['chat_groups', chatGroups],
      ['channel_group_alerts', channelGroupAlerts],
      ['channel_updates', channelUpdates],
      ['channel_update_failures', channelUpdateFailures],
    ] as const;

    it('company A reads only its own rows', async () => {
      for (const [, table] of tables) {
        const rows = await withCompany(app, a.companyId, (tx) => tx.select().from(table));
        expect(rows.length).toBeGreaterThan(0);
        expect(rows.every((row) => row.companyId === a.companyId)).toBe(true);
      }
    });

    it('without a company nothing is visible', async () => {
      for (const [name] of tables) {
        const { rows } = await app.pool.query(`select count(*)::int as n from ${name}`);
        expect(rows[0].n).toBe(0);
      }
    });

    it("company A cannot change company B's rows", async () => {
      const updated = await withCompany(app, a.companyId, (tx) =>
        tx
          .update(chatGroups)
          .set({ status: 'registered' })
          .where(sql`${chatGroups.id} = ${b.groupId}`)
          .returning({ id: chatGroups.id }),
      );
      expect(updated).toEqual([]);
    });

    it("company A cannot insert a row pointing at company B's channel", async () => {
      const message = await dbError(
        withCompany(app, a.companyId, (tx) =>
          tx.insert(chatGroups).values({
            companyId: a.companyId,
            workerChannelId: b.channelId,
            externalChatId: '-1009',
            title: 'Lạ',
          }),
        ),
      );
      expect(message).toMatch(/chat_groups_company_channel_fk/);
    });

    it('one bot cannot be active in two companies (spec "Một bot chỉ thuộc một worker")', async () => {
      const workerId = await addWorker(app, a);
      const message = await dbError(
        withCompany(app, a.companyId, (tx) =>
          tx.insert(workerChannels).values({
            companyId: a.companyId,
            workerId,
            kind: 'telegram',
            botExternalId: b.botExternalId,
            botUsername: 'copy',
            botName: 'Copy',
            tokenCiphertext: 'v1:sealed',
            webhookSecretHash: secretHash('x'),
            connectedByMemberId: a.ownerMemberId,
          }),
        ),
      );
      expect(message).toMatch(/worker_channels_bot_uq/);
    });

    it('a disconnected bot can be connected again elsewhere', async () => {
      const workerId = await addWorker(app, a);
      const botExternalId = '77777';
      await withCompany(app, a.companyId, (tx) =>
        tx.insert(workerChannels).values({
          companyId: a.companyId,
          workerId,
          kind: 'telegram',
          status: 'disconnected',
          botExternalId,
          botUsername: 'old',
          botName: 'Old',
          tokenCiphertext: null,
          webhookSecretHash: secretHash('old'),
          connectedByMemberId: a.ownerMemberId,
          disconnectedAt: new Date(),
        }),
      );
      const other = await addWorker(app, b);
      await withCompany(app, b.companyId, (tx) =>
        tx.insert(workerChannels).values({
          companyId: b.companyId,
          workerId: other,
          kind: 'telegram',
          botExternalId,
          botUsername: 'new',
          botName: 'New',
          tokenCiphertext: 'v1:sealed',
          webhookSecretHash: secretHash('new'),
          connectedByMemberId: b.ownerMemberId,
        }),
      );
    });

    it('a disconnected channel keeps no token', async () => {
      const message = await dbError(
        withCompany(app, a.companyId, (tx) =>
          tx
            .update(workerChannels)
            .set({ status: 'disconnected', disconnectedAt: new Date() })
            .where(sql`${workerChannels.id} = ${a.channelId}`),
        ),
      );
      expect(message).toMatch(/worker_channels_token_matches/);
    });

    it('dw_app cannot delete channels or groups', async () => {
      const message = await dbError(
        withCompany(app, a.companyId, (tx) =>
          tx.delete(chatGroups).where(sql`${chatGroups.id} = ${a.groupId}`),
        ),
      );
      expect(message).toMatch(/permission denied/);
    });
  });

  describe('conversations of several kinds (task 1.2)', () => {
    it('a member has a web and a Telegram conversation open with the same worker', async () => {
      await withCompany(app, a.companyId, async (tx) => {
        const web = await openConversation(tx, a.companyId, a.workerId, a.ownerMemberId);
        const [telegram] = await tx
          .insert(chatConversations)
          .values({
            companyId: a.companyId,
            workerId: a.workerId,
            memberId: a.ownerMemberId,
            kind: 'telegram',
            workerChannelId: a.channelId,
            externalChatId: 'u-a',
          })
          .returning();
        expect(telegram?.id).not.toBe(web.id);
        // openConversation keeps returning the web one.
        const again = await openConversation(tx, a.companyId, a.workerId, a.ownerMemberId);
        expect(again.id).toBe(web.id);
      });
    });

    it('two open Telegram conversations for the same member are refused', async () => {
      const message = await dbError(
        withCompany(app, a.companyId, (tx) =>
          tx.insert(chatConversations).values({
            companyId: a.companyId,
            workerId: a.workerId,
            memberId: a.ownerMemberId,
            kind: 'telegram',
            workerChannelId: a.channelId,
            externalChatId: 'u-a',
          }),
        ),
      );
      expect(message).toMatch(/chat_conversations_one_open_direct_uq/);
    });

    it('a group has one open conversation without a member', async () => {
      await withCompany(app, a.companyId, (tx) =>
        tx.insert(chatConversations).values({
          companyId: a.companyId,
          workerId: a.workerId,
          memberId: null,
          kind: 'telegram',
          workerChannelId: a.channelId,
          externalChatId: '-10097',
          chatGroupId: a.groupId,
        }),
      );
      const message = await dbError(
        withCompany(app, a.companyId, (tx) =>
          tx.insert(chatConversations).values({
            companyId: a.companyId,
            workerId: a.workerId,
            kind: 'telegram',
            workerChannelId: a.channelId,
            externalChatId: '-10097',
            chatGroupId: a.groupId,
          }),
        ),
      );
      expect(message).toMatch(/chat_conversations_one_open_group_uq/);
    });

    it('a web conversation without a member is refused', async () => {
      const message = await dbError(
        withCompany(app, a.companyId, (tx) =>
          tx.insert(chatConversations).values({
            companyId: a.companyId,
            workerId: a.workerId,
            memberId: null,
          }),
        ),
      );
      expect(message).toMatch(/chat_conversations_shape/);
    });

    it('delivery columns are the only ones dw_app may update', async () => {
      await withCompany(app, a.companyId, async (tx) => {
        const conversation = await openConversation(tx, a.companyId, a.workerId, a.ownerMemberId);
        const { message } = await insertMessage(tx, {
          companyId: a.companyId,
          conversationId: conversation.id,
          taskId: null,
          role: 'worker',
          content: 'Chào anh',
        });
        await tx
          .update(taskMessages)
          .set({ deliveryStatus: 'delivered', externalMessageId: '42', deliveryAttempts: 1 })
          .where(sql`${taskMessages.id} = ${message.id}`);
      });
      const denied = await dbError(
        withCompany(app, a.companyId, (tx) =>
          tx.update(taskMessages).set({ content: 'sửa' }).where(sql`true`),
        ),
      );
      expect(denied).toMatch(/permission denied/);
    });
  });

  describe('webhook lookup (task 1.3)', () => {
    it('returns the channel for its exact id', async () => {
      const found = await workerChannelForWebhook(app, a.channelId);
      expect(found).toMatchObject({
        id: a.channelId,
        companyId: a.companyId,
        workerId: a.workerId,
        status: 'active',
        botUsername: 'bot_a',
      });
      expect(found?.webhookSecretHash.equals(secretHash('secret-a'))).toBe(true);
    });

    it('returns null for an unknown id and cannot list', async () => {
      expect(await workerChannelForWebhook(app, randomUUID())).toBeNull();
      const { rows } = await app.pool.query('select count(*)::int as n from worker_channels');
      expect(rows[0].n).toBe(0);
    });
  });

  describe('jobs sent inside a company transaction (0.2 #161)', () => {
    it('are rolled back with it, and kept when it commits', async () => {
      const handle = await startQueue({
        connectionString: pgTest.appUrl,
        onError: (error) => {
          throw error;
        },
      });
      try {
        const job = { kind: 'group_alert', companyId: a.companyId } as const;
        await withCompany(app, a.companyId, async (tx) => {
          await handle.channels.send(job, { tx });
          throw new Error('rollback');
        }).catch(() => undefined);
        expect(await handle.boss.fetch('channel.work')).toEqual([]);
        await withCompany(app, a.companyId, (tx) => handle.channels.send(job, { tx }));
        const fetched = await handle.boss.fetch('channel.work');
        expect(fetched?.[0]?.data).toEqual(job);
        await withCompany(app, a.companyId, (tx) =>
          handle.queue.sendStart({ companyId: a.companyId, taskId: randomUUID() }, 0, { tx }),
        );
        // Counted in the table: its start time comes from this process's clock, not the DB's.
        const { rows: started } = await owner.pool.query(
          "select count(*)::int as n from pgboss.job where name = 'task.start'",
        );
        expect(started[0].n).toBe(1);
      } finally {
        await handle.stop(1_000);
      }
    });

    it('carry ids only: text in a job is refused', async () => {
      const handle = await startQueue({ connectionString: pgTest.appUrl, onError: () => {} });
      try {
        await expect(
          handle.channels.send({
            kind: 'group_alert',
            companyId: a.companyId,
            // @ts-expect-error — not part of the job
            text: 'Mã ghép ABCD-EFGH',
          }),
        ).rejects.toThrow();
      } finally {
        await handle.stop(1_000);
      }
    });
  });

  describe('daily clean-up', () => {
    it('removes old bookkeeping rows and fails stuck sends', async () => {
      await owner.pool.query(
        `update channel_updates set received_at = now() - interval '8 days' where company_id = $1`,
        [a.companyId],
      );
      const stuck = await withCompany(app, a.companyId, async (tx) => {
        const conversation = await openConversation(tx, a.companyId, a.workerId, a.ownerMemberId);
        const { message } = await insertMessage(tx, {
          companyId: a.companyId,
          conversationId: conversation.id,
          taskId: null,
          role: 'worker',
          content: 'Đang gửi',
        });
        await tx
          .update(taskMessages)
          .set({ deliveryStatus: 'pending' })
          .where(sql`${taskMessages.id} = ${message.id}`);
        return message.id;
      });
      const result = await channelCleanup(app, 0);
      expect(result.updatesDeleted).toBe(1);
      expect(result.sendsFailed).toBeGreaterThanOrEqual(1);
      const [row] = await withCompany(app, a.companyId, (tx) =>
        tx
          .select({ status: taskMessages.deliveryStatus, error: taskMessages.deliveryError })
          .from(taskMessages)
          .where(sql`${taskMessages.id} = ${stuck}`),
      );
      expect(row).toEqual({ status: 'failed', error: 'stuck' });
      const left = await withCompany(app, b.companyId, (tx) => tx.select().from(channelUpdates));
      expect(left).toHaveLength(1);
    });
  });
});

describe('migration 0009 on a database with web chat data (task 1.1)', () => {
  let pgTest: TestPostgres;
  let folder: string;
  let journalPath: string;
  let full: unknown;

  beforeAll(async () => {
    pgTest = await startTestPostgres({ migrate: false });
    folder = await mkdtemp(join(tmpdir(), 'dw-migrations-'));
    await cp(migrationsFolder, folder, { recursive: true });
    journalPath = join(folder, 'meta', '_journal.json');
    const journal = JSON.parse(await readFile(journalPath, 'utf8'));
    full = structuredClone(journal);
    journal.entries = journal.entries.filter((entry: { idx: number }) => entry.idx < 9);
    await writeFile(journalPath, JSON.stringify(journal));
    await runMigrations(pgTest.ownerUrl, folder);
    await writeFile(journalPath, JSON.stringify(full));
  });

  afterAll(async () => {
    await rm(folder, { recursive: true, force: true });
    await pgTest?.stop();
  });

  it('keeps open web conversations and their messages', async () => {
    const app = createDatabase(pgTest.appUrl, { max: 1 });
    try {
      const tenant = await seedTenant(app, 'legacy');
      const workerId = await addWorker(app, tenant);
      // The shape of change 5, written with SQL: the Drizzle schema already has 0009's columns.
      const conversationId = randomUUID();
      const client = await app.pool.connect();
      try {
        await client.query('begin');
        await client.query("select set_config('app.company_id', $1, true)", [tenant.companyId]);
        await client.query(
          'insert into chat_conversations (id, company_id, worker_id, member_id) values ($1, $2, $3, $4)',
          [conversationId, tenant.companyId, workerId, tenant.ownerMemberId],
        );
        await client.query(
          "insert into task_messages (company_id, conversation_id, role, content) values ($1, $2, 'user', 'Báo giá')",
          [tenant.companyId, conversationId],
        );
        await client.query('commit');
      } finally {
        client.release();
      }

      await runMigrations(pgTest.ownerUrl, folder);

      await withCompany(app, tenant.companyId, async (tx) => {
        const open = await openConversation(tx, tenant.companyId, workerId, tenant.ownerMemberId);
        expect(open.id).toBe(conversationId);
        expect(open.kind).toBe('web');
        const rows = await tx.select().from(taskMessages);
        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({ deliveryStatus: null, deliveryAttempts: 0 });
      });
    } finally {
      await app.close();
    }
  });
});
