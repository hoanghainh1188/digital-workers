import { randomUUID } from 'node:crypto';
import { createWebChannel } from '@dw/channels';
import { DEFAULT_TASK_LIMITS } from '@dw/core';
import { addModelPrice } from '@dw/db/testing/fixtures';
import { createGateway } from '@dw/llm';
import { createFakeModels } from '@dw/llm/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
// Test-only bridge to the runner: the same handlers apps/runner/src/main.ts wires to pg-boss.
import { createTaskHandlers } from '../../runner/src/tasks.ts';
import { type Harness, makeApp, startHarness } from './support/harness.ts';
import { call, seedOrg } from './support/org.ts';
import { giveCredit } from './support/platform.ts';
import {
  addAccounting,
  detail,
  transition,
  type WorkerTenant,
  workerIn,
} from './support/workers.ts';

type RosterWorker = {
  id: string;
  name: string;
  avatarColor: number;
  departmentName: string;
  managerName: string | null;
  lastMessage: { content: string; role: string; createdAt: string } | null;
};
type Roster = { workers: RosterWorker[]; probationHints: Array<{ id: string; name: string }> };

/** Change 5b, tasks 1.1–1.3: what the web chat screens read from the API. */
describe('web chat screens: API additions (change 5b)', () => {
  let harness: Harness;
  let t: ReturnType<typeof makeApp>;
  let a: WorkerTenant;
  let b: WorkerTenant;

  beforeAll(async () => {
    harness = await startHarness();
    t = makeApp(harness);
    a = await addAccounting(t, harness, await seedOrg(t, harness, 'Gốm An Phú'));
    b = await addAccounting(t, harness, await seedOrg(t, harness, 'Công ty B'));
    await giveCredit(harness, a.companyId, 500_000);
    await giveCredit(harness, b.companyId, 500_000);
    await addModelPrice(harness.database);
  });

  afterAll(async () => {
    await t?.app.close();
    await harness?.stop();
  });

  const roster = async (cookie: string) =>
    (await call(t.app, 'GET', '/api/chat/workers', cookie)).json() as Roster;
  const open = async (cookie: string, workerId: string) =>
    (await call(t.app, 'POST', `/api/chat/workers/${workerId}/conversations`, cookie, {})).json()
      .id as string;
  const send = (cookie: string, conversationId: string, text: string) =>
    call(t.app, 'POST', `/api/chat/conversations/${conversationId}/messages`, cookie, {
      text,
      clientMessageId: randomUUID(),
    });
  const messages = async (cookie: string, conversationId: string) =>
    (await call(t.app, 'GET', `/api/chat/conversations/${conversationId}/messages`, cookie)).json()
      .messages as Array<{ role: string; noticeKind: string | null; content: string }>;
  const setTesters = async (workerId: string, memberIds: string[]) => {
    const res = await call(t.app, 'PUT', `/api/workers/${workerId}/testers`, a.owner.cookie, {
      memberIds,
    });
    if (res.statusCode !== 200) throw new Error(`testers: ${res.statusCode} ${res.body}`);
  };

  describe('GET /api/chat/workers (1.1)', () => {
    it('returns display fields and the caller’s own last message, newest first', async () => {
      const quiet = await workerIn(t, a, 'active', a.departmentId, 'Ánh · Quiet');
      const talked = await workerIn(t, a, 'active', a.departmentId, 'Zuong · Talked');
      // Member is only "assigned" to active workers through the tester list (#119).
      await setTesters(quiet, [a.member.memberId]);
      await setTesters(talked, [a.member.memberId]);
      const sent = await send(
        a.member.cookie,
        await open(a.member.cookie, talked),
        'Báo giá 100 bát',
      );
      expect(sent.statusCode).toBe(201);

      const list = (await roster(a.member.cookie)).workers;
      const ids = list.map((w) => w.id);
      expect(ids.indexOf(talked)).toBeLessThan(ids.indexOf(quiet));
      const row = list.find((w) => w.id === talked);
      expect(row).toMatchObject({
        name: 'Zuong · Talked',
        departmentName: 'Kinh doanh',
        lastMessage: { content: 'Báo giá 100 bát', role: 'user' },
      });
      expect(typeof row?.avatarColor).toBe('number');
      expect(list.find((w) => w.id === quiet)?.lastMessage).toBeNull();
    });

    it("never shows another person's last message (Owner vs Nhân viên)", async () => {
      const workerId = await workerIn(t, a, 'active');
      await setTesters(workerId, [a.member.memberId]);
      const sent = await send(
        a.member.cookie,
        await open(a.member.cookie, workerId),
        'Bí mật của Việt',
      );
      expect(sent.statusCode).toBe(201);
      const owners = await roster(a.owner.cookie);
      const row = owners.workers.find((w) => w.id === workerId);
      expect(row).toBeDefined();
      expect(row?.lastMessage).toBeNull();
      expect(JSON.stringify(owners)).not.toContain('Bí mật của Việt');
    });

    it('probation hints: Owner / Admin not on the list see them, others never', async () => {
      const workerId = await workerIn(t, a, 'probation', a.departmentId, 'Hint · Thử việc');
      await setTesters(workerId, [a.member.memberId]);
      expect((await roster(a.owner.cookie)).probationHints).toContainEqual({
        id: workerId,
        name: 'Hint · Thử việc',
      });
      expect((await roster(a.admin.cookie)).probationHints.map((h) => h.id)).toContain(workerId);
      expect((await roster(a.manager.cookie)).probationHints).toEqual([]);
      expect((await roster(a.member.cookie)).probationHints).toEqual([]);
      await setTesters(workerId, [a.member.memberId, a.owner.memberId]);
      expect((await roster(a.owner.cookie)).probationHints.map((h) => h.id)).not.toContain(
        workerId,
      );
    });

    it("company A never sees company B's workers, departments, last messages or hints", async () => {
      const secret = await workerIn(t, b, 'probation', b.departmentId, 'Bình · Công ty B');
      const active = await workerIn(t, b, 'active', b.departmentId, 'Bảo · Công ty B');
      await send(b.owner.cookie, await open(b.owner.cookie, active), 'Tin của công ty B');
      const seen = JSON.stringify(await roster(a.owner.cookie));
      expect(seen).not.toContain(secret);
      expect(seen).not.toContain(active);
      expect(seen).not.toContain('Công ty B');
      expect(seen).not.toContain('Tin của công ty B');
    });
  });

  describe('GET /api/workers/:id canChat (1.2)', () => {
    const canChat = async (cookie: string, id: string) =>
      (await detail(t.app, cookie, id)).json().canChat as boolean;

    it('probation: true only for people on the tester list, Owner included', async () => {
      const workerId = await workerIn(t, a, 'probation');
      await setTesters(workerId, [a.manager.memberId]);
      expect(await canChat(a.manager.cookie, workerId)).toBe(true);
      expect(await canChat(a.owner.cookie, workerId)).toBe(false);
      await setTesters(workerId, [a.manager.memberId, a.owner.memberId]);
      expect(await canChat(a.owner.cookie, workerId)).toBe(true);
    });

    it('draft and offboarded: always false', async () => {
      const draft = await workerIn(t, a, 'draft');
      expect(await canChat(a.owner.cookie, draft)).toBe(false);
      const gone = await workerIn(t, a, 'offboarded');
      expect(await canChat(a.owner.cookie, gone)).toBe(false);
    });

    it('active: by department or tester list; suspended still opens the chat', async () => {
      const sales = await workerIn(t, a, 'active');
      expect(await canChat(a.owner.cookie, sales)).toBe(true);
      expect(await canChat(a.manager.cookie, sales)).toBe(true);
      expect(await canChat(a.member.cookie, sales)).toBe(false);
      await setTesters(sales, [a.member.memberId]);
      expect(await canChat(a.member.cookie, sales)).toBe(true);
      const res = await transition(t.app, a.owner.cookie, sales, 'suspend', 'active', {});
      expect(res.statusCode).toBe(200);
      expect(await canChat(a.manager.cookie, sales)).toBe(true);
    });
  });

  describe('noticeKind (1.3)', () => {
    it('suspended worker → notice "warn"; the user message → null (GET and POST)', async () => {
      const workerId = await workerIn(t, a, 'suspended');
      const conversationId = await open(a.owner.cookie, workerId);
      const res = await send(a.owner.cookie, conversationId, 'Báo giá');
      expect(res.json().message.noticeKind).toBeNull();
      expect(res.json().notice.noticeKind).toBe('warn');
      expect((await messages(a.owner.cookie, conversationId)).map((m) => m.noticeKind)).toEqual([
        null,
        'warn',
      ]);
    });

    it('a user message carries its clientMessageId (GET and POST); a notice has none', async () => {
      const workerId = await workerIn(t, a, 'suspended');
      const conversationId = await open(a.owner.cookie, workerId);
      const clientMessageId = randomUUID();
      const res = await call(
        t.app,
        'POST',
        `/api/chat/conversations/${conversationId}/messages`,
        a.owner.cookie,
        { text: 'Có ai không', clientMessageId },
      );
      expect(res.json().message.clientMessageId).toBe(clientMessageId);
      expect(res.json().notice.clientMessageId).toBeNull();
      const list = (
        await call(
          t.app,
          'GET',
          `/api/chat/conversations/${conversationId}/messages`,
          a.owner.cookie,
        )
      ).json().messages as Array<{ clientMessageId: string | null }>;
      expect(list.map((m) => m.clientMessageId)).toEqual([clientMessageId, null]);
    });

    it('a Task stopped at the time limit → notice "stop"; worker / user → null', async () => {
      const workerId = await workerIn(t, a, 'active');
      const conversationId = await open(a.owner.cookie, workerId);
      const fake = createFakeModels({ text: 'x', inputTokens: 1, outputTokens: 1, delayMs: 5_000 });
      const silent = { info: () => {}, warn: () => {}, error: () => {} };
      const handlers = createTaskHandlers({
        database: harness.database,
        gateway: createGateway({
          database: harness.database,
          keys: { get: async () => 'k' },
          models: fake,
          logger: silent,
          maxRetries: 0,
        }),
        channel: createWebChannel(harness.database),
        queue: t.queue,
        model: { provider: 'anthropic', id: 'claude-sonnet-5-5' },
        limits: { ...DEFAULT_TASK_LIMITS, maxMs: 300 },
        window: { gapMs: 0, maxMs: 0, maxMessages: 20 },
        logger: silent,
      });
      t.queue.starts.length = 0;
      t.queue.runs.length = 0;
      expect((await send(a.owner.cookie, conversationId, 'Làm lâu')).statusCode).toBe(201);
      for (let round = 0; round < 10; round += 1) {
        const start = t.queue.starts.shift();
        if (start) await handlers.start(start.job);
        const run = t.queue.runs.shift();
        if (run) await handlers.run(run);
        if (!start && !run) break;
      }
      const list = await messages(a.owner.cookie, conversationId);
      expect(list.map((m) => [m.role, m.noticeKind])).toEqual([
        ['user', null],
        ['notice', 'stop'],
      ]);
    });
  });
});
