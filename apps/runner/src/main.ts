import { createServer } from 'node:http';
import { createBudgetAlerter, createTelegramChannel, createWebChannel } from '@dw/channels';
import {
  createLogger,
  DEFAULT_COALESCE_WINDOW,
  deriveLinkKey,
  describeError,
  loadConfigOrExit,
  onShutdown,
  workerActions,
} from '@dw/core';
import { createSecretBox } from '@dw/crypto';
import { createDatabase, ping } from '@dw/db';
import {
  approvalJobSchema,
  channelJobSchema,
  deliverJobSchema,
  QUEUE_NAMES,
  startQueue,
  taskJobSchema,
} from '@dw/db/queue';
import { createGateway, createProviderKeyStore, providerModels } from '@dw/llm';
import { createMailer } from '@dw/mail';
import { createApprovalJobs } from './approval-jobs.ts';
import { createChannelJobHandlers } from './channel-jobs.ts';
import { runnerConfigSchema } from './config.ts';
import { createTaskHandlers } from './tasks.ts';

const config = loadConfigOrExit(runnerConfigSchema);
const logger = createLogger(config.LOG_LEVEL);
const database = createDatabase(config.DATABASE_URL, {
  max: config.RUNNER_CONCURRENCY + 4,
  onIdleError: (error) =>
    logger.warn({ error: describeError(error) }, 'idle database client failed'),
});
const mailer = createMailer({ smtpUrl: config.SMTP_URL, from: config.MAIL_FROM });
const secrets = createSecretBox(config.ENCRYPTION_KEY);
const keys = createProviderKeyStore({ database, box: secrets });
const gateway = createGateway({ database, keys, models: providerModels, logger });
const maxSeconds = config.TASK_MAX_SECONDS;

// /health/ready for the container: 503 until the queue is started and the database
// answers (task 5.1). Listens first, so a down database shows as unavailable.
let queueStarted = false;
const health = createServer((request, response) => {
  const path = request.url?.split('?')[0];
  if (path === '/health') return void response.writeHead(200).end('{"status":"ok"}');
  if (path !== '/health/ready') return void response.writeHead(404).end();
  void ping(database.pool, 2_000, () => {}).then((reachable) => {
    const ok = reachable && queueStarted;
    response
      .writeHead(ok ? 200 : 503, { 'content-type': 'application/json' })
      .end(ok ? '{"status":"ready"}' : '{"status":"unavailable"}');
  });
});
health.listen(config.HEALTH_PORT, '0.0.0.0');

const handle = await startQueue({
  connectionString: config.DATABASE_URL,
  supervise: true,
  runExpireSeconds: maxSeconds + 120,
  onError: (error) => logger.error({ error: describeError(error) }, 'queue error'),
});
// Worker answers go out through each worker's own bot (change add-channel-telegram D1).
let onTokenRevoked: (companyId: string, channelId: string) => Promise<void> = async () => {};
const telegram = createTelegramChannel({
  database,
  secrets,
  apiRoot: config.TELEGRAM_API_ROOT,
  logger,
  onTokenRevoked: (companyId, channelId) => onTokenRevoked(companyId, channelId),
});
const channelJobs = createChannelJobHandlers({
  database,
  telegram,
  secrets,
  mailer,
  webOrigin: config.WEB_ORIGIN,
  linkKey: deriveLinkKey(config.ENCRYPTION_KEY),
  apiRoot: config.TELEGRAM_API_ROOT,
  logger,
});
onTokenRevoked = channelJobs.tokenRevoked;
const webChannel = createWebChannel(database);
// Approvals (change add-approval-inbox): actions of the catalog, the demo one only on staging.
const approvalJobs = createApprovalJobs({
  database,
  channel: webChannel,
  channels: { telegram },
  mailer,
  webOrigin: config.WEB_ORIGIN,
  queue: handle.approvals,
  logger,
});
const handlers = createTaskHandlers({
  database,
  gateway,
  channel: webChannel,
  channels: { telegram },
  approvals: { actions: workerActions({ demo: config.DEMO_ACTIONS }), queue: handle.approvals },
  queue: handle.queue,
  model: config.WORKER_MODEL,
  limits: {
    maxSteps: config.TASK_MAX_STEPS,
    maxMs: maxSeconds * 1000,
    maxChargeVnd: config.TASK_MAX_CHARGE_VND,
  },
  window: DEFAULT_COALESCE_WINDOW,
  logger,
  onBudgetExhausted: createBudgetAlerter({
    database,
    mailer,
    webOrigin: config.WEB_ORIGIN,
    logger,
  }),
});

const work = (
  name: string,
  concurrency: number,
  fn: (job: { companyId: string; taskId: string }) => Promise<void>,
) =>
  handle.boss.work(
    name,
    { localConcurrency: concurrency, batchSize: 1, pollingIntervalSeconds: 0.5 },
    async (jobs) => {
      for (const job of jobs) await fn(taskJobSchema.parse(job.data));
    },
  );
await work(QUEUE_NAMES.start, 2, handlers.start);
await work(QUEUE_NAMES.run, config.RUNNER_CONCURRENCY, handlers.run);
// The 24 / 72-hour approval sweep runs in the same minute job (design D9).
await handle.boss.work(QUEUE_NAMES.reap, { batchSize: 1 }, async () => {
  await handlers.reap();
  await approvalJobs.sweep();
});
await handle.boss.work(
  QUEUE_NAMES.approval,
  { localConcurrency: 4, batchSize: 1, pollingIntervalSeconds: 0.5 },
  async (jobs) => {
    for (const job of jobs) await approvalJobs.handle(approvalJobSchema.parse(job.data));
  },
);
await handle.boss.schedule(QUEUE_NAMES.reap, '* * * * *');
// Chat-app jobs (change add-channel-telegram): a failure retries (pg-boss), except deliver.
await handle.boss.work(
  QUEUE_NAMES.channel,
  { localConcurrency: 4, batchSize: 1, pollingIntervalSeconds: 0.5 },
  async (jobs) => {
    for (const job of jobs) await channelJobs.handle(channelJobSchema.parse(job.data));
  },
);
await handle.boss.work(
  QUEUE_NAMES.deliver,
  { localConcurrency: 4, batchSize: 1, pollingIntervalSeconds: 0.5 },
  async (jobs) => {
    for (const job of jobs) await channelJobs.deliver(deliverJobSchema.parse(job.data));
  },
);
// Every day 03:17 (UTC): update ids > 7 days, codes > 1 day, stuck sends (design D2, D1a).
await handle.boss.schedule(QUEUE_NAMES.channel, '17 3 * * *', { kind: 'cleanup' });
queueStarted = true;

onShutdown(
  async () => {
    // Stop taking jobs; let running Tasks finish within their own time limit (0.2 #136).
    await handle.stop((maxSeconds + 10) * 1000);
    health.close();
    mailer.close();
    await database.close();
  },
  logger,
  (maxSeconds + 15) * 1000,
);

logger.info(
  { env: config.NODE_ENV, model: `${config.WORKER_MODEL.provider}:${config.WORKER_MODEL.id}` },
  'started',
);
