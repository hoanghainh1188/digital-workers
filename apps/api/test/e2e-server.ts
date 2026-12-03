/**
 * API process for Playwright e2e (design D11): the real app with an in-memory
 * mailer, plus GET /__e2e/emails so tests can read verification links. Never
 * used in production — apps/api/src/main.ts is the production entry.
 *
 * Web chat (change 5b, design D7): task jobs run in this process with the runner's own
 * handlers and a fake model — no pg-boss, no real provider — and answers reach the page
 * through the real NOTIFY listener and WebSocket.
 */
import type { AddressInfo } from 'node:net';
import { createWebChannel } from '@dw/channels';
import {
  type CoalesceWindow,
  createLogger,
  DEFAULT_TASK_LIMITS,
  loadConfigOrExit,
  onShutdown,
} from '@dw/core';
import { createDatabase } from '@dw/db';
import {
  createRecordingApprovalQueue,
  createRecordingChannelQueue,
  type TaskJob,
  type TaskQueue,
} from '@dw/db/queue';
import { addModelPrice } from '@dw/db/testing/fixtures';
import { createGateway } from '@dw/llm';
import { createFakeModels } from '@dw/llm/testing';
import { createMemoryMailer } from '@dw/mail';
// Test-only bridge to the runner: the same handlers apps/runner/src/main.ts wires to pg-boss.
import { createTaskHandlers, type TaskHandlers } from '../../runner/src/tasks.ts';
import { buildApp } from '../src/app.ts';
import { startChatListener } from '../src/chat/listener.ts';
import { apiConfigSchema } from '../src/config.ts';
import { createPlatform } from '../src/platform.ts';

/** The fake worker's answer; e2e tests wait for this text. */
export const E2E_WORKER_ANSWER = 'Dạ, em đã nhận việc. Báo giá 100 bát cơm là 1.200.000đ.';
/** Short enough that Playwright sees "đang làm…" before the answer. */
const ANSWER_DELAY_MS = 700;
/** Its own price row, so the platform pricing e2e still owns `claude-sonnet-5-5`. */
const FAKE_MODEL = 'e2e-fake-model';
const WINDOW: CoalesceWindow = { gapMs: 0, maxMs: 0, maxMessages: 20 };

const config = loadConfigOrExit(apiConfigSchema);
const logger = createLogger(config.LOG_LEVEL);
const database = createDatabase(config.DATABASE_URL);
const { mailer, sent } = createMemoryMailer();
await addModelPrice(database, FAKE_MODEL);

// Runs jobs in this process, after the request that sent them has committed.
let handlers: TaskHandlers | null = null;
const runLater = (work: (h: TaskHandlers) => Promise<void>, ms: number) =>
  void setTimeout(() => {
    if (handlers)
      work(handlers).catch((error: unknown) => logger.error({ error }, 'e2e task job failed'));
  }, ms);
const chatQueue: TaskQueue = {
  sendStart: async (job: TaskJob, afterMs: number) => runLater((h) => h.start(job), afterMs),
  sendRun: async (job: TaskJob) => runLater((h) => h.run(job), 0),
};
const fake = createFakeModels({
  text: E2E_WORKER_ANSWER,
  inputTokens: 200,
  outputTokens: 60,
  delayMs: ANSWER_DELAY_MS,
});
handlers = createTaskHandlers({
  database,
  gateway: createGateway({
    database,
    keys: { get: async () => 'e2e-fake-key' },
    models: fake,
    logger,
    maxRetries: 0,
  }),
  channel: createWebChannel(database),
  queue: chatQueue,
  model: { provider: 'anthropic', id: FAKE_MODEL },
  limits: DEFAULT_TASK_LIMITS,
  window: WINDOW,
  logger,
});

const platform = createPlatform({
  config,
  database,
  mailer,
  logger,
  ipRateLimit: false,
  signupLimit: { max: 1_000, windowMs: 60_000 },
  invitationLimit: { max: 1_000, windowMs: 60_000 },
  chatQueue,
  chatWindow: WINDOW,
  channelQueue: createRecordingChannelQueue(),
  approvalQueue: createRecordingApprovalQueue(),
});
const listener = startChatListener({
  connectionString: config.DATABASE_URL,
  onEvent: (event) => platform.chat.hub.dispatch(event),
  logger,
});
const app = buildApp({
  logger,
  checkDatabase: async () => listener.healthy(),
  platform,
});
app.get('/__e2e/emails', async (request) => {
  const to = (request.query as { to?: string }).to;
  return sent.filter((email) => email.to === to).map(({ subject, text }) => ({ subject, text }));
});

onShutdown(async () => {
  await app.close();
  await listener.close();
  await database.close();
}, logger);

// Answers reach the page only through LISTEN: be ready before Playwright's first test.
for (let waited = 0; !listener.healthy() && waited < 10_000; waited += 50) {
  await new Promise((resolve) => setTimeout(resolve, 50));
}
await app.listen({ port: config.PORT, host: config.HOST });
logger.info({ port: (app.server.address() as AddressInfo).port }, 'started');
