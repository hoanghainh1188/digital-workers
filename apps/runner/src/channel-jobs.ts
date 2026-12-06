import { type TelegramChannel, tokenAad, vnMonthKey, type ZaloChannel } from '@dw/channels';
import { CHANNEL_TEXTS, formatLinkCode, linkCodeFor, maskEmail } from '@dw/core';
import type { SecretBox } from '@dw/crypto';
import {
  approvalContentCleanup,
  type CompanyTx,
  channelCleanup,
  channelGroupAlerts,
  channelIdentities,
  channelLinkCodes,
  chatConversations,
  chatGroups,
  type Database,
  memberProfiles,
  taskMessages,
  withCompany,
  workerChannels,
  workers,
  zaloQuotaNotices,
} from '@dw/db';
import { and, eq, gt, inArray, isNull, lt, sql } from '@dw/db/drizzle';
import type { ChannelJob, DeliverJob } from '@dw/db/queue';
import {
  botTokenRevokedTemplate,
  chatGroupsPendingTemplate,
  type Mailer,
  zaloQuotaExhaustedTemplate,
} from '@dw/mail';
import { Api, GrammyError } from 'grammy';

/**
 * Chat-app jobs of change add-channel-telegram (design D2, D5, D6, D11). Jobs carry ids only;
 * texts — and link codes, rebuilt from the code row's id — are made here. A failed send
 * already ended as `failed` / logged by the adapter; only leaving a group throws, so that
 * pg-boss retries it.
 */

/** A `pending` send older than this is never re-sent (D1a). */
export const STUCK_SEND_SECONDS = 600;
const PENDING_GROUP_MS = 7 * 86_400_000;

export interface ChannelJobLogger {
  readonly warn: (fields: Record<string, unknown>, message: string) => void;
  readonly error: (fields: Record<string, unknown>, message: string) => void;
}

export interface ChannelJobDeps {
  readonly database: Pick<Database, 'db' | 'pool'>;
  readonly telegram: TelegramChannel;
  /** Change add-channel-zalo-dm: notices and stored sends of Zalo bots. */
  readonly zalo?: ZaloChannel;
  readonly secrets: SecretBox;
  readonly mailer: Pick<Mailer, 'send'>;
  readonly webOrigin: string;
  /** `deriveLinkKey(ENCRYPTION_KEY)`. */
  readonly linkKey: Buffer;
  readonly apiRoot: string;
  readonly logger: ChannelJobLogger;
  readonly now?: () => Date;
}

export interface ChannelJobHandlers {
  readonly handle: (job: ChannelJob) => Promise<void>;
  readonly deliver: (job: DeliverJob) => Promise<void>;
  /** Owner / Admin e-mail once per channel whose token stopped working. */
  readonly tokenRevoked: (companyId: string, workerChannelId: string) => Promise<void>;
  /** Zalo 429: Owner / Admin e-mail once per bot and month (change add-channel-zalo-dm D10). */
  readonly zaloQuotaExhausted: (companyId: string, workerChannelId: string) => Promise<void>;
}

async function channelInfo(tx: CompanyTx, channelId: string) {
  const [row] = await tx
    .select({
      kind: workerChannels.kind,
      workerId: workerChannels.workerId,
      workerName: workers.name,
      botUsername: workerChannels.botUsername,
      tokenCiphertext: workerChannels.tokenCiphertext,
    })
    .from(workerChannels)
    .innerJoin(workers, eq(workers.id, workerChannels.workerId))
    .where(eq(workerChannels.id, channelId));
  return row ?? null;
}

async function ownersAndAdmins(tx: CompanyTx) {
  return tx
    .select({ name: memberProfiles.name, email: memberProfiles.email })
    .from(memberProfiles)
    .where(
      and(inArray(memberProfiles.role, ['owner', 'admin']), eq(memberProfiles.status, 'active')),
    );
}

export function createChannelJobHandlers(deps: ChannelJobDeps): ChannelJobHandlers {
  const now = deps.now ?? (() => new Date());
  const linkUrl = `${deps.webOrigin}/account/channels`;
  const mailFailed = (companyId: string) => (error: unknown) =>
    deps.logger.error(
      { companyId, error: error instanceof Error ? error.name : 'unknown' },
      'channel email failed',
    );

  /** A fixed reply through the channel's own bot (Telegram or Zalo). */
  async function sendNotice(
    kind: string,
    notice: {
      companyId: string;
      workerChannelId: string;
      chatId: string;
      text: string;
      replyToMessageId?: string;
    },
  ): Promise<void> {
    if (kind === 'zalo') {
      if (!deps.zalo) {
        deps.logger.warn({ companyId: notice.companyId }, 'zalo channel not configured');
        return;
      }
      await deps.zalo.sendNotice(notice);
      return;
    }
    await deps.telegram.sendNotice(notice);
  }

  async function mailOwners(
    companyId: string,
    render: (recipient: { name: string }) => { subject: string; text: string; html: string },
    recipients: ReadonlyArray<{ name: string; email: string }>,
  ): Promise<void> {
    for (const recipient of recipients) {
      await deps.mailer
        .send({ to: recipient.email, ...render(recipient) })
        .catch(mailFailed(companyId));
    }
  }

  async function linkInstructions(job: Extract<ChannelJob, { kind: 'link_instructions' }>) {
    const found = await withCompany(deps.database, job.companyId, async (tx) => {
      const channel = await channelInfo(tx, job.workerChannelId);
      if (!channel) return null;
      // Only a code still valid is shown; otherwise the "too many codes" variant.
      const [code] = job.codeId
        ? await tx
            .select({ id: channelLinkCodes.id })
            .from(channelLinkCodes)
            .where(
              and(
                eq(channelLinkCodes.id, job.codeId),
                isNull(channelLinkCodes.usedAt),
                gt(channelLinkCodes.expiresAt, now()),
              ),
            )
        : [];
      return { channel, codeId: code?.id ?? null };
    });
    if (!found) return;
    await sendNotice(found.channel.kind, {
      companyId: job.companyId,
      workerChannelId: job.workerChannelId,
      chatId: job.chatId,
      text: CHANNEL_TEXTS.linkInstructions({
        workerName: found.channel.workerName,
        code: found.codeId ? formatLinkCode(linkCodeFor(deps.linkKey, found.codeId)) : null,
        linkUrl,
      }),
    });
  }

  async function linkInGroup(job: Extract<ChannelJob, { kind: 'link_in_group' }>) {
    const channel = await withCompany(deps.database, job.companyId, (tx) =>
      channelInfo(tx, job.workerChannelId),
    );
    if (!channel) return;
    await deps.telegram.sendNotice({
      companyId: job.companyId,
      workerChannelId: job.workerChannelId,
      chatId: job.chatId,
      replyToMessageId: job.replyTo,
      text: CHANNEL_TEXTS.linkInGroup(channel.botUsername),
    });
  }

  async function linkConfirmed(job: Extract<ChannelJob, { kind: 'link_confirmed' }>) {
    const found = await withCompany(deps.database, job.companyId, async (tx) => {
      const channel = await channelInfo(tx, job.workerChannelId);
      const [row] = await tx
        .select({
          kind: channelIdentities.kind,
          externalUserId: channelIdentities.externalUserId,
          name: memberProfiles.name,
          email: memberProfiles.email,
        })
        .from(channelIdentities)
        .innerJoin(memberProfiles, eq(memberProfiles.id, channelIdentities.memberId))
        .where(eq(channelIdentities.id, job.identityId));
      return row && channel ? row : null;
    });
    // Unlinked again meanwhile: nothing to confirm.
    if (!found) return;
    await sendNotice(found.kind, {
      companyId: job.companyId,
      workerChannelId: job.workerChannelId,
      chatId: found.externalUserId,
      text: CHANNEL_TEXTS.linkConfirmed({
        memberName: found.name,
        maskedEmail: maskEmail(found.email),
        app: found.kind === 'zalo' ? 'Zalo' : 'Telegram',
      }),
    });
  }

  async function groupNotRegistered(job: Extract<ChannelJob, { kind: 'group_not_registered' }>) {
    const found = await withCompany(deps.database, job.companyId, async (tx) => {
      const [group] = await tx.select().from(chatGroups).where(eq(chatGroups.id, job.groupId));
      if (group?.status !== 'pending') return null;
      const channel = await channelInfo(tx, group.workerChannelId);
      return channel ? { group, channel } : null;
    });
    if (!found) return;
    await deps.telegram.sendNotice({
      companyId: job.companyId,
      workerChannelId: found.group.workerChannelId,
      chatId: found.group.externalChatId,
      text: CHANNEL_TEXTS.groupNotRegistered(found.channel.workerName),
    });
  }

  /**
   * At most one e-mail per company per hour, listing every group not yet announced (#157).
   * The hour is taken and the groups marked only after the e-mail went out; if every send
   * fails the job throws and pg-boss retries (security review).
   */
  async function groupAlert(job: Extract<ChannelJob, { kind: 'group_alert' }>) {
    const hour = new Date(Math.floor(now().getTime() / 3_600_000) * 3_600_000);
    const found = await withCompany(deps.database, job.companyId, async (tx) => {
      const [taken] = await tx
        .select({ hour: channelGroupAlerts.hour })
        .from(channelGroupAlerts)
        .where(eq(channelGroupAlerts.hour, hour));
      if (taken) return null;
      const groups = await tx
        .select({
          id: chatGroups.id,
          title: chatGroups.title,
          workerName: workers.name,
          workerId: workers.id,
        })
        .from(chatGroups)
        .innerJoin(workerChannels, eq(workerChannels.id, chatGroups.workerChannelId))
        .innerJoin(workers, eq(workers.id, workerChannels.workerId))
        .where(and(eq(chatGroups.status, 'pending'), isNull(chatGroups.adminsNotifiedAt)));
      return groups.length === 0 ? null : { groups, recipients: await ownersAndAdmins(tx) };
    });
    if (!found) return;
    const workerIds = new Set(found.groups.map((group) => group.workerId));
    const url =
      workerIds.size === 1
        ? `${deps.webOrigin}/workers/${found.groups[0]?.workerId ?? ''}`
        : `${deps.webOrigin}/workers`;
    let delivered = 0;
    for (const recipient of found.recipients) {
      await deps.mailer
        .send({
          to: recipient.email,
          ...chatGroupsPendingTemplate({ name: recipient.name, groups: found.groups, url }),
        })
        .then(() => {
          delivered += 1;
        })
        .catch(mailFailed(job.companyId));
    }
    if (found.recipients.length > 0 && delivered === 0) throw new Error('group alert not sent');
    await withCompany(deps.database, job.companyId, async (tx) => {
      await tx
        .insert(channelGroupAlerts)
        .values({ companyId: job.companyId, hour })
        .onConflictDoNothing();
      await tx
        .update(chatGroups)
        .set({ adminsNotifiedAt: sql`now()` })
        .where(
          inArray(
            chatGroups.id,
            found.groups.map((group) => group.id),
          ),
        );
    });
  }

  /** Leaves on Telegram; "not a member any more" counts as done. Other errors retry. */
  async function leave(companyId: string, groupId: string) {
    const found = await withCompany(deps.database, companyId, async (tx) => {
      const [group] = await tx.select().from(chatGroups).where(eq(chatGroups.id, groupId));
      // Re-added and registered (or pending again) since the job was queued: stay (review).
      if (!group || group.status === 'pending' || group.status === 'registered') return null;
      const channel = await channelInfo(tx, group.workerChannelId);
      return channel?.tokenCiphertext
        ? {
            chatId: group.externalChatId,
            channelId: group.workerChannelId,
            sealed: channel.tokenCiphertext,
          }
        : null;
    });
    // A disconnected bot has no token left: its webhook is gone, nothing is handled there.
    if (!found) return;
    const token = deps.secrets.open(found.sealed, tokenAad(found.channelId));
    try {
      await new Api(token, { apiRoot: deps.apiRoot, timeoutSeconds: 15 }).leaveChat(found.chatId);
    } catch (error) {
      if (error instanceof GrammyError && [400, 403].includes(error.error_code)) return;
      if (error instanceof GrammyError && [401, 404].includes(error.error_code)) return;
      throw new Error(
        `leaveChat failed: ${error instanceof GrammyError ? error.error_code : 'network'}`,
      );
    }
  }

  async function groupExpire(job: Extract<ChannelJob, { kind: 'group_expire' }>) {
    const expired = await withCompany(deps.database, job.companyId, (tx) =>
      tx
        .update(chatGroups)
        .set({ status: 'left', leftReason: 'pending_expired', updatedAt: sql`now()` })
        .where(
          and(
            eq(chatGroups.id, job.groupId),
            eq(chatGroups.status, 'pending'),
            lt(chatGroups.updatedAt, new Date(now().getTime() - PENDING_GROUP_MS + 60_000)),
          ),
        )
        .returning({ id: chatGroups.id }),
    );
    if (expired.length > 0) await leave(job.companyId, job.groupId);
  }

  const handlers: ChannelJobHandlers = {
    handle: async (job) => {
      switch (job.kind) {
        case 'link_instructions':
          return linkInstructions(job);
        case 'link_in_group':
          return linkInGroup(job);
        case 'link_confirmed':
          return linkConfirmed(job);
        case 'group_not_registered':
          return groupNotRegistered(job);
        case 'group_alert':
          return groupAlert(job);
        case 'group_expire':
          return groupExpire(job);
        case 'leave_group':
          return leave(job.companyId, job.groupId);
        case 'cleanup': {
          const result = await channelCleanup(deps.database, STUCK_SEND_SECONDS);
          if (result.sendsFailed > 0) {
            deps.logger.warn({ sendsFailed: result.sendsFailed }, 'stuck sends marked failed');
          }
          // Content of finished approvals after 90 days (change add-approval-inbox D13).
          const purged = await approvalContentCleanup(deps.database);
          if (purged > 0) deps.logger.warn({ purged }, 'approval content emptied after 90 days');
          return;
        }
        case 'token_revoked':
          return handlers.tokenRevoked(job.companyId, job.workerChannelId);
        case 'zalo_quota_exhausted':
          return handlers.zaloQuotaExhausted(job.companyId, job.workerChannelId);
      }
    },
    deliver: async (job) => {
      const [first] = await withCompany(deps.database, job.companyId, (tx) =>
        tx
          .select({ kind: chatConversations.kind })
          .from(taskMessages)
          .innerJoin(chatConversations, eq(chatConversations.id, taskMessages.conversationId))
          .where(inArray(taskMessages.id, [...job.messageIds]))
          .limit(1),
      );
      if (first?.kind === 'zalo') {
        if (deps.zalo) await deps.zalo.deliverStored(job.companyId, job.messageIds);
        else deps.logger.warn({ companyId: job.companyId }, 'zalo channel not configured');
        return;
      }
      await deps.telegram.deliverStored(job.companyId, job.messageIds);
    },
    tokenRevoked: async (companyId, workerChannelId) => {
      const found = await withCompany(deps.database, companyId, async (tx) => ({
        channel: await channelInfo(tx, workerChannelId),
        recipients: await ownersAndAdmins(tx),
      }));
      const channel = found.channel;
      if (!channel) return;
      await mailOwners(
        companyId,
        (recipient) =>
          botTokenRevokedTemplate({
            name: recipient.name,
            workerName: channel.workerName,
            url: `${deps.webOrigin}/workers/${channel.workerId}`,
            channel: channel.kind === 'zalo' ? 'zalo' : 'telegram',
          }),
        found.recipients,
      );
    },
    zaloQuotaExhausted: async (companyId, workerChannelId) => {
      // The notice row is claimed once a month; only the call that claims it sends e-mail.
      const found = await withCompany(deps.database, companyId, async (tx) => {
        const claimed = await tx
          .insert(zaloQuotaNotices)
          .values({ companyId, workerChannelId, monthKey: vnMonthKey(now()) })
          .onConflictDoNothing()
          .returning({ monthKey: zaloQuotaNotices.monthKey });
        if (claimed.length === 0) return null;
        const channel = await channelInfo(tx, workerChannelId);
        return channel ? { channel, recipients: await ownersAndAdmins(tx) } : null;
      });
      if (!found) return;
      const { channel } = found;
      await mailOwners(
        companyId,
        (recipient) =>
          zaloQuotaExhaustedTemplate({
            name: recipient.name,
            workerName: channel.workerName,
            url: `${deps.webOrigin}/workers/${channel.workerId}`,
          }),
        found.recipients,
      );
    },
  };
  return handlers;
}
