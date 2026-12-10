import { and, asc, eq, inArray, ne, sql } from 'drizzle-orm';
import { skillRuns, skills, tasks } from './schema/index.ts';
import { type SkillRunFileRow, skillRunFilesOf } from './skill-runs.ts';
import type { CompanyTx } from './tenancy.ts';

/**
 * A worker's task log, tab "Việc đã làm" (change add-skill-scripts-ui D6). Numbers and names
 * only: no message content, no script request, no `log_tail`. Three queries per page (tasks,
 * their script runs, the runs' files), never one per row. Runs inside `withCompany`.
 */

export const TASK_LOG_PAGE_SIZE = 20;

/** Position after the last row of a page: PostgreSQL's own text of `created_at`, plus id. */
export interface TaskLogCursor {
  readonly createdAt: string;
  readonly id: string;
}

export interface TaskLogRow {
  readonly id: string;
  readonly source: (typeof tasks.$inferSelect)['source'];
  readonly status: (typeof tasks.$inferSelect)['status'];
  readonly stopReason: string | null;
  readonly createdAt: Date;
  readonly startedAt: Date | null;
  readonly finishedAt: Date | null;
  readonly steps: number;
  readonly chargeVnd: number;
  readonly requestedByMemberId: string | null;
  readonly skillId: string | null;
  readonly skillName: string | null;
  /** Exact `created_at` text, so the cursor does not lose PostgreSQL's microseconds. */
  readonly cursorAt: string;
}

export interface TaskLogRun {
  readonly id: string;
  readonly taskId: string;
  readonly script: string;
  readonly skillName: string;
  readonly status: string;
  readonly errorCode: string | null;
  readonly startedAt: Date;
  readonly endedAt: Date | null;
  readonly chargeMicroVnd: bigint;
  readonly files: readonly SkillRunFileRow[];
}

export interface TaskLogPage {
  readonly tasks: readonly TaskLogRow[];
  readonly runs: readonly TaskLogRun[];
  readonly next: TaskLogCursor | null;
}

/** One page of the worker's Tasks that left `collecting`, newest first. */
export async function workerTaskLog(
  tx: CompanyTx,
  workerId: string,
  cursor: TaskLogCursor | null,
  limit: number = TASK_LOG_PAGE_SIZE,
): Promise<TaskLogPage> {
  const after = cursor
    ? sql`(${tasks.createdAt}, ${tasks.id}) < (${cursor.createdAt}::timestamptz, ${cursor.id}::uuid)`
    : undefined;
  const rows = await tx
    .select({
      id: tasks.id,
      source: tasks.source,
      status: tasks.status,
      stopReason: tasks.stopReason,
      createdAt: tasks.createdAt,
      startedAt: tasks.startedAt,
      finishedAt: tasks.finishedAt,
      steps: tasks.steps,
      chargeVnd: tasks.chargeVnd,
      requestedByMemberId: tasks.requestedByMemberId,
      skillId: tasks.skillId,
      skillName: skills.name,
      cursorAt: sql<string>`${tasks.createdAt}::text`,
    })
    .from(tasks)
    .leftJoin(skills, eq(skills.id, tasks.skillId))
    .where(and(eq(tasks.workerId, workerId), ne(tasks.status, 'collecting'), after))
    .orderBy(sql`${tasks.createdAt} DESC, ${tasks.id} DESC`)
    .limit(limit + 1);

  const page = rows.slice(0, limit);
  const last = page.at(-1);
  const next = rows.length > limit && last ? { createdAt: last.cursorAt, id: last.id } : null;
  return {
    tasks: page,
    runs: await runsOf(
      tx,
      page.map((row) => row.id),
    ),
    next,
  };
}

async function runsOf(tx: CompanyTx, taskIds: readonly string[]): Promise<TaskLogRun[]> {
  if (taskIds.length === 0) return [];
  const rows = await tx
    .select({
      id: skillRuns.id,
      taskId: skillRuns.taskId,
      script: skillRuns.script,
      skillName: skills.name,
      status: skillRuns.status,
      errorCode: skillRuns.errorCode,
      startedAt: skillRuns.startedAt,
      endedAt: skillRuns.endedAt,
      chargeMicroVnd: skillRuns.chargeMicroVnd,
    })
    .from(skillRuns)
    .innerJoin(skills, eq(skills.id, skillRuns.skillId))
    .where(inArray(skillRuns.taskId, [...taskIds]))
    .orderBy(asc(skillRuns.startedAt), asc(skillRuns.id));
  const files = await skillRunFilesOf(
    tx,
    rows.map((row) => row.id),
  );
  return rows.map((row) => ({
    ...row,
    taskId: row.taskId ?? '',
    files: files.filter((file) => file.runId === row.id),
  }));
}
