import { actorMay } from '@dw/core';
import {
  type CompanyTx,
  memberNames,
  type TaskLogCursor,
  type TaskLogPage,
  type TaskLogRow,
  type TaskLogRun,
  workerTaskLog,
} from '@dw/db';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  companyOutcome,
  denied,
  fieldError,
  notFound,
  type Outcome,
  ok,
  sendFailure,
} from '../org/outcome.ts';
import type { ZodTypeProvider } from '../plugins/zod.ts';
import { companyContext } from '../tenancy/index.ts';
import { type FreshActor, workerActor } from '../workers/people.ts';
import { loadWorker } from '../workers/store.ts';
import type { OrgRouteDeps } from './departments.ts';

/**
 * A worker's task log, tab "Việc đã làm" (change add-skill-scripts-ui D6, spec task-log).
 * Owner / Admin see every worker, a Manager their department's; anyone else gets 403 with
 * an AuditEvent, a worker of another company 404. No message content, no script request,
 * no `log_tail`: only numbers, names and file metadata.
 */

const idParams = z.object({ id: z.string() });
const pageQuery = z.object({ cursor: z.string().max(200).optional() });

const cursorShape = z.object({ c: z.string().min(1).max(64), i: z.uuid() });

export function encodeCursor(cursor: TaskLogCursor): string {
  return Buffer.from(JSON.stringify({ c: cursor.createdAt, i: cursor.id })).toString('base64url');
}

export function decodeCursor(text: string): TaskLogCursor | null {
  try {
    const parsed = cursorShape.safeParse(JSON.parse(Buffer.from(text, 'base64url').toString()));
    if (!parsed.success || Number.isNaN(Date.parse(parsed.data.c))) return null;
    return { createdAt: parsed.data.c, id: parsed.data.i };
  } catch {
    return null;
  }
}

function runView(run: TaskLogRun) {
  return {
    id: run.id,
    script: run.script,
    skillName: run.skillName,
    status: run.status,
    errorCode: run.errorCode,
    durationMs: run.endedAt ? Math.max(0, run.endedAt.getTime() - run.startedAt.getTime()) : null,
    chargeMicroVnd: run.chargeMicroVnd.toString(),
    files: run.files.map((file) => ({
      id: file.id,
      direction: file.direction,
      filename: file.filename,
      size: file.size,
      purged: file.purgedAt !== null,
    })),
  };
}

function taskView(
  task: TaskLogRow,
  runs: readonly TaskLogRun[],
  names: Readonly<Record<string, string>>,
) {
  const by = task.requestedByMemberId;
  return {
    id: task.id,
    source: task.source,
    status: task.status,
    stopReason: task.stopReason,
    createdAt: task.createdAt.toISOString(),
    startedAt: task.startedAt?.toISOString() ?? null,
    finishedAt: task.finishedAt?.toISOString() ?? null,
    steps: task.steps,
    chargeVnd: task.chargeVnd,
    requestedBy: by ? { id: by, name: names[by] ?? null } : null,
    skill: task.skillId ? { id: task.skillId, name: task.skillName } : null,
    scriptRuns: runs.filter((run) => run.taskId === task.id).map(runView),
  };
}

async function pageView(tx: CompanyTx, page: TaskLogPage) {
  const requesters = page.tasks.flatMap((task) =>
    task.requestedByMemberId ? [task.requestedByMemberId] : [],
  );
  const names = await memberNames(tx, [...new Set(requesters)]);
  return {
    tasks: page.tasks.map((task) => taskView(task, page.runs, names)),
    nextCursor: page.next ? encodeCursor(page.next) : null,
  };
}

async function taskLog(
  tx: CompanyTx,
  actor: FreshActor,
  workerId: string,
  cursorText: string | undefined,
): Promise<Outcome<Awaited<ReturnType<typeof pageView>>>> {
  const worker = await loadWorker(tx, workerId);
  if (!worker) return notFound;
  // Spec task-log: a Member or another department's Manager gets 403 + AuditEvent.
  if (!actorMay(actor, 'task.log.view', worker.departmentId)) return denied('FORBIDDEN');
  const cursor = cursorText === undefined ? null : decodeCursor(cursorText);
  if (cursorText !== undefined && !cursor) return fieldError('cursor', 'invalid cursor');
  return ok(await pageView(tx, await workerTaskLog(tx, worker.id, cursor)));
}

export function registerTaskLogRoutes(app: FastifyInstance, deps: OrgRouteDeps): void {
  const routes = app.withTypeProvider<ZodTypeProvider>();
  const { guards, database } = deps;

  routes.get(
    '/api/workers/:id/tasks',
    { preHandler: guards.requireCompany, schema: { params: idParams, querystring: pageQuery } },
    async (request, reply) => {
      const { member } = companyContext(request);
      const { id } = request.params;
      if (!z.uuid().safeParse(id).success) return guards.notFound(request, reply, 'worker', id);
      const outcome = await companyOutcome(database, member.companyId, async (tx) => {
        const actor = await workerActor(tx, member);
        return actor ? taskLog(tx, actor, id, request.query.cursor) : denied('FORBIDDEN');
      });
      if (!outcome.ok) return sendFailure(request, reply, deps, outcome, { type: 'worker', id });
      return reply.status(200).send(outcome.value);
    },
  );
}
