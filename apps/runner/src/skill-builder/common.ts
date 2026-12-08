import { wrapData } from '@dw/core';
import {
  type CompanyTx,
  type Database,
  notifySkillBuilder,
  releaseSession,
  type SkillBuilderSession,
  sessionSourceFiles,
  spentToday,
  withCompany,
} from '@dw/db';
import type { Gateway } from '@dw/llm';
import { mediaTypeOf } from '@dw/skills';
import { truncateUtf8 } from '../runtime/skill-tools.ts';

/**
 * Shared parts of the skill builder jobs (change add-skill-builder-vi D4, D7, D12): the caps,
 * the session's files and the end of a job (release the token, tell the api).
 */

export type SkillBuilderLimits = {
  /** Per session, whole VND (D7): 20.000 by default. */
  readonly maxVnd: number;
  /** Trials per session (D7): 10 by default. */
  readonly maxTrials: number;
  /** Per member and Vietnam day, whole VND (0.2 #285): 100.000 by default. */
  readonly maxVndPerDay: number;
};

export const DEFAULT_SKILL_BUILDER_LIMITS: SkillBuilderLimits = {
  maxVnd: 20_000,
  maxTrials: 10,
  maxVndPerDay: 100_000,
};

export type ModelRef = { readonly provider: 'anthropic' | 'openai'; readonly id: string };

export type SkillBuilderLogger = {
  readonly info: (details: object, message: string) => void;
  readonly warn: (details: object, message: string) => void;
  readonly error: (details: object, message: string) => void;
};

export type SkillBuilderDeps = {
  readonly database: Database;
  readonly gateway: Gateway;
  /** `WORKER_MODEL`: the trial's model, and the assistant's when none is set (D8). */
  readonly workerModel: ModelRef;
  readonly limits: SkillBuilderLimits;
  readonly logger: SkillBuilderLogger;
  readonly now?: () => Date;
};

/** Error codes a turn or trial leaves in the session; apps/web shows them in Vietnamese. */
export type SkillBuilderErrorCode =
  | 'session_cap'
  | 'daily_cap'
  | 'trial_cap'
  | 'credit_exhausted'
  | 'reply_error'
  | 'model_error';

/** The cap reached before the next model call, or null (D7: checked before every call). */
export async function capReached(
  tx: CompanyTx,
  session: Pick<SkillBuilderSession, 'memberId'>,
  spentVnd: number,
  limits: SkillBuilderLimits,
  now: Date,
): Promise<SkillBuilderErrorCode | null> {
  if (spentVnd >= limits.maxVnd) return 'session_cap';
  if ((await spentToday(tx, session.memberId, now)) >= limits.maxVndPerDay) return 'daily_cap';
  return null;
}

/** Frees the session (if this token still holds it) and tells the api (D4). */
export async function finishJob(
  database: Database,
  job: { readonly companyId: string; readonly sessionId: string; readonly token: string },
  memberId: string,
  kind: 'turn' | 'trial',
  now: Date,
): Promise<void> {
  await withCompany(database, job.companyId, async (tx) => {
    await releaseSession(tx, { id: job.sessionId, token: job.token, now });
    await notifySkillBuilder(tx, {
      companyId: job.companyId,
      sessionId: job.sessionId,
      memberId,
      kind,
    });
  });
}

/** A text file of a session or of the edit session's base version. */
export type SourceFile = {
  readonly path: string;
  readonly size: number;
  readonly mediaType: string;
  readonly bytes: Buffer;
};

/** Attached files (no SKILL.md): the session's own, or the base version's for edits (D5). */
export async function attachedFiles(
  tx: CompanyTx,
  session: Pick<SkillBuilderSession, 'id' | 'mode' | 'baseVersionId'>,
): Promise<SourceFile[]> {
  const files = await sessionSourceFiles(tx, session);
  return files.map((file) => ({
    ...file,
    mediaType: file.mediaType ?? mediaTypeOf(file.path) ?? 'application/octet-stream',
  }));
}

export function isTextMedia(mediaType: string): boolean {
  const base = mediaType.split(';')[0]?.trim() ?? '';
  return (
    base.startsWith('text/') ||
    ['application/json', 'application/yaml', 'application/xml'].includes(base)
  );
}

/** wrapData accepts [a-z0-9:/._-] only: other characters of a path become '-'. */
export function sourceLabel(path: string): string {
  return path
    .toLowerCase()
    .replace(/[^a-z0-9/._-]/g, '-')
    .slice(0, 150);
}

/** Per file and per turn limits of attached text given to the assistant (D12). */
export const FILE_TEXT_MAX = 32 * 1024;
export const FILES_TEXT_MAX = 64 * 1024;

/**
 * Attached files as data for the assistant (D12): text files wrapped in `<data>` within 32 KB
 * each and 64 KB in all; other files by name and size only.
 */
export function filesAsData(files: readonly SourceFile[]): string[] {
  let budget = FILES_TEXT_MAX;
  return files.map((file) => {
    if (!isTextMedia(file.mediaType) || budget <= 0) {
      return wrapData(
        `file:${sourceLabel(file.path)}`,
        `(${file.path}, ${file.size} byte, không đọc nội dung)`,
      );
    }
    const { text, remainingBytes } = truncateUtf8(file.bytes, Math.min(FILE_TEXT_MAX, budget));
    budget -= Buffer.byteLength(text);
    const note = remainingBytes > 0 ? `\n(… còn ${remainingBytes} byte không đưa vào)` : '';
    return wrapData(`file:${sourceLabel(file.path)}`, `${file.path}\n${text}${note}`);
  });
}
