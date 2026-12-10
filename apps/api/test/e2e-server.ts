/**
 * API process for Playwright e2e (design D11): the real app with an in-memory
 * mailer, plus GET /__e2e/emails so tests can read verification links. Never
 * used in production — apps/api/src/main.ts is the production entry.
 *
 * Web chat (change 5b, design D7): task jobs run in this process with the runner's own
 * handlers and a fake model — no pg-boss, no real provider — and answers reach the page
 * through the real NOTIFY listener and WebSocket.
 *
 * Approvals (change add-approval-inbox, task 8.3): a message with `demo:<email> [amount]`
 * makes the fake model call `demo_send`; approval jobs run in this process too.
 *
 * Schedules (change add-schedules, task 7.1): POST /__e2e/schedules/tick {at} runs the
 * runner's minute tick in this process with `at` as the clock, so a test reaches 08:00 on
 * the next weekday without waiting.
 *
 * Google Sheets (change add-connector-google-sheets, tasks 7.2–7.4): every key connects to one
 * in-memory Google (`E2E_SHEETS`); a message with `sheets:<file uuid> <range> <value>` makes
 * the fake model call `sheets_update_cells`. No test ever calls Google.
 *
 * Email (change add-connector-email, tasks 7.1–7.4): every address connects to its own fake
 * mailbox (a Gmail-like "all mail" folder included); the password `sai-mat-khau` is refused.
 * `email:<filter uuid> <to>` makes the fake model call `email_send`. No test sends mail.
 *
 * Review UI (change add-review-ui, task 5.1): POST /__e2e/worker-alerts writes one alert the
 * way the runner's monitor does, so the worker tab has a card without hours of traffic.
 *
 * Payroll UI (change add-payroll-ui, task 5.1): POST /__e2e/payroll writes finished Tasks and
 * cost the way the runner does, so a month has numbers without hundreds of chat turns.
 *
 * Task log (change add-skill-scripts-ui, task 4.5): POST /__e2e/tasks-with-script-run writes a
 * Telegram Task that ran `scripts/tao_phieu.py` (input + output file) and a stopped Task, the
 * way the runner records them, so tab "Việc đã làm" has rows without the worker loop.
 */
import type { AddressInfo } from 'node:net';
import { createWebChannel } from '@dw/channels';
import { startFakeTelegram } from '@dw/channels/testing-telegram';
import { startFakeZalo } from '@dw/channels/testing-zalo';
import { type AnyConnector, workerActions } from '@dw/connectors';
import {
  createFakeEmailClient,
  createFakeMailbox,
  createFakeSheets,
  type FakeMailbox,
  fakeMessage,
} from '@dw/connectors/testing';
import {
  type CoalesceWindow,
  createLogger,
  DEFAULT_TASK_LIMITS,
  deriveLinkKey,
  formatLinkCode,
  linkCodeFor,
  loadConfigOrExit,
  onShutdown,
} from '@dw/core';
import { createSecretBox } from '@dw/crypto';
import {
  addSkillRunFile,
  createDatabase,
  expireSession,
  finishSkillRun,
  insertSkillRun,
  recordWorkerAlert,
  SKILL_BUILDER_IDLE_MS,
  withCompany,
} from '@dw/db';
import { sql } from '@dw/db/drizzle';
import {
  type ApprovalJob,
  type ApprovalQueue,
  createRecordingChannelQueue,
  createRecordingGrantQueue,
  type ScheduleNotifyJob,
  type ScheduleQueue,
  type SkillBuilderJob,
  type SkillBuilderQueue,
  type SkillScriptQueue,
  type TaskJob,
  type TaskQueue,
} from '@dw/db/queue';
import { addModelPrice, addSkill, addSkillVersion } from '@dw/db/testing/fixtures';
import { createGateway } from '@dw/llm';
import {
  createFakeModels,
  type FakeReply,
  type FakeRequest,
  type FakeScriptOutcome,
  fakeSandbox,
} from '@dw/llm/testing';
import { createMemoryMailer } from '@dw/mail';
// Test-only bridge to the runner: the same handlers apps/runner/src/main.ts wires to pg-boss.
import { type ApprovalJobs, createApprovalJobs } from '../../runner/src/approval-jobs.ts';
import { createScheduleJobs, type ScheduleJobs } from '../../runner/src/schedule-jobs.ts';
import { DEFAULT_SKILL_BUILDER_LIMITS } from '../../runner/src/skill-builder/common.ts';
import { createTrialJob } from '../../runner/src/skill-builder/trial.ts';
import { createTurnJob } from '../../runner/src/skill-builder/turn.ts';
import { createScriptTrialJob } from '../../runner/src/skill-scripts/trial.ts';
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

/**
 * The one in-memory Google of this process. `e2e-orders` is shared with every service
 * account; `e2e-private` is not (the "chia sẻ file cho …" error).
 */
export const E2E_SHEETS = {
  orders: 'e2eOrders2026xxxxxxxxxxx1',
  private: 'e2ePrivate2026xxxxxxxxxx2',
} as const;
const sheets = createFakeSheets({
  [E2E_SHEETS.orders]: {
    title: 'Đơn hàng 2026',
    sheets: { 'Tháng 12': [['Đại lý', 'Số đơn', 'Trạng thái']] },
  },
  [E2E_SHEETS.private]: { title: 'Lương 2026', shared: false, sheets: { 'Tháng 12': [] } },
});
/** The password every fake mail server refuses (the "sai mật khẩu ứng dụng" error). */
export const E2E_BAD_MAIL_PASSWORD = 'sai-mat-khau';
const mailboxes = new Map<string, FakeMailbox>();
function mailboxOf(address: string): FakeMailbox {
  const known = mailboxes.get(address);
  if (known) return known;
  const box = createFakeMailbox({
    address,
    folders: [
      {
        path: 'INBOX',
        uidValidity: '1',
        messages: [
          fakeMessage(1, { from: 'dathang@minhphat.vn', subject: 'Đặt 20 bình hoa men lam' }),
        ],
      },
      { path: '[Gmail]/Tất cả thư', flags: ['\\All'], uidValidity: '2', messages: [] },
      { path: '[Gmail]/Thư nháp', flags: ['\\Drafts'], uidValidity: '3', messages: [] },
      { path: '[Gmail]/Thư đã gửi', flags: ['\\Sent'], uidValidity: '4', messages: [] },
    ],
    savesSent: true,
  });
  mailboxes.set(address, box);
  return box;
}
const connectAny = (connector: AnyConnector, credentials: unknown) => {
  if (connector.key !== 'email') return sheets;
  const creds = credentials as { readonly address: string; readonly password: string };
  const box = mailboxOf(creds.address.toLowerCase());
  box.failWith = creds.password === E2E_BAD_MAIL_PASSWORD ? 'auth_failed' : null;
  return createFakeEmailClient(box);
};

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
fake.route = (request) =>
  builderRoute(request) ??
  trialRoute(request) ??
  demoSendRoute(request) ??
  sheetsWriteRoute(request) ??
  emailSendRoute(request);

// Approval jobs run here after the transaction that queued them has committed. Every handler
// is safe to run twice (approval-jobs.ts), so each job runs twice to ride out a slow commit.
let approvalJobs: ApprovalJobs | null = null;
const APPROVAL_JOB_DELAYS_MS = [250, 1_500];
const approvalQueue: ApprovalQueue = {
  send: async (job: ApprovalJob, options) => {
    // Delayed jobs (reminders) belong to the 24-hour sweep, which e2e never reaches.
    if (options?.startAfter && options.startAfter.getTime() > Date.now() + 1_000) return;
    for (const ms of APPROVAL_JOB_DELAYS_MS) {
      setTimeout(() => {
        approvalJobs
          ?.handle(job)
          .catch((error: unknown) => logger.error({ error }, 'e2e approval job failed'));
      }, ms);
    }
  },
};
// The manager's notice of a failed scheduled run: after the run's transaction committed.
let scheduleJobs: ScheduleJobs | null = null;
const scheduleQueue: ScheduleQueue = {
  notify: async (job: ScheduleNotifyJob) =>
    void setTimeout(() => {
      scheduleJobs
        ?.notify(job)
        .catch((error: unknown) => logger.error({ error }, 'e2e schedule notice failed'));
    }, 250),
};
// Script trial runs of reviews (change 15b D7): a fake Anthropic sandbox, run in this process
// after the request's transaction has committed. `tao_phieu.py` ends after about 1 second with
// one output file; `cham.py` runs until it is stopped (the job polls `stop_requested`).
const WORKER_MODEL = { provider: 'anthropic', id: FAKE_MODEL } as const;
// Claiming a run is atomic (claimSkillRun), so each job runs twice to ride out a slow commit.
const TRIAL_START_DELAYS_MS = [250, 1_500];
function e2eScript(input: { readonly text: string }): FakeScriptOutcome {
  if (input.text.includes('scripts/cham.py')) return { hangOnTurn: 1 };
  return {
    delayMs: 1_000,
    log: 'Đã tạo phiếu cho đơn DH-1042.',
    files: [{ filename: 'phieu-DH-1042.pdf', mediaType: 'application/pdf', size: 2_048 }],
  };
}
const runScriptTrial = createScriptTrialJob({
  database,
  sandbox: fakeSandbox({ database, script: e2eScript, logger }),
  workerModel: WORKER_MODEL,
  logger,
  stopPollMs: 500,
});
const skillScriptQueue: SkillScriptQueue = {
  trial: async (job) => {
    for (const ms of TRIAL_START_DELAYS_MS) {
      setTimeout(() => {
        runScriptTrial(job).catch((error: unknown) =>
          logger.error({ error }, 'e2e script trial failed'),
        );
      }, ms);
    }
  },
};
const webChannel = createWebChannel(database);
const secrets = createSecretBox(config.ENCRYPTION_KEY);
approvalJobs = createApprovalJobs({
  database,
  channel: webChannel,
  mailer,
  webOrigin: config.WEB_ORIGIN,
  queue: approvalQueue,
  logger,
  schedules: scheduleQueue,
  connectors: { open: secrets.open, connect: connectAny },
});
const gateway = createGateway({
  database,
  keys: { get: async () => 'e2e-fake-key' },
  models: fake,
  logger,
  maxRetries: 0,
});
handlers = createTaskHandlers({
  database,
  gateway,
  channel: webChannel,
  approvals: { actions: workerActions({ demo: true }), queue: approvalQueue },
  queue: chatQueue,
  model: WORKER_MODEL,
  limits: DEFAULT_TASK_LIMITS,
  window: WINDOW,
  logger,
  schedules: scheduleQueue,
  connectors: { open: secrets.open, connect: connectAny, grants: createRecordingGrantQueue() },
});
scheduleJobs = createScheduleJobs({
  database,
  queue: chatQueue,
  schedules: scheduleQueue,
  mailer,
  webOrigin: config.WEB_ORIGIN,
  logger,
});

// Skill builder (change add-skill-builder-ui D11): turns and trials run here with the fake
// model, after the request that queued them has committed. Claiming is atomic (busy token),
// so each job runs twice to ride out a slow commit.
const builderDeps = {
  database,
  gateway,
  workerModel: WORKER_MODEL,
  limits: DEFAULT_SKILL_BUILDER_LIMITS,
  logger,
};
const runBuilderTurn = createTurnJob(builderDeps);
const runBuilderTrial = createTrialJob({ ...builderDeps, taskLimits: DEFAULT_TASK_LIMITS });
const BUILDER_JOB_DELAYS_MS = [250, 1_500];
const skillBuilderQueue: SkillBuilderQueue = {
  send: async (job: SkillBuilderJob) => {
    for (const ms of BUILDER_JOB_DELAYS_MS) {
      setTimeout(() => {
        const run = job.kind === 'turn' ? runBuilderTurn(job) : runBuilderTrial(job);
        run.catch((error: unknown) => logger.error({ error }, 'e2e skill builder job failed'));
      }, ms);
    }
  },
};

// Chat channels (change add-channel-telegram-ui D7): fake Telegram / Zalo APIs; tokens become
// valid bots through POST /__e2e/bots, so no test reaches the real services.
const fakeTelegram = await startFakeTelegram();
const fakeZalo = await startFakeZalo();
const channelQueue = createRecordingChannelQueue();
const linkKey = deriveLinkKey(config.ENCRYPTION_KEY);
let nextTelegramUpdate = 1;

const platform = createPlatform({
  config,
  channels: {
    publicBaseUrl: 'https://e2e.invalid',
    telegramApiRoot: fakeTelegram.apiRoot,
    zaloApiBase: fakeZalo.apiBase,
    linkReplyGapMs: 0,
  },
  database,
  mailer,
  logger,
  ipRateLimit: false,
  signupLimit: { max: 1_000, windowMs: 60_000 },
  invitationLimit: { max: 1_000, windowMs: 60_000 },
  chatQueue,
  chatWindow: WINDOW,
  channelQueue,
  skillBuilderQueue,
  skillScriptQueue,
  workerModel: WORKER_MODEL,
  approvalQueue,
  demoActions: config.DEMO_ACTIONS,
  connectors: { connect: connectAny },
});
const listener = startChatListener({
  connectionString: config.DATABASE_URL,
  onEvent: (event) => platform.chat.hub.dispatch(event),
  onBuilderEvent: (event) => platform.chat.hub.dispatchBuilder(event),
  logger,
});
const app = buildApp({
  logger,
  checkDatabase: async () => listener.healthy(),
  platform,
});
/** SKILL.md of the approved v1 that /__e2e/skills-approved writes (task 5.2). */
const APPROVED_SKILL_MD = (name: string) =>
  [
    '---',
    `name: "${name}"`,
    'description: "Lập báo giá cho đại lý theo bảng giá. Dùng khi đại lý hỏi giá."',
    '---',
    '# Lập báo giá',
    '',
    '## Khi nào dùng',
    '',
    '- Đại lý hỏi giá một hay nhiều mã hàng.',
    '',
    '## Cần có',
    '',
    '- Bảng giá đại lý.',
    '',
    '## Các bước',
    '',
    '1. Đọc tin hỏi giá.',
    '2. Tra bảng giá.',
    '3. Soạn báo giá.',
    '',
    '## Không được làm',
    '',
    '- Không tự giảm giá.',
    '',
    '## Kết quả trả về',
    '',
    '- Bản nháp báo giá gửi cho người giao việc.',
    '',
  ].join('\n');

/** A skill with v1 approved and current, for the edit session e2e (task 5.2). */
app.post('/__e2e/skills-approved', async (request, reply) => {
  const body = (request.body ?? {}) as { companyId?: string; memberId?: string; name?: string };
  if (!body.companyId || !body.memberId || !body.name) {
    return reply.status(400).send({ error: 'companyId, memberId and name are required' });
  }
  const tenant = {
    companyId: body.companyId,
    companyName: 'e2e',
    departmentId: '',
    ownerMemberId: body.memberId,
  };
  const skillId = await addSkill(database, tenant, body.name);
  await addSkillVersion(database, tenant, skillId, {
    number: 1,
    description: 'Lập báo giá cho đại lý theo bảng giá. Dùng khi đại lý hỏi giá.',
    files: { 'SKILL.md': APPROVED_SKILL_MD(body.name) },
    approve: true,
  });
  return { skillId };
});

/** Adds `vnd` to a builder session's spend, to reach the cap without 20.000đ of turns (D11). */
app.post('/__e2e/skill-builder/spend', async (request, reply) => {
  const body = (request.body ?? {}) as { companyId?: string; sessionId?: string; vnd?: number };
  if (!body.companyId || !body.sessionId || typeof body.vnd !== 'number') {
    return reply.status(400).send({ error: 'companyId, sessionId and vnd are required' });
  }
  const { companyId, sessionId, vnd } = body;
  await withCompany(database, companyId, (tx) =>
    tx.execute(
      sql`update skill_builder_sessions set spent_vnd = spent_vnd + ${vnd} where id = ${sessionId}`,
    ),
  );
  return { ok: true };
});

/** Ends a builder session like the idle sweep does (D5, D11). */
app.post('/__e2e/skill-builder/expire', async (request, reply) => {
  const body = (request.body ?? {}) as { companyId?: string; sessionId?: string };
  if (!body.companyId || !body.sessionId) {
    return reply.status(400).send({ error: 'companyId and sessionId are required' });
  }
  const { companyId, sessionId } = body;
  await withCompany(database, companyId, (tx) =>
    tx.execute(
      sql`update skill_builder_sessions set last_active_at = now() - interval '3 hours' where id = ${sessionId}`,
    ),
  );
  // The sweep's own check: idle for 2 hours, then ended with reason `expired`.
  const ended = await withCompany(database, companyId, (tx) =>
    expireSession(tx, sessionId, new Date(Date.now() - SKILL_BUILDER_IDLE_MS)),
  );
  return { ok: true, ended };
});

app.get('/__e2e/emails', async (request) => {
  const to = (request.query as { to?: string }).to;
  return sent.filter((email) => email.to === to).map(({ subject, text }) => ({ subject, text }));
});

/** One monitor alert for a worker, as `createMonitorJobs` records it (task 5.1). */
app.post('/__e2e/worker-alerts', async (request, reply) => {
  const body = (request.body ?? {}) as {
    companyId?: string;
    workerId?: string;
    kind?: string;
    metrics?: Record<string, number>;
    day?: string;
  };
  if (!body.companyId || !body.workerId || !body.kind || !body.day) {
    return reply.status(400).send({ error: 'companyId, workerId, kind and day are required' });
  }
  const row = await withCompany(database, body.companyId, (tx) =>
    recordWorkerAlert(tx, {
      workerId: body.workerId as string,
      day: body.day as string,
      kind: body.kind as Parameters<typeof recordWorkerAlert>[1]['kind'],
      metrics: body.metrics ?? {},
    }),
  );
  return { id: row?.id ?? null };
});

/** A Task with one script run and its files, plus a stopped Task (change 15b task 4.5). */
app.post('/__e2e/tasks-with-script-run', async (request, reply) => {
  const body = (request.body ?? {}) as {
    companyId?: string;
    workerId?: string;
    requestedByMemberId?: string;
  };
  const { companyId, workerId, requestedByMemberId } = body;
  if (!companyId || !workerId || !requestedByMemberId) {
    return reply
      .status(400)
      .send({ error: 'companyId, workerId and requestedByMemberId are required' });
  }
  const tenant = {
    companyId,
    companyName: 'e2e',
    departmentId: '',
    ownerMemberId: requestedByMemberId,
  };
  const skillId = await addSkill(database, tenant, `phieu-giao-${Date.now()}`);
  const skillVersionId = await addSkillVersion(database, tenant, skillId, {
    number: 1,
    description: 'Lập phiếu giao hàng',
    files: { 'SKILL.md': '# Phiếu giao', 'scripts/tao_phieu.py': 'print("phieu")\n' },
    approve: true,
    scripts: true,
    scriptReviewed: true,
  });
  return withCompany(database, companyId, async (tx) => {
    const [stopped] = (
      await tx.execute(sql`insert into tasks (company_id, worker_id, source, status, stop_reason,
          requested_by_member_id, started_at, finished_at, steps, charge_vnd, created_at)
        values (${companyId}, ${workerId}, 'web', 'stopped', 'max_charge', ${requestedByMemberId},
          now() - interval '2 hours', now() - interval '2 hours' + interval '70 seconds', 12, 5000,
          now() - interval '2 hours')
        returning id`)
    ).rows as Array<{ id: string }>;
    const [task] = (
      await tx.execute(sql`insert into tasks (company_id, worker_id, source, status,
          requested_by_member_id, started_at, finished_at, steps, charge_vnd, skill_id, created_at)
        values (${companyId}, ${workerId}, 'telegram', 'succeeded', ${requestedByMemberId},
          now() - interval '34 seconds', now(), 7, 3110, ${skillId}, now() - interval '35 seconds')
        returning id`)
    ).rows as Array<{ id: string }>;
    const run = await insertSkillRun(tx, {
      skillId,
      skillVersionId,
      script: 'scripts/tao_phieu.py',
      workerId,
      taskId: String(task?.id),
    });
    await addSkillRunFile(tx, {
      runId: run.id,
      direction: 'in',
      filename: 'don-hang-DH-1042.xlsx',
      mediaType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      content: Buffer.from('PK\x03\x04e2e'),
    });
    const fileId = await addSkillRunFile(tx, {
      runId: run.id,
      direction: 'out',
      filename: 'phieu-DH-1042.pdf',
      mediaType: 'application/pdf',
      content: Buffer.from('%PDF-1.4\n% e2e\n'),
    });
    await finishSkillRun(tx, run.id, {
      status: 'succeeded',
      chargeMicroVnd: 1_260_000_000n,
      cleanupPending: false,
    });
    await tx.execute(
      sql`update skill_runs set started_at = ended_at - interval '18 seconds' where id = ${run.id}`,
    );
    return { taskId: task?.id, stoppedTaskId: stopped?.id, runId: run.id, fileId };
  });
});

/** Finished Tasks and one cost row at `at` (task 5.1); `workerId: null` is overhead. */
app.post('/__e2e/payroll', async (request, reply) => {
  const body = (request.body ?? {}) as {
    companyId?: string;
    workerId?: string | null;
    at?: string;
    chargeVnd?: number;
    succeeded?: number;
    failed?: number;
  };
  const at = new Date(body.at ?? '');
  if (!body.companyId || Number.isNaN(at.getTime())) {
    return reply.status(400).send({ error: 'companyId and at are required' });
  }
  const client = await database.pool.connect();
  try {
    await client.query('begin');
    await client.query("select set_config('app.company_id', $1, true)", [body.companyId]);
    if (body.chargeVnd) {
      await client.query(
        `insert into cost_entries (company_id, worker_id, provider, model, price_id, input_tokens,
           output_tokens, cache_read_tokens, cache_write_tokens, vnd_per_usd, multiplier_permille,
           real_cost_microvnd, charge_microvnd, created_at)
         select $1, $2, provider, model, id, 1, 1, 0, 0, 25400, 1300, 0,
                $3::bigint * 1000000, $4
           from model_prices limit 1`,
        [body.companyId, body.workerId ?? null, body.chargeVnd, at],
      );
    }
    if (body.workerId && body.succeeded) {
      await client.query(
        `insert into tasks (company_id, worker_id, source, status, finished_at)
         select $1, $2, 'schedule', 'succeeded', $4 from generate_series(1, $3)`,
        [body.companyId, body.workerId, body.succeeded, at],
      );
    }
    if (body.workerId && body.failed) {
      await client.query(
        `insert into tasks (company_id, worker_id, source, status, stop_reason, finished_at)
         select $1, $2, 'schedule', 'failed', 'error', $4 from generate_series(1, $3)`,
        [body.companyId, body.workerId, body.failed, at],
      );
    }
    await client.query('commit');
  } catch (error) {
    await client.query('rollback');
    throw error;
  } finally {
    client.release();
  }
  return { ok: true };
});

/** Makes `token` a valid bot on the fake Telegram or Zalo API (change 6b task 3.1). */
app.post('/__e2e/bots', async (request, reply) => {
  const body = (request.body ?? {}) as {
    kind?: 'telegram' | 'zalo';
    token?: string;
    username?: string;
    name?: string;
    privacy?: boolean;
  };
  if (!body.token || !body.username || !body.name) {
    return reply.status(400).send({ error: 'kind, token, username and name are required' });
  }
  if (body.kind === 'zalo') {
    fakeZalo.addBot(body.token, {
      id: `zbot-${body.username}`,
      accountName: body.username,
      displayName: body.name,
    });
  } else {
    fakeTelegram.addBot(body.token, {
      id: Number(body.token.split(':')[0]),
      username: body.username,
      firstName: body.name,
      canReadAllGroupMessages: body.privacy !== true,
    });
  }
  return { ok: true };
});

/** A Telegram group waiting for registration, as the webhook records it (task 3.1). */
app.post('/__e2e/telegram-group-pending', async (request, reply) => {
  const body = (request.body ?? {}) as { companyId?: string; workerId?: string; title?: string };
  if (!body.companyId || !body.workerId || !body.title) {
    return reply.status(400).send({ error: 'companyId, workerId and title are required' });
  }
  const client = await database.pool.connect();
  try {
    await client.query('begin');
    await client.query("select set_config('app.company_id', $1, true)", [body.companyId]);
    const { rows } = await client.query(
      `insert into chat_groups (company_id, worker_channel_id, external_chat_id, title, status)
       select company_id, id, '-100' || floor(random() * 1e9)::text, $3, 'pending'
         from worker_channels
        where company_id = $1 and worker_id = $2 and kind = 'telegram'
          and status <> 'disconnected'
       returning id`,
      [body.companyId, body.workerId, body.title],
    );
    await client.query('commit');
    return rows[0] ? { id: rows[0].id } : reply.status(404).send({ error: 'no telegram bot' });
  } catch (error) {
    await client.query('rollback');
    throw error;
  } finally {
    client.release();
  }
});

/**
 * A stranger messages the Telegram bot of `token`; returns the link code the bot shows
 * (change 6b task 5.1), read from the recorded `link_instructions` job like the runner would.
 */
app.post('/__e2e/link-code', async (request, reply) => {
  const body = (request.body ?? {}) as {
    token?: string;
    telegramId?: number;
    firstName?: string;
    username?: string;
  };
  const hook = fakeTelegram
    .callsOf('setWebhook')
    .filter((call) => call.token === body.token)
    .at(-1);
  if (!hook || !body.telegramId) {
    return reply.status(400).send({ error: 'a connected token and telegramId are required' });
  }
  channelQueue.jobs.length = 0;
  nextTelegramUpdate += 1;
  const from = {
    id: body.telegramId,
    is_bot: false,
    first_name: body.firstName ?? 'Lan',
    ...(body.username ? { username: body.username } : {}),
  };
  const res = await app.inject({
    method: 'POST',
    url: new URL(String(hook.payload.url)).pathname,
    headers: { 'x-telegram-bot-api-secret-token': String(hook.payload.secret_token) },
    payload: {
      update_id: nextTelegramUpdate,
      message: {
        message_id: nextTelegramUpdate,
        from,
        chat: { id: body.telegramId, type: 'private' },
        date: Math.floor(Date.now() / 1000),
        text: 'xin chào',
      },
    },
  });
  const job = channelQueue.jobs.find((j) => j.kind === 'link_instructions');
  if (job?.kind !== 'link_instructions' || !job.codeId) {
    return reply.status(409).send({ error: `no code made (webhook ${res.statusCode})` });
  }
  return { code: formatLinkCode(linkCodeFor(linkKey, job.codeId)) };
});

/** The runner's minute tick at a test-chosen time (task 7.1). */
app.post('/__e2e/schedules/tick', async (request, reply) => {
  const body = request.body as { at?: unknown } | null | undefined;
  const at = new Date(typeof body?.at === 'string' ? body.at : '');
  if (Number.isNaN(at.getTime()))
    return reply.status(400).send({ error: 'at must be an ISO time' });
  await scheduleJobs?.tick(at);
  return { ok: true };
});

/**
 * `demo:<email> [amount]` in the newest user message → the model calls `demo_send` once;
 * after the tool result is in the prompt it answers as usual.
 */
/** Default name of the e2e builder draft; `e2e:ten=<name>` in the story picks another. */
export const E2E_BUILDER_NAME = 'xac-nhan-don-dai-ly';
/** Questions of turn 1 when the story has `e2e:hoi-lai`. */
export const E2E_BUILDER_QUESTIONS = [
  'Chiết khấu theo gì: hạng đại lý, hay theo giá trị đơn?',
  'Tin xác nhận gửi luôn cho đại lý, hay chỉ soạn nháp cho bạn xem?',
] as const;

/**
 * The skill builder assistant (D11): `reply` tool calls. Turn 1 of a story with
 * `e2e:hoi-lai` asks two questions over a draft that misses its steps; any other turn writes
 * the full 5-section draft and two fake test data sets.
 */
function builderRoute(request: FakeRequest): FakeReply | null {
  if (!request.toolNames.includes('reply')) return null;
  const prompt = JSON.stringify(request.prompt);
  const name = /e2e:ten=([a-z0-9-]+)/.exec(prompt)?.[1] ?? E2E_BUILDER_NAME;
  const firstTurn = prompt.includes('Đây là lượt đầu tiên');
  const asking = firstTurn && prompt.includes('e2e:hoi-lai');
  const draft = {
    name,
    title: 'Xác nhận đơn hàng đại lý',
    description: 'Soạn tin xác nhận đơn đặt hàng cho đại lý. Dùng khi đại lý nhắn đặt hàng.',
    whenToUse: ['Đại lý nhắn đặt hàng: mã sản phẩm và số lượng.'],
    needs: ['Bảng giá và hạng đại lý.', 'Tồn kho: sheet "Tồn kho", chỉ đọc.'],
    steps: asking ? [] : ['Đọc đơn.', 'Kiểm tồn kho từng dòng.', 'Soạn tin xác nhận đơn.'],
    mustNot: ['Không tự gửi tin cho đại lý.'],
    output: ['Bản nháp tin nhắn xác nhận gửi cho người giao việc.'],
    missing: asking ? [{ section: 'steps', question: 'Các bước làm cụ thể là gì?' }] : [],
  };
  const testData = asking
    ? []
    : [
        {
          label: 'Đại lý Hồng Phát · hạng Vàng · Hà Nội',
          input: 'Em đặt 40 bình hoa men lam BH-12, giao Cầu Giấy nhé.',
          toolData: 'Tồn kho giả: BH-12 còn 25',
        },
        {
          label: 'Đại lý Minh Châu · hạng Thường · Nghệ An',
          input: 'Lấy cho chị 10 đĩa DT-03.',
          toolData: 'Tồn kho giả: DT-03 còn 100',
        },
      ];
  return {
    inputTokens: 1_000,
    outputTokens: 500,
    delayMs: 600,
    toolCalls: [
      {
        toolName: 'reply',
        input: {
          understood: asking
            ? 'Mình hiểu là: nhận đơn → kiểm tồn kho → soạn tin xác nhận. Còn 2 chỗ chưa rõ:'
            : 'Xong bản nháp, đủ 5 mục.',
          questions: asking ? [...E2E_BUILDER_QUESTIONS] : [],
          draft,
          testData,
        },
      },
    ],
  };
}

/** The trial worker's answer for the "Đại lý Hồng Phát" set (task 5.1). */
export const E2E_TRIAL_ANSWER =
  'Dạ, em xác nhận đơn: BH-12 còn 25 bình, giao trước 25 bình, 15 bình giao sau.';

/**
 * A trial of the builder (change add-skill-builder-ui task 5.1): a set whose input names
 * `BH-12` reads the stock sheet once (simulated by the trial), then answers.
 */
function trialRoute(request: FakeRequest): FakeReply | null {
  if (!request.toolNames.includes('sheets_read_range')) return null;
  const prompt = Array.isArray(request.prompt) ? (request.prompt as Array<{ role: string }>) : [];
  const lastUser = prompt.findLastIndex((message) => message.role === 'user');
  if (lastUser < 0 || !JSON.stringify(prompt[lastUser]).includes('BH-12')) return null;
  if (prompt.slice(lastUser).some((message) => message.role === 'tool')) {
    return { inputTokens: 300, outputTokens: 60, text: E2E_TRIAL_ANSWER };
  }
  return {
    inputTokens: 300,
    outputTokens: 40,
    toolCalls: [
      {
        toolName: 'sheets_read_range',
        input: { file: E2E_SHEETS.orders, sheet: 'Tồn kho', range: 'A1:C20' },
      },
    ],
  };
}

function demoSendRoute(request: FakeRequest): FakeReply | null {
  if (!request.toolNames.includes('demo_send')) return null;
  const prompt = Array.isArray(request.prompt) ? (request.prompt as Array<{ role: string }>) : [];
  const lastUser = prompt.findLastIndex((message) => message.role === 'user');
  if (lastUser < 0 || prompt.slice(lastUser).some((message) => message.role === 'tool')) {
    return null;
  }
  // The newest marker wins: earlier messages of the conversation can share this prompt.
  const match = [
    ...JSON.stringify(prompt[lastUser]).matchAll(/demo:(\S+@[^\s"\\<]+)(?:\s+(\d+))?/g),
  ].at(-1);
  if (!match) return null;
  return {
    inputTokens: 200,
    outputTokens: 40,
    toolCalls: [
      {
        toolName: 'demo_send',
        input: {
          to: match[1],
          subject: 'Báo giá bình hoa men lam',
          body: 'Chào anh,\nEm gửi anh báo giá bình hoa men lam đợt Tết.',
          ...(match[2] ? { amountVnd: Number(match[2]) } : {}),
        },
      },
    ],
  };
}

/**
 * `sheets:<file uuid> <range> <value>` in the newest user message → the model calls
 * `sheets_update_cells` on sheet "Tháng 12" once; then it answers as usual.
 */
function sheetsWriteRoute(request: FakeRequest): FakeReply | null {
  if (!request.toolNames.includes('sheets_update_cells')) return null;
  const prompt = Array.isArray(request.prompt) ? (request.prompt as Array<{ role: string }>) : [];
  const lastUser = prompt.findLastIndex((message) => message.role === 'user');
  if (lastUser < 0 || prompt.slice(lastUser).some((message) => message.role === 'tool')) {
    return null;
  }
  const match = [
    ...JSON.stringify(prompt[lastUser]).matchAll(
      /sheets:([0-9a-f-]{36})\s+([A-Z]+\d+)\s+([^"\\<]+)/g,
    ),
  ].at(-1);
  if (!match) return null;
  return {
    inputTokens: 200,
    outputTokens: 40,
    toolCalls: [
      {
        toolName: 'sheets_update_cells',
        input: {
          file: match[1],
          sheet: 'Tháng 12',
          range: match[2],
          values: [[(match[3] ?? '').trim()]],
        },
      },
    ],
  };
}

/**
 * `email:<filter uuid> <to> [reply:<message id>]` in the newest user message → the model calls
 * `email_send` once * (always an approval: D8); then it answers as usual.
 */
function emailSendRoute(request: FakeRequest): FakeReply | null {
  if (!request.toolNames.includes('email_send')) return null;
  const prompt = Array.isArray(request.prompt) ? (request.prompt as Array<{ role: string }>) : [];
  const lastUser = prompt.findLastIndex((message) => message.role === 'user');
  if (lastUser < 0 || prompt.slice(lastUser).some((message) => message.role === 'tool')) {
    return null;
  }
  const match = [
    ...JSON.stringify(prompt[lastUser]).matchAll(
      /email:([0-9a-f-]{36})\s+(\S+@[^\s"\\<]+)(?:\s+reply:(\d+-\d+))?/g,
    ),
  ].at(-1);
  if (!match) return null;
  return {
    inputTokens: 200,
    outputTokens: 40,
    toolCalls: [
      {
        toolName: 'email_send',
        input: {
          mailbox: match[1],
          to: [match[2]],
          subject: 'Báo giá bình hoa men lam',
          body: 'Chào anh,\nEm gửi anh báo giá bình hoa men lam đợt Tết.\nTrân trọng.',
          ...(match[3] ? { reply_to_message_id: match[3] } : {}),
        },
      },
    ],
  };
}

onShutdown(async () => {
  await app.close();
  await listener.close();
  await database.close();
  await fakeTelegram.close();
  await fakeZalo.close();
}, logger);

// Answers reach the page only through LISTEN: be ready before Playwright's first test.
for (let waited = 0; !listener.healthy() && waited < 10_000; waited += 50) {
  await new Promise((resolve) => setTimeout(resolve, 50));
}
await app.listen({ port: config.PORT, host: config.HOST });
logger.info({ port: (app.server.address() as AddressInfo).port }, 'started');
