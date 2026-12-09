import { grantTrial, type Notifier, readBalance } from '@dw/billing';
import {
  createBudgetAlerter,
  createTelegramChannel,
  createZaloChannel,
  deriveZaloConfirmKey,
} from '@dw/channels';
import {
  type CoalesceWindow,
  DEFAULT_COALESCE_WINDOW,
  deriveLinkKey,
  describeError,
} from '@dw/core';
import { createSecretBox } from '@dw/crypto';
import { type Database, memberForUser, messageById, recordAudit, withCompany } from '@dw/db';
import type {
  ApprovalQueue,
  ChannelQueue,
  SkillBuilderQueue,
  SkillScriptQueue,
  TaskQueue,
} from '@dw/db/queue';
import {
  createProviderKeyStore,
  type KeyCheck,
  type ProviderKeyStore,
  verifyProviderKey,
} from '@dw/llm';
import type { Mailer } from '@dw/mail';
import type { FastifyBaseLogger } from 'fastify';
import type { PlatformDeps } from './app.ts';
import {
  type AuthDeps,
  createAuth,
  createFailedLoginLimiter,
  type FailedLoginLimiter,
  isPlatformAdminEmail,
  readSessionUser,
} from './auth/index.ts';
import { zaloBotProvider } from './channels/bot-providers.ts';
import { createReplyThrottle } from './channels/webhook.ts';
import { zaloApprovalCommand } from './channels/zalo-approval-command.ts';
import { withApprovalCard } from './chat/approval-cards.ts';
import { createChatHub } from './chat/hub.ts';
import { type ApiConfig, googleCredentials } from './config.ts';
import type { ConnectorDeps } from './connectors/connections.ts';
import { emailNotifier } from './credit/notifier.ts';
import { createLastSeenTracker } from './org/members.ts';
import { createPlatformGuard } from './platform/guard.ts';
import type { RequestLimit } from './plugins/request-guards.ts';
import { DEFAULT_SKILL_BUILDER_LIMITS, type SkillBuilderLimits } from './skill-builder/service.ts';
import { type AuditWriter, companyCreator, createGuards } from './tenancy/index.ts';

export type PlatformOptions = {
  readonly config: AuthDeps['config'] & Pick<ApiConfig, 'ENCRYPTION_KEY'>;
  readonly database: Database;
  readonly mailer: Mailer;
  readonly logger: FastifyBaseLogger;
  readonly ipRateLimit?: boolean;
  readonly limiter?: FailedLoginLimiter;
  readonly createCompany?: PlatformDeps['createCompany'];
  /** Per-IP limit on POST /api/signup and /api/companies. Default: 10 per minute. */
  readonly signupLimit?: RequestLimit;
  /** Per-IP limit on the public invitation endpoints. Default: 20 per minute (design D4). */
  readonly invitationLimit?: RequestLimit;
  /** Password-reset requests per email. Default: 3 per 15 minutes (0.2 #067). */
  readonly resetLimiter?: FailedLoginLimiter;
  /** Checks a provider key before it is saved. Default: the provider's model listing. */
  readonly verifyKey?: PlatformDeps['verifyKey'];
  /** Credit emails. Default: email to the company's Owners / Admins / Trưởng phòng. */
  readonly notifier?: Notifier;
  readonly now?: () => Date;
  readonly keys?: ProviderKeyStore;
  /** pg-boss in production (main.ts); a recording queue in tests. */
  readonly chatQueue: TaskQueue;
  /** Web chat messages per member. Default: 20 per minute (0.2 #133). */
  readonly chatSendLimit?: RequestLimit;
  /** Web chat coalescing window. Default: DEFAULT_COALESCE_WINDOW (e2e uses a short one). */
  readonly chatWindow?: CoalesceWindow;
  readonly chatRecheckMs?: number;
  /** Chat-app jobs: pg-boss in production, a recording queue in tests (add-channel-telegram). */
  readonly channelQueue: ChannelQueue;
  /** Approval jobs: pg-boss in production, a recording queue in tests (add-approval-inbox). */
  readonly approvalQueue: ApprovalQueue;
  /** Skill builder jobs (change add-skill-builder-vi D4): pg-boss, or a recording queue. */
  readonly skillBuilderQueue: SkillBuilderQueue;
  /** Script trial jobs (change add-skill-scripts D9): pg-boss, or a recording queue. */
  readonly skillScriptQueue: SkillScriptQueue;
  /** WORKER_MODEL: trial runs need an Anthropic model (0.2 #287). */
  readonly workerModel?: { readonly provider: 'anthropic' | 'openai'; readonly id: string };
  /** Balance read before a trial run. Default: the ledger; api tests without credit pass one. */
  readonly trialBalance?: (companyId: string) => Promise<number>;
  /** SKILL_BUILDER_MAX_* (D7). Default: 20.000đ per session, 10 trials, 100.000đ a day. */
  readonly skillBuilderLimits?: SkillBuilderLimits;
  /** Skill builder commands per member. Default: 30 per minute (D11). */
  readonly skillBuilderCommandLimit?: RequestLimit;
  /** DEMO_ACTIONS (staging only): the test action is listed in approval rules. */
  readonly demoActions?: boolean;
  /** PUBLIC_BASE_URL and TELEGRAM_API_ROOT (design D3, D13). */
  readonly channels?: {
    readonly publicBaseUrl?: string;
    readonly telegramApiRoot?: string;
    /** ZALO_API_BASE (change add-channel-zalo-dm D1). */
    readonly zaloApiBase?: string;
    /** Gap between fixed replies to one unlinked person (default 30 s; tests use 0). */
    readonly linkReplyGapMs?: number;
  };
  /** Connector clients: tests pass fakes, so no test calls Google (design D3). */
  readonly connectors?: Partial<Pick<ConnectorDeps, 'connect' | 'timeoutMs'>>;
};

/** Wires auth, request context, guards and services for `buildApp` (main and tests). */
export function createPlatform(options: PlatformOptions): PlatformDeps {
  const { database, config } = options;
  const limiter = options.limiter ?? createFailedLoginLimiter();
  const resetLimiter = options.resetLimiter ?? createFailedLoginLimiter({ maxFailures: 3 });
  const isPlatformAdmin = (email: string) => isPlatformAdminEmail(config, email);
  // Trial credit when an Owner's email becomes verified (design D8). Never fails the caller.
  const onEmailVerified = async (userId: string) => {
    try {
      const member = await memberForUser(database, userId);
      if (member?.role !== 'owner') return;
      await grantTrial(database, member.companyId).catch(() =>
        grantTrial(database, member.companyId),
      );
    } catch (error) {
      // Can still be granted by hand (reason "Credit dùng thử").
      options.logger.error({ error: describeError(error) }, 'trial credit failed');
    }
  };
  const auth = createAuth({ ...options, limiter, resetLimiter, onEmailVerified });
  const touchLastSeen = createLastSeenTracker(database);
  const audit: AuditWriter = (companyId, event) =>
    withCompany(database, companyId, (tx) => recordAudit(tx, event));
  const secrets = createSecretBox(config.ENCRYPTION_KEY);
  const keys = options.keys ?? createProviderKeyStore({ database, box: secrets });
  const onBudgetExhausted = createBudgetAlerter({
    database,
    mailer: options.mailer,
    webOrigin: config.WEB_ORIGIN,
    logger: options.logger,
  });
  const onQueueError = (error: unknown) =>
    options.logger.error({ error: describeError(error) }, 'task job not sent');
  const verifyKey =
    options.verifyKey ??
    ((provider, apiKey): Promise<KeyCheck> => verifyProviderKey(provider, apiKey));

  const zaloConfirmKey = deriveZaloConfirmKey(config.ENCRYPTION_KEY);
  // A send from the api (a fixed reply, an approval command's answer) can be the first to see
  // a revoked token or the Zalo quota: the runner sends the e-mail (PR #95 review).
  const channelAlert =
    (kind: 'token_revoked' | 'zalo_quota_exhausted') =>
    (companyId: string, workerChannelId: string) =>
      options.channelQueue.send({ kind, companyId, workerChannelId }).catch(onQueueError);
  const telegram = createTelegramChannel({
    database,
    secrets,
    apiRoot: options.channels?.telegramApiRoot ?? 'https://api.telegram.org',
    logger: options.logger,
    onTokenRevoked: channelAlert('token_revoked'),
  });
  const channelWebhook = {
    database,
    window: DEFAULT_COALESCE_WINDOW,
    queue: options.chatQueue,
    channels: options.channelQueue,
    linkKey: deriveLinkKey(config.ENCRYPTION_KEY),
    linkReplies: createReplyThrottle(options.channels?.linkReplyGapMs ?? 30_000),
    logger: options.logger,
    now: options.now,
    onBudgetExhausted,
    onQueueError,
    approvals: options.approvalQueue,
    telegram,
  };

  return {
    auth,
    database,
    trustedOrigins: [config.WEB_ORIGIN, new URL(config.BETTER_AUTH_URL).origin],
    signupLimit: options.signupLimit ?? { max: 10, windowMs: 60_000 },
    guards: createGuards({ audit }),
    audit,
    mailer: options.mailer,
    webOrigin: config.WEB_ORIGIN,
    invitationLimit: options.invitationLimit ?? { max: 20, windowMs: 60_000 },
    createCompany: options.createCompany ?? companyCreator(database, options.logger),
    googleEnabled: googleCredentials(options.config) !== null,
    isPlatformAdmin,
    onEmailVerified,
    platformGuard: createPlatformGuard({ audit, isPlatformAdmin, now: options.now }),
    keys,
    verifyKey,
    notifier:
      options.notifier ??
      emailNotifier({
        database,
        mailer: options.mailer,
        webOrigin: config.WEB_ORIGIN,
        logger: options.logger,
      }),
    now: options.now,
    chat: {
      queue: options.chatQueue,
      sendLimit: options.chatSendLimit ?? { max: 20, windowMs: 60_000 },
      window: options.chatWindow,
      onBudgetExhausted,
      onQueueError,
      hub: createChatHub({
        readMessage: (companyId, messageId) =>
          withCompany(database, companyId, async (tx) =>
            withApprovalCard(tx, await messageById(tx, messageId)),
          ),
        onError: (error) =>
          options.logger.error({ error: describeError(error) }, 'chat push failed'),
      }),
      recheckMs: options.chatRecheckMs,
    },
    morningReport: {
      telegram,
      mailer: options.mailer,
      webOrigin: config.WEB_ORIGIN,
      logger: options.logger,
    },
    skillBuilder: {
      queue: options.skillBuilderQueue,
      limits: options.skillBuilderLimits ?? DEFAULT_SKILL_BUILDER_LIMITS,
      commandLimit: options.skillBuilderCommandLimit ?? { max: 30, windowMs: 60_000 },
      now: options.now,
    },
    reviewScripts: {
      queue: options.skillScriptQueue,
      workerModel: options.workerModel ?? { provider: 'anthropic', id: 'claude-sonnet-5-5' },
      balance: options.trialBalance ?? ((companyId) => readBalance(database, companyId)),
    },
    approvalsConfig: {
      queue: options.approvalQueue,
      demoActions: options.demoActions ?? false,
    },
    connectorsConfig: {
      secrets,
      connect:
        options.connectors?.connect ?? ((connector, credentials) => connector.connect(credentials)),
      timeoutMs: options.connectors?.timeoutMs,
    },
    channelsConfig: {
      secrets,
      apiRoot: options.channels?.telegramApiRoot ?? 'https://api.telegram.org',
      publicBaseUrl: options.channels?.publicBaseUrl,
      queue: options.channelQueue,
      webhook: channelWebhook,
      zaloWebhook: {
        ...channelWebhook,
        zalo: createZaloChannel({
          database,
          secrets,
          apiBase: options.channels?.zaloApiBase,
          logger: options.logger,
          onTokenRevoked: channelAlert('token_revoked'),
          onQuotaExhausted: channelAlert('zalo_quota_exhausted'),
        }),
        zaloResendReplies: createReplyThrottle(60_000),
        zaloCommand: (tx, channel, input) =>
          zaloApprovalCommand(
            {
              approvals: options.approvalQueue,
              confirmKey: zaloConfirmKey,
              now: options.now ? () => (options.now?.() ?? new Date()).getTime() : undefined,
            },
            tx,
            channel,
            input,
          ),
      },
      zaloProvider: zaloBotProvider({ apiBase: options.channels?.zaloApiBase }),
    },
    resolveContext: async (headers) => {
      const user = await readSessionUser(auth, headers);
      if (!user) return null;
      const member = await memberForUser(database, user.userId);
      // "Hoạt động" column (design D6): best effort, never fails the request.
      if (member?.status === 'active') {
        await touchLastSeen(member).catch((error: unknown) =>
          options.logger.warn({ error: describeError(error) }, 'last_seen update failed'),
        );
      }
      return { ...user, member };
    },
  };
}
