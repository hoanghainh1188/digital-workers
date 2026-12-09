import { type CompanyTx, skillRunFiles, skillRuns, tasks, workers } from '@dw/db';
import { and, eq } from '@dw/db/drizzle';
import { notFound, type Outcome, ok } from '../org/outcome.ts';
import { visibleReview } from '../reviews/service.ts';
import type { FreshActor } from '../workers/people.ts';

/**
 * GET /api/skill-runs/:id/files/:fileId (change add-skill-scripts D8). Who may download:
 * - a run inside a Task: the member who assigned it, Owner / Admin, the department manager
 *   of the worker's department;
 * - a trial run: whoever can see its Review.
 * Anyone else, and any id of another company (RLS), gets 404.
 */

/** Types the browser may be told as is; anything else is an opaque download. */
const PASS_THROUGH = new Set([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'text/csv',
]);

export function downloadType(mediaType: string): string {
  const base = mediaType.split(';')[0]?.trim().toLowerCase() ?? '';
  return PASS_THROUGH.has(base) ? base : 'application/octet-stream';
}

export type RunFile =
  | {
      readonly kind: 'file';
      readonly filename: string;
      readonly mediaType: string;
      readonly bytes: Uint8Array;
    }
  | { readonly kind: 'expired' };

async function mayDownload(
  tx: CompanyTx,
  actor: FreshActor,
  run: { taskId: string | null; workerId: string | null; reviewId: string | null },
): Promise<boolean> {
  if (run.reviewId) return (await visibleReview(tx, actor, run.reviewId)) !== null;
  if (actor.role === 'owner' || actor.role === 'admin') return true;
  if (run.taskId) {
    const [task] = await tx
      .select({ by: tasks.requestedByMemberId })
      .from(tasks)
      .where(eq(tasks.id, run.taskId));
    if (task?.by === actor.memberId) return true;
  }
  if (actor.role === 'manager' && run.workerId && actor.departmentId) {
    const [worker] = await tx
      .select({ departmentId: workers.departmentId })
      .from(workers)
      .where(eq(workers.id, run.workerId));
    return worker?.departmentId === actor.departmentId;
  }
  return false;
}

export async function runFile(
  tx: CompanyTx,
  actor: FreshActor,
  runId: string,
  fileId: string,
): Promise<Outcome<RunFile>> {
  const [row] = await tx
    .select({
      taskId: skillRuns.taskId,
      workerId: skillRuns.workerId,
      reviewId: skillRuns.reviewId,
      filename: skillRunFiles.filename,
      mediaType: skillRunFiles.mediaType,
      content: skillRunFiles.content,
      purgedAt: skillRunFiles.purgedAt,
    })
    .from(skillRunFiles)
    .innerJoin(skillRuns, eq(skillRuns.id, skillRunFiles.runId))
    .where(and(eq(skillRunFiles.id, fileId), eq(skillRunFiles.runId, runId)));
  if (!row || !(await mayDownload(tx, actor, row))) return notFound;
  if (row.purgedAt || !row.content) return ok({ kind: 'expired' });
  return ok({
    kind: 'file',
    filename: row.filename,
    mediaType: downloadType(row.mediaType),
    bytes: new Uint8Array(row.content),
  });
}
