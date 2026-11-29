import type { Database } from './client.ts';

/**
 * Chat-channel lookups that run before the company is known (change add-channel-telegram,
 * design D2) and the daily clean-up across companies. Both go through SECURITY DEFINER
 * functions of migration 0009; everything else uses withCompany.
 */

export type BotChannelKind = 'telegram' | 'zalo';
export type WorkerChannelStatus = 'pending' | 'active' | 'error' | 'disconnected';

export interface WebhookChannel {
  readonly id: string;
  readonly companyId: string;
  readonly workerId: string;
  readonly kind: BotChannelKind;
  readonly status: WorkerChannelStatus;
  readonly webhookSecretHash: Buffer;
  readonly botExternalId: string;
  readonly botUsername: string;
}

/** The channel with exactly this id, or null. There is no way to list channels. */
export async function workerChannelForWebhook(
  database: Pick<Database, 'pool'>,
  id: string,
): Promise<WebhookChannel | null> {
  const { rows } = await database.pool.query<{
    id: string;
    company_id: string;
    worker_id: string;
    kind: BotChannelKind;
    status: WorkerChannelStatus;
    webhook_secret_hash: Buffer;
    bot_external_id: string;
    bot_username: string;
  }>('select * from app.worker_channel_for_webhook($1)', [id]);
  const row = rows[0];
  return row
    ? {
        id: row.id,
        companyId: row.company_id,
        workerId: row.worker_id,
        kind: row.kind,
        status: row.status,
        webhookSecretHash: row.webhook_secret_hash,
        botExternalId: row.bot_external_id,
        botUsername: row.bot_username,
      }
    : null;
}

export interface ChannelCleanupResult {
  readonly updatesDeleted: number;
  readonly codesDeleted: number;
  readonly attemptsDeleted: number;
  readonly sendsFailed: number;
}

/**
 * Deletes update ids older than 7 days, link codes and attempts older than a day, and ends
 * sends stuck in `pending` for `stuckAfterSeconds` as `failed` (design D1a: never re-sent).
 */
export async function channelCleanup(
  database: Pick<Database, 'pool'>,
  stuckAfterSeconds: number,
): Promise<ChannelCleanupResult> {
  const { rows } = await database.pool.query<{
    updates_deleted: string;
    codes_deleted: string;
    attempts_deleted: string;
    sends_failed: string;
  }>('select * from app.channel_cleanup($1)', [stuckAfterSeconds]);
  const row = rows[0];
  return {
    updatesDeleted: Number(row?.updates_deleted ?? 0),
    codesDeleted: Number(row?.codes_deleted ?? 0),
    attemptsDeleted: Number(row?.attempts_deleted ?? 0),
    sendsFailed: Number(row?.sends_failed ?? 0),
  };
}
