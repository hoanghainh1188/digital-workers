import { SCRIPT_TRIALS_PER_REVIEW, type ScriptConditions } from '@dw/core';
import {
  type CompanyTx,
  markScriptReviewed,
  memberProfiles,
  purgeReviewTrialData,
  type ReviewRow,
  type SkillRunRow,
  skillRunFilesOf,
  succeededTrialAt,
  trialFilesOf,
  trialRunsOf,
  viewedScripts,
} from '@dw/db';
import { inArray } from '@dw/db/drizzle';
import { isScriptPath } from '@dw/skills';
import {
  type FileRow,
  loadSkill,
  readFiles,
  type VersionRow,
  versionById,
  versionFiles,
} from '../skills/store.ts';

/**
 * Script conditions of a `Review` (change add-skill-scripts D7, D11). The version is the one
 * reviewed (`skill_version`) or the one in use (`skill_assignment`); other kinds never have
 * script conditions.
 */

export async function scriptVersionOf(
  tx: CompanyTx,
  review: ReviewRow,
): Promise<VersionRow | null> {
  if (review.kind === 'skill_version') {
    return review.skillVersionId ? versionById(tx, review.skillVersionId) : null;
  }
  if (review.kind === 'skill_assignment' && review.skillId) {
    const skill = await loadSkill(tx, review.skillId);
    return skill?.currentVersionId ? versionById(tx, skill.currentVersionId) : null;
  }
  return null;
}

/** `skill_version` with scripts, or an assignment whose version is not script-reviewed yet. */
export function scriptRequired(review: ReviewRow, version: VersionRow | null): boolean {
  if (!version?.hasScripts) return false;
  if (review.kind === 'skill_version') return true;
  return review.kind === 'skill_assignment' && version.scriptReviewedAt === null;
}

export async function scriptFilesOf(tx: CompanyTx, versionId: string): Promise<FileRow[]> {
  return (await versionFiles(tx, versionId)).filter((row) => isScriptPath(row.path));
}

export interface ReviewScriptFacts {
  readonly version: VersionRow;
  readonly conditions: ScriptConditions;
  /** The succeeded trial at the current scan, recorded with the approval. */
  readonly trialRunId: string | null;
}

/** Facts for `checkApproval`; null when the review has no script conditions. */
export async function scriptFacts(
  tx: CompanyTx,
  review: ReviewRow,
  approverMemberId: string,
): Promise<ReviewScriptFacts | null> {
  const version = await scriptVersionOf(tx, review);
  if (!version || !scriptRequired(review, version)) return null;
  const files = (await scriptFilesOf(tx, version.id)).map((row) => row.path);
  const trialRunId = await succeededTrialAt(tx, review.id, review.scanRevision);
  return {
    version,
    trialRunId,
    conditions: {
      required: true,
      files,
      viewedByApprover: await viewedScripts(tx, review.id, approverMemberId, review.scanRevision),
      succeededTrial: trialRunId !== null,
    },
  };
}

/** Approval with script conditions (D7): mark the version and drop the trial data (D11). */
export async function onScriptApproved(
  tx: CompanyTx,
  review: ReviewRow,
  facts: ReviewScriptFacts,
): Promise<void> {
  await markScriptReviewed(tx, facts.version.id, review.id);
  await purgeReviewTrialData(tx, review.id);
}

export interface ScriptFileView {
  readonly path: string;
  readonly lines: number;
  readonly size: number;
  readonly viewedByMe: boolean;
}

export interface TrialRunView {
  readonly id: string;
  readonly script: string;
  readonly status: SkillRunRow['status'];
  readonly errorCode: string | null;
  readonly startedBy: { readonly id: string; readonly name: string | null } | null;
  readonly startedAt: string;
  readonly endedAt: string | null;
  readonly durationMs: number | null;
  /** Σ sale price in micro-đồng (string: BigInt). */
  readonly chargeMicroVnd: string;
  readonly logTail: string | null;
  /** Counts for "đã chạy thử xong" at the current scan. */
  readonly countsNow: boolean;
  readonly outputs: readonly {
    readonly id: string;
    readonly filename: string;
    readonly size: number;
    readonly purged: boolean;
  }[];
}

export interface ScriptSection {
  readonly required: boolean;
  readonly files: readonly ScriptFileView[];
  readonly trialRuns: readonly TrialRunView[];
  readonly trialFiles: readonly { readonly filename: string; readonly size: number }[];
  readonly trialsLeft: number;
  /** The trial model can run the sandbox (add-skill-scripts-ui D5); no model name is given. */
  readonly trialAvailable: boolean;
}

export function lineCount(text: string): number {
  if (text === '') return 0;
  return text.split('\n').length - (text.endsWith('\n') ? 1 : 0);
}

async function memberNames(
  tx: CompanyTx,
  ids: readonly string[],
): Promise<Map<string, string | null>> {
  if (ids.length === 0) return new Map();
  const rows = await tx
    .select({ id: memberProfiles.id, name: memberProfiles.name })
    .from(memberProfiles)
    .where(inArray(memberProfiles.id, [...ids]));
  return new Map(rows.map((row) => [row.id, row.name]));
}

/** The script part of the review detail (spec reviews "Dữ liệu hiển thị"); null = none. */
export async function scriptSection(
  tx: CompanyTx,
  review: ReviewRow,
  memberId: string,
  trialAvailable: boolean,
): Promise<ScriptSection | null> {
  const version = await scriptVersionOf(tx, review);
  if (!version?.hasScripts) return null;
  const rows = await scriptFilesOf(tx, version.id);
  const bodies = await readFiles(tx, rows);
  const viewed = new Set(await viewedScripts(tx, review.id, memberId, review.scanRevision));
  const runs = await trialRunsOf(tx, review.id);
  const outputs = await skillRunFilesOf(
    tx,
    runs.map((run) => run.id),
  );
  const names = await memberNames(tx, [
    ...new Set(runs.flatMap((run) => (run.startedByMemberId ? [run.startedByMemberId] : []))),
  ]);
  return {
    required: scriptRequired(review, version),
    files: rows.map((row, index) => ({
      path: row.path,
      lines: lineCount(new TextDecoder().decode(bodies[index]?.bytes)),
      size: row.size,
      viewedByMe: viewed.has(row.path),
    })),
    trialRuns: runs.map((run) => ({
      id: run.id,
      script: run.script,
      status: run.status,
      errorCode: run.errorCode,
      startedBy: run.startedByMemberId
        ? { id: run.startedByMemberId, name: names.get(run.startedByMemberId) ?? null }
        : null,
      startedAt: run.startedAt.toISOString(),
      endedAt: run.endedAt?.toISOString() ?? null,
      durationMs: run.endedAt ? run.endedAt.getTime() - run.startedAt.getTime() : null,
      chargeMicroVnd: run.chargeMicroVnd.toString(),
      logTail: run.logTail,
      countsNow: run.status === 'succeeded' && run.scanRevision === review.scanRevision,
      outputs: outputs
        .filter((file) => file.runId === run.id && file.direction === 'out')
        .map((file) => ({
          id: file.id,
          filename: file.filename,
          size: file.size,
          purged: file.purgedAt !== null,
        })),
    })),
    trialFiles: (await trialFilesOf(tx, review.id)).map((file) => ({
      filename: file.filename,
      size: file.size,
    })),
    trialsLeft: Math.max(0, SCRIPT_TRIALS_PER_REVIEW - runs.length),
    trialAvailable,
  };
}
