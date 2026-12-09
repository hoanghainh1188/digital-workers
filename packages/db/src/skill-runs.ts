import { createHash } from 'node:crypto';
import { and, asc, count, desc, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import type { Database } from './client.ts';
import {
  reviewScriptViews,
  reviewTrialFiles,
  type SkillRunStatus,
  skillRunFiles,
  skillRuns,
  skillVersions,
} from './schema/index.ts';
import type { CompanyTx } from './tenancy.ts';

/**
 * Skill script runs, their files, script views and trial files (change add-skill-scripts D6).
 * Every function runs inside `withCompany`, so RLS scopes it to one company.
 */

export type SkillRunRow = typeof skillRuns.$inferSelect;
export type SkillRunFileRow = Omit<typeof skillRunFiles.$inferSelect, 'content'>;

export interface NewSkillRun {
  readonly skillId: string;
  readonly skillVersionId: string;
  readonly script: string;
  /** Real run inside a Task. */
  readonly workerId?: string | null;
  readonly taskId?: string | null;
  /** Trial run inside a Review. */
  readonly reviewId?: string | null;
  readonly startedByMemberId?: string | null;
  readonly scanRevision?: number | null;
  readonly request?: string | null;
}

export async function insertSkillRun(tx: CompanyTx, input: NewSkillRun): Promise<SkillRunRow> {
  const [row] = await tx
    .insert(skillRuns)
    .values({
      companyId: sql`app.current_company_id()`,
      skillId: input.skillId,
      skillVersionId: input.skillVersionId,
      script: input.script,
      workerId: input.workerId ?? null,
      taskId: input.taskId ?? null,
      reviewId: input.reviewId ?? null,
      startedByMemberId: input.startedByMemberId ?? null,
      scanRevision: input.scanRevision ?? null,
      request: input.request ?? null,
    })
    .returning();
  if (!row) throw new Error('skill run insert returned nothing');
  return row;
}

export async function skillRunById(tx: CompanyTx, id: string): Promise<SkillRunRow | null> {
  const [row] = await tx.select().from(skillRuns).where(eq(skillRuns.id, id));
  return row ?? null;
}

/** Provider ids so far (skill, files): written before each step so cleanup can find them. */
/**
 * The job takes a run (D9): only a `running` row nobody took yet. Returns the row, or null when
 * the run ended (sweep, stop) or another delivery of the job took it first.
 */
export async function claimSkillRun(tx: CompanyTx, id: string): Promise<SkillRunRow | null> {
  const [row] = await tx
    .update(skillRuns)
    .set({ claimedAt: sql`now()` })
    .where(and(eq(skillRuns.id, id), eq(skillRuns.status, 'running'), isNull(skillRuns.claimedAt)))
    .returning();
  return row ?? null;
}

export async function setSkillRunProviderRefs(
  tx: CompanyTx,
  id: string,
  refs: Readonly<Record<string, unknown>>,
): Promise<void> {
  await tx.update(skillRuns).set({ providerRefs: refs }).where(eq(skillRuns.id, id));
}

export interface SkillRunEnd {
  readonly status: Exclude<SkillRunStatus, 'running'>;
  readonly errorCode?: string | null;
  readonly logTail?: string | null;
  readonly chargeMicroVnd: bigint;
  readonly cleanupPending: boolean;
}

/** Ends a running run; false when it had already ended (job retried, reaper ran first). */
export async function finishSkillRun(
  tx: CompanyTx,
  id: string,
  end: SkillRunEnd,
): Promise<boolean> {
  const rows = await tx
    .update(skillRuns)
    .set({
      status: end.status,
      errorCode: end.errorCode ?? null,
      logTail: end.logTail ?? null,
      chargeMicroVnd: end.chargeMicroVnd,
      cleanupPending: end.cleanupPending,
      endedAt: sql`now()`,
    })
    .where(and(eq(skillRuns.id, id), eq(skillRuns.status, 'running')))
    .returning({ id: skillRuns.id });
  return rows.length > 0;
}

export async function setCleanupPending(
  tx: CompanyTx,
  id: string,
  pending: boolean,
): Promise<void> {
  await tx.update(skillRuns).set({ cleanupPending: pending }).where(eq(skillRuns.id, id));
}

/** Stop button (D9): the job polls this flag. False when the run is not running. */
export async function requestStopSkillRun(tx: CompanyTx, id: string): Promise<boolean> {
  const rows = await tx
    .update(skillRuns)
    .set({ stopRequested: true })
    .where(and(eq(skillRuns.id, id), eq(skillRuns.status, 'running')))
    .returning({ id: skillRuns.id });
  return rows.length > 0;
}

export async function isStopRequested(tx: CompanyTx, id: string): Promise<boolean> {
  const [row] = await tx
    .select({ stop: skillRuns.stopRequested })
    .from(skillRuns)
    .where(eq(skillRuns.id, id));
  return row?.stop ?? false;
}

export interface NewSkillRunFile {
  readonly runId: string;
  readonly direction: 'in' | 'out';
  readonly filename: string;
  readonly mediaType: string;
  readonly content: Buffer;
}

export async function addSkillRunFile(tx: CompanyTx, file: NewSkillRunFile): Promise<string> {
  const [row] = await tx
    .insert(skillRunFiles)
    .values({
      companyId: sql`app.current_company_id()`,
      runId: file.runId,
      direction: file.direction,
      filename: file.filename,
      mediaType: file.mediaType,
      size: file.content.length,
      sha256: createHash('sha256').update(file.content).digest('hex'),
      content: file.content,
    })
    .returning({ id: skillRunFiles.id });
  if (!row) throw new Error('skill run file insert returned nothing');
  return row.id;
}

const fileColumns = {
  id: skillRunFiles.id,
  companyId: skillRunFiles.companyId,
  runId: skillRunFiles.runId,
  direction: skillRunFiles.direction,
  filename: skillRunFiles.filename,
  mediaType: skillRunFiles.mediaType,
  size: skillRunFiles.size,
  sha256: skillRunFiles.sha256,
  purgedAt: skillRunFiles.purgedAt,
  createdAt: skillRunFiles.createdAt,
};

export async function skillRunFilesOf(
  tx: CompanyTx,
  runIds: readonly string[],
): Promise<SkillRunFileRow[]> {
  if (runIds.length === 0) return [];
  return tx
    .select(fileColumns)
    .from(skillRunFiles)
    .where(inArray(skillRunFiles.runId, [...runIds]))
    .orderBy(asc(skillRunFiles.createdAt), asc(skillRunFiles.filename));
}

/** One file with its content; null when missing or purged. */
export async function skillRunFileContent(
  tx: CompanyTx,
  runId: string,
  fileId: string,
): Promise<(SkillRunFileRow & { readonly content: Buffer }) | null> {
  const [row] = await tx
    .select()
    .from(skillRunFiles)
    .where(and(eq(skillRunFiles.runId, runId), eq(skillRunFiles.id, fileId)));
  if (!row?.content) return null;
  return { ...row, content: row.content };
}

// ── Trials of a Review ───────────────────────────────────────────────────────

export async function trialRunsOf(tx: CompanyTx, reviewId: string): Promise<SkillRunRow[]> {
  return tx
    .select()
    .from(skillRuns)
    .where(eq(skillRuns.reviewId, reviewId))
    .orderBy(desc(skillRuns.startedAt));
}

/** Script runs of a Task so far, whatever their result (limit 3, D5). */
export async function taskScriptRunCount(tx: CompanyTx, taskId: string): Promise<number> {
  const [row] = await tx.select({ n: count() }).from(skillRuns).where(eq(skillRuns.taskId, taskId));
  return row?.n ?? 0;
}

export async function trialCount(tx: CompanyTx, reviewId: string): Promise<number> {
  const [row] = await tx
    .select({ n: count() })
    .from(skillRuns)
    .where(eq(skillRuns.reviewId, reviewId));
  return row?.n ?? 0;
}

/** The latest succeeded trial at this scan (D7), or null. */
export async function succeededTrialAt(
  tx: CompanyTx,
  reviewId: string,
  scanRevision: number,
): Promise<string | null> {
  const [row] = await tx
    .select({ id: skillRuns.id })
    .from(skillRuns)
    .where(
      and(
        eq(skillRuns.reviewId, reviewId),
        eq(skillRuns.scanRevision, scanRevision),
        eq(skillRuns.status, 'succeeded'),
      ),
    )
    .orderBy(desc(skillRuns.endedAt))
    .limit(1);
  return row?.id ?? null;
}

// ── Script views ─────────────────────────────────────────────────────────────

export async function recordScriptView(
  tx: CompanyTx,
  view: {
    readonly reviewId: string;
    readonly memberId: string;
    readonly path: string;
    readonly scanRevision: number;
  },
): Promise<void> {
  await tx
    .insert(reviewScriptViews)
    .values({ companyId: sql`app.current_company_id()`, ...view })
    .onConflictDoNothing();
}

/** Paths the member opened at this scan. */
export async function viewedScripts(
  tx: CompanyTx,
  reviewId: string,
  memberId: string,
  scanRevision: number,
): Promise<string[]> {
  const rows = await tx
    .select({ path: reviewScriptViews.path })
    .from(reviewScriptViews)
    .where(
      and(
        eq(reviewScriptViews.reviewId, reviewId),
        eq(reviewScriptViews.memberId, memberId),
        eq(reviewScriptViews.scanRevision, scanRevision),
      ),
    );
  return rows.map((row) => row.path);
}

// ── Trial files ──────────────────────────────────────────────────────────────

export interface TrialFileMeta {
  readonly filename: string;
  readonly mediaType: string;
  readonly size: number;
  readonly uploadedAt: Date;
}

export async function trialFilesOf(tx: CompanyTx, reviewId: string): Promise<TrialFileMeta[]> {
  return tx
    .select({
      filename: reviewTrialFiles.filename,
      mediaType: reviewTrialFiles.mediaType,
      size: reviewTrialFiles.size,
      uploadedAt: reviewTrialFiles.uploadedAt,
    })
    .from(reviewTrialFiles)
    .where(eq(reviewTrialFiles.reviewId, reviewId))
    .orderBy(asc(reviewTrialFiles.filename));
}

export async function trialFileContents(
  tx: CompanyTx,
  reviewId: string,
  filenames: readonly string[],
): Promise<{ filename: string; mediaType: string; content: Buffer }[]> {
  if (filenames.length === 0) return [];
  return tx
    .select({
      filename: reviewTrialFiles.filename,
      mediaType: reviewTrialFiles.mediaType,
      content: reviewTrialFiles.content,
    })
    .from(reviewTrialFiles)
    .where(
      and(
        eq(reviewTrialFiles.reviewId, reviewId),
        inArray(reviewTrialFiles.filename, [...filenames]),
      ),
    );
}

/** Insert or replace one fake file. */
export async function putTrialFile(
  tx: CompanyTx,
  file: {
    readonly reviewId: string;
    readonly filename: string;
    readonly mediaType: string;
    readonly content: Buffer;
    readonly memberId: string;
  },
): Promise<void> {
  const values = {
    mediaType: file.mediaType,
    size: file.content.length,
    content: file.content,
    uploadedByMemberId: file.memberId,
    uploadedAt: sql`now()`,
  };
  await tx
    .insert(reviewTrialFiles)
    .values({
      companyId: sql`app.current_company_id()`,
      reviewId: file.reviewId,
      filename: file.filename,
      ...values,
    })
    .onConflictDoUpdate({
      target: [reviewTrialFiles.companyId, reviewTrialFiles.reviewId, reviewTrialFiles.filename],
      set: values,
    });
}

export async function deleteTrialFile(
  tx: CompanyTx,
  reviewId: string,
  filename: string,
): Promise<boolean> {
  const rows = await tx
    .delete(reviewTrialFiles)
    .where(and(eq(reviewTrialFiles.reviewId, reviewId), eq(reviewTrialFiles.filename, filename)))
    .returning({ filename: reviewTrialFiles.filename });
  return rows.length > 0;
}

/**
 * On decision or "superseded" (D11): deletes the fake files and purges the content of every
 * file of the review's trial runs. The runs themselves stay as the record.
 */
export async function purgeReviewTrialData(tx: CompanyTx, reviewId: string): Promise<void> {
  await tx.delete(reviewTrialFiles).where(eq(reviewTrialFiles.reviewId, reviewId));
  await tx
    .update(skillRunFiles)
    .set({ content: null, purgedAt: sql`now()` })
    .where(
      and(
        isNotNull(skillRunFiles.content),
        inArray(
          skillRunFiles.runId,
          tx.select({ id: skillRuns.id }).from(skillRuns).where(eq(skillRuns.reviewId, reviewId)),
        ),
      ),
    );
}

/** The version passed a review with the script conditions (D7). */
export async function markScriptReviewed(
  tx: CompanyTx,
  versionId: string,
  reviewId: string,
): Promise<void> {
  await tx
    .update(skillVersions)
    .set({ scriptReviewedAt: sql`now()`, scriptReviewId: reviewId })
    .where(eq(skillVersions.id, versionId));
}

// ── Cross-company sweep (runner only) ────────────────────────────────────────

/**
 * Runs still 'running' whose job took them (or, never taken, were created) before `cutoff`,
 * every company: ids only (D9).
 */
export async function staleSkillRuns(
  database: Pick<Database, 'pool'>,
  cutoff: Date,
  limit = 100,
): Promise<{ companyId: string; runId: string }[]> {
  const { rows } = await database.pool.query<{ company_id: string; run_id: string }>(
    'select company_id, run_id from app.skill_runs_stale($1, $2)',
    [cutoff.toISOString(), limit],
  );
  return rows.map((row) => ({ companyId: row.company_id, runId: row.run_id }));
}

/** Ended runs whose provider clean-up failed, every company: ids only (D11). */
export async function cleanupPendingSkillRuns(
  database: Pick<Database, 'pool'>,
  limit = 100,
): Promise<{ companyId: string; runId: string }[]> {
  const { rows } = await database.pool.query<{ company_id: string; run_id: string }>(
    'select company_id, run_id from app.skill_runs_cleanup_pending($1)',
    [limit],
  );
  return rows.map((row) => ({ companyId: row.company_id, runId: row.run_id }));
}

/**
 * Output files of `taskId`'s script runs among `ids` (change add-skill-scripts D5): a link
 * the model writes is kept only for one of these. Another company's id is not visible (RLS).
 */
export async function taskOutputFiles(
  tx: CompanyTx,
  taskId: string,
  ids: readonly string[],
): Promise<Array<{ id: string; runId: string; filename: string }>> {
  if (ids.length === 0) return [];
  return tx
    .select({ id: skillRunFiles.id, runId: skillRunFiles.runId, filename: skillRunFiles.filename })
    .from(skillRunFiles)
    .innerJoin(skillRuns, eq(skillRuns.id, skillRunFiles.runId))
    .where(
      and(
        eq(skillRuns.taskId, taskId),
        eq(skillRunFiles.direction, 'out'),
        inArray(skillRunFiles.id, [...ids]),
      ),
    );
}

export interface ScriptRetentionBatch {
  readonly filesPurged: number;
  readonly trialFilesDeleted: number;
}

/** One batch of the nightly script-file clean-up (D11), across companies. */
export async function scriptRetentionBatch(
  database: Pick<Database, 'pool'>,
  batchLimit: number,
): Promise<ScriptRetentionBatch> {
  const { rows } = await database.pool.query<{
    files_purged: string;
    trial_files_deleted: string;
  }>('select * from app.skill_script_retention($1)', [batchLimit]);
  return {
    filesPurged: Number(rows[0]?.files_purged ?? 0),
    trialFilesDeleted: Number(rows[0]?.trial_files_deleted ?? 0),
  };
}
