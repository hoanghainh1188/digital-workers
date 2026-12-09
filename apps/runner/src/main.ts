import { createServer } from 'node:http';
import {
  createBudgetAlerter,
  createBudgetWarner,
  createTelegramChannel,
  createWebChannel,
  createZaloChannel,
} from '@dw/channels';
import { workerActions } from '@dw/connectors';
import {
  createLogger,
  DEFAULT_COALESCE_WINDOW,
  deriveLinkKey,
  describeError,
  loadConfigOrExit,
  onShutdown,
} from '@dw/core';
import { createSecretBox } from '@dw/crypto';
import { createDatabase, ping } from '@dw/db';
import {
  approvalJobSchema,
  channelJobSchema,
  deliverJobSchema,
  grantNotifyJobSchema,
  maintenanceJobSchema,
  QUEUE_NAMES,
  scheduleNotifyJobSchema,
  skillBuilderJobSchema,
  skillScriptJobSchema,
  startQueue,
  taskJobSchema,
} from '@dw/db/queue';
import { createGateway, createProviderKeyStore, createSandbox, providerModels } from '@dw/llm';
import { createMailer } from '@dw/mail';
import { createApprovalJobs } from './approval-jobs.ts';
import { createChannelJobHandlers } from './channel-jobs.ts';
import { runnerConfigSchema } from './config.ts';
import { createGrantJobs } from './grant-jobs.ts';
import { createMonitorJobs } from './monitor-jobs.ts';
import { createMorningReportJobs } from './morning-report-jobs.ts';
import { createScheduleJobs } from './schedule-jobs.ts';
import { createSweepJob } from './skill-builder/sweep.ts';
import { createTrialJob } from './skill-builder/trial.ts';
import { createTurnJob } from './skill-builder/turn.ts';
import { createScriptSweepJob } from './skill-scripts/sweep.ts';
import { createScriptTrialJob } from './skill-scripts/trial.ts';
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
// Zalo bots (change add-channel-zalo-dm D5, D10): 1:1 text; 401 and 429 e-mail Owner / Admin.
let onZaloQuota: (companyId: string, channelId: string) => Promise<void> = async () => {};
const zalo = createZaloChannel({
  database,
  secrets,
  apiBase: config.ZALO_API_BASE,
  logger,
  onTokenRevoked: (companyId, channelId) => onTokenRevoked(companyId, channelId),
  onQuotaExhausted: (companyId, channelId) => onZaloQuota(companyId, channelId),
});
const channelJobs = createChannelJobHandlers({
  database,
  telegram,
  zalo,
  secrets,
  mailer,
  webOrigin: config.WEB_ORIGIN,
  linkKey: deriveLinkKey(config.ENCRYPTION_KEY),
  apiRoot: config.TELEGRAM_API_ROOT,
  logger,
});
onTokenRevoked = channelJobs.tokenRevoked;
onZaloQuota = channelJobs.zaloQuotaExhausted;
const webChannel = createWebChannel(database);
// Approvals (change add-approval-inbox): actions of the catalog, the demo one only on staging.
const approvalJobs = createApprovalJobs({
  database,
  channel: webChannel,
  channels: { telegram, zalo },
  mailer,
  webOrigin: config.WEB_ORIGIN,
  queue: handle.approvals,
  schedules: handle.schedules,
  logger,
  connectors: {
    open: secrets.open,
    connect: (connector, credentials) => connector.connect(credentials),
  },
});
const onBudgetExhausted = createBudgetAlerter({
  database,
  mailer,
  webOrigin: config.WEB_ORIGIN,
  logger,
});
const onBudgetWarning = createBudgetWarner({ mailer, webOrigin: config.WEB_ORIGIN, logger });
// Skill scripts run only in the model provider's sandbox (change add-skill-scripts D1).
const sandbox = createSandbox({ database, keys, logger });
const handlers = createTaskHandlers({
  database,
  gateway,
  scripts: { sandbox, webOrigin: config.WEB_ORIGIN },
  channel: webChannel,
  channels: { telegram, zalo },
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
  onBudgetExhausted,
  onBudgetWarning,
  schedules: handle.schedules,
  connectors: {
    open: secrets.open,
    connect: (connector, credentials) => connector.connect(credentials),
    grants: handle.grants,
  },
});
// Schedules (change add-schedules): the minute tick, the manager's notice, maintenance.
const scheduleJobs = createScheduleJobs({
  database,
  queue: handle.queue,
  schedules: handle.schedules,
  channels: { telegram },
  mailer,
  webOrigin: config.WEB_ORIGIN,
  logger,
  onBudgetExhausted,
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
await handle.boss.work(QUEUE_NAMES.scheduleTick, { batchSize: 1 }, async () => {
  await scheduleJobs.tick(new Date());
});
await handle.boss.schedule(QUEUE_NAMES.scheduleTick, '* * * * *');
await handle.boss.work(
  QUEUE_NAMES.scheduleNotify,
  { localConcurrency: 2, batchSize: 1, pollingIntervalSeconds: 1 },
  async (jobs) => {
    for (const job of jobs) await scheduleJobs.notify(scheduleNotifyJobSchema.parse(job.data));
  },
);
// Data grants (change add-connector-google-sheets D8): the manager's notice of a denied Task.
const grantJobs = createGrantJobs({
  database,
  channels: { telegram },
  mailer,
  webOrigin: config.WEB_ORIGIN,
  logger,
});
await handle.boss.work(
  QUEUE_NAMES.grantNotify,
  { localConcurrency: 2, batchSize: 1, pollingIntervalSeconds: 1 },
  async (jobs) => {
    for (const job of jobs) await grantJobs.notify(grantNotifyJobSchema.parse(job.data));
  },
);
// Post-official alerts hourly at :05, review emails every minute (change 11 D12, D13).
const monitorJobs = createMonitorJobs({
  database,
  mailer,
  webOrigin: config.WEB_ORIGIN,
  logger,
});
await handle.boss.work(QUEUE_NAMES.monitor, { batchSize: 1 }, async () => {
  await monitorJobs.run(new Date());
});
await handle.boss.schedule(QUEUE_NAMES.monitor, '5 * * * *');
await handle.boss.work(QUEUE_NAMES.reviewNotify, { batchSize: 1 }, async () => {
  await monitorJobs.notices();
});
await handle.boss.schedule(QUEUE_NAMES.reviewNotify, '* * * * *');
// Created before the maintenance worker, which calls its cleanup. Morning reports (change add-payroll-and-morning-report D5): send times are on :00 / :30.
const morningReportJobs = createMorningReportJobs({
  database,
  telegram,
  mailer,
  webOrigin: config.WEB_ORIGIN,
  logger,
});
await handle.boss.work(QUEUE_NAMES.maintenance, { batchSize: 1 }, async (jobs) => {
  for (const job of jobs) {
    const data = maintenanceJobSchema.parse(job.data);
    if (data.kind === 'morning_report_cleanup') await morningReportJobs.cleanup();
    else await scheduleJobs.maintenance(data, new Date());
  }
});
// pg-boss keeps one schedule per (queue, key): retention 03:30, probation 08:00, VN time.
const vietnam = { tz: 'Asia/Ho_Chi_Minh' };
await handle.boss.schedule(
  QUEUE_NAMES.maintenance,
  '30 3 * * *',
  { kind: 'retention' },
  {
    ...vietnam,
    key: 'retention',
  },
);
await handle.boss.schedule(
  QUEUE_NAMES.maintenance,
  '0 8 * * *',
  { kind: 'probation' },
  {
    ...vietnam,
    key: 'probation',
  },
);
await handle.boss.schedule(
  QUEUE_NAMES.maintenance,
  '45 3 * * *',
  { kind: 'morning_report_cleanup' },
  { ...vietnam, key: 'morning_report_cleanup' },
);
await handle.boss.work(QUEUE_NAMES.morningReportTick, { batchSize: 1 }, async () => {
  await morningReportJobs.tick(new Date());
});
await handle.boss.schedule(QUEUE_NAMES.morningReportTick, '0,30 * * * *');
// Skill builder (change add-skill-builder-vi D4, D5, D7): turns and trial runs, one job per
// session at a time (busy token); idle sessions end every 10 minutes.
const skillBuilderDeps = {
  database,
  gateway,
  workerModel: config.WORKER_MODEL,
  limits: {
    maxVnd: config.SKILL_BUILDER_MAX_VND,
    maxTrials: config.SKILL_BUILDER_MAX_TRIALS,
    maxVndPerDay: config.SKILL_BUILDER_MAX_VND_PER_DAY,
  },
  logger,
};
const runTurn = createTurnJob(skillBuilderDeps);
const runTrial = createTrialJob({
  ...skillBuilderDeps,
  taskLimits: {
    maxSteps: config.TASK_MAX_STEPS,
    maxMs: maxSeconds * 1000,
    maxChargeVnd: config.TASK_MAX_CHARGE_VND,
  },
});
const sweepSkillBuilder = createSweepJob({ database, logger });
await handle.boss.work(
  QUEUE_NAMES.skillBuilder,
  { localConcurrency: 4, batchSize: 1, pollingIntervalSeconds: 0.5 },
  async (jobs) => {
    for (const job of jobs) {
      const data = skillBuilderJobSchema.parse(job.data);
      if (data.kind === 'turn') await runTurn(data);
      else await runTrial(data);
    }
  },
);
await handle.boss.work(QUEUE_NAMES.skillBuilderSweep, { batchSize: 1 }, async () => {
  await sweepSkillBuilder();
});
await handle.boss.schedule(QUEUE_NAMES.skillBuilderSweep, '*/10 * * * *');
// Script trial runs of reviews (change add-skill-scripts D9): ids only, never retried.
const runScriptTrial = createScriptTrialJob({
  database,
  sandbox,
  workerModel: config.WORKER_MODEL,
  logger,
});
const scriptSweep = createScriptSweepJob({ database, sandbox, logger });
await handle.boss.work(
  QUEUE_NAMES.skillScriptTrial,
  { localConcurrency: 2, batchSize: 1, pollingIntervalSeconds: 0.5 },
  async (jobs) => {
    for (const job of jobs) await runScriptTrial(skillScriptJobSchema.parse(job.data));
  },
);
// Stuck runs every minute; provider clean-up retries every 15 minutes (D9, D11).
await handle.boss.work(QUEUE_NAMES.skillScriptSweep, { batchSize: 1 }, async (jobs) => {
  for (const job of jobs) {
    const kind = (job.data as { kind?: string } | null)?.kind;
    if (kind === 'cleanup') await scriptSweep.cleanup();
    else await scriptSweep.stale();
  }
});
await handle.boss.schedule(
  QUEUE_NAMES.skillScriptSweep,
  '* * * * *',
  { kind: 'stale' },
  { key: 'stale' },
);
await handle.boss.schedule(
  QUEUE_NAMES.skillScriptSweep,
  '*/15 * * * *',
  { kind: 'cleanup' },
  { key: 'cleanup' },
);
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
