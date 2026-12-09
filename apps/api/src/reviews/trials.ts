import {
  type Finding,
  inputsWithinLimits,
  SCRIPT_INPUT_MAX_BYTES,
  SCRIPT_INPUT_MAX_FILES,
  SCRIPT_REQUEST_MAX_CHARS,
  SCRIPT_TRIALS_PER_REVIEW,
} from '@dw/core';
import {
  addSkillRunFile,
  type CompanyTx,
  deleteTrialFile,
  insertSkillRun,
  putTrialFile,
  type ReviewRow,
  recordAudit,
  recordScriptView,
  requestStopSkillRun,
  skillRunById,
  trialFileContents,
  trialFilesOf,
  trialRunsOf,
  viewedScripts,
} from '@dw/db';
import type { SkillScriptQueue } from '@dw/db/queue';
import { checkFile, isScriptPath, mediaTypeOf } from '@dw/skills';
import { notFound, type Outcome, ok, rejected } from '../org/outcome.ts';
import { loadSkill, readFiles, versionFiles } from '../skills/store.ts';
import type { FreshActor } from '../workers/people.ts';
import { type LineDiff, lineDiff } from './line-diff.ts';
import { lineCount, scriptFilesOf, scriptRequired, scriptVersionOf } from './scripts.ts';
import { isDecider, visibleReview } from './service.ts';

/**
 * Script reading, fake files and trial runs of a `Review` (change add-skill-scripts D8).
 * Routes check `review.decide` for writes; reads follow "Ai xem Review".
 */

export interface TrialDeps {
  readonly queue: SkillScriptQueue;
  /** `WORKER_MODEL`: only Anthropic has a sandbox (0.2 #287). */
  readonly workerModel: { readonly provider: 'anthropic' | 'openai'; readonly id: string };
  /** Balance check (outside the transaction, like the gateway's). */
  readonly balance: (companyId: string) => Promise<number>;
}

/** Only Anthropic has a sandbox (0.2 #287); shown to the web as `trialAvailable` (15b D5). */
export function trialAvailable(deps: Pick<TrialDeps, 'workerModel'>): boolean {
  return deps.workerModel.provider === 'anthropic';
}

const notPending = () => rejected(409, 'not_pending');
const noConditions = () => rejected(409, 'no_script_conditions');

/** A visible review with scripts; `pending` and with script conditions when `writable`. */
async function scriptReview(
  tx: CompanyTx,
  actor: FreshActor,
  id: string,
  writable: boolean,
): Promise<Outcome<{ review: ReviewRow; versionId: string }>> {
  const review = await visibleReview(tx, actor, id);
  if (!review) return notFound;
  const version = await scriptVersionOf(tx, review);
  if (!version?.hasScripts) return writable ? noConditions() : notFound;
  if (writable) {
    if (review.status !== 'pending') return notPending();
    if (!scriptRequired(review, version)) return noConditions();
  }
  return ok({ review, versionId: version.id });
}

export async function listScripts(tx: CompanyTx, actor: FreshActor, id: string) {
  const found = await scriptReview(tx, actor, id, false);
  if (!found.ok) return found;
  const { review, versionId } = found.value;
  const rows = await scriptFilesOf(tx, versionId);
  const bodies = await readFiles(tx, rows);
  const viewed = new Set(await viewedScripts(tx, review.id, actor.memberId, review.scanRevision));
  return ok({
    scanRevision: review.scanRevision,
    files: rows.map((row, index) => ({
      path: row.path,
      lines: lineCount(new TextDecoder().decode(bodies[index]?.bytes)),
      size: row.size,
      viewedByMe: viewed.has(row.path),
    })),
  });
}

export interface ScriptFileBody {
  readonly path: string;
  readonly content: string;
  readonly lines: number;
  readonly flags: readonly { line: number; ruleId: Finding['ruleId']; severity: string }[];
  /** Against the version in use; null when there is none or it is this version. */
  readonly diff: (LineDiff & { readonly previousVersionId: string }) | null;
  readonly viewedByMe: boolean;
}

/** One script with its flags and diff; an Owner / Admin open is recorded (D8). */
export async function readScript(
  tx: CompanyTx,
  actor: FreshActor,
  id: string,
  path: string,
): Promise<Outcome<ScriptFileBody>> {
  if (!isScriptPath(path) || path.split('/').some((part) => part === '..' || part === '')) {
    return notFound;
  }
  const found = await scriptReview(tx, actor, id, false);
  if (!found.ok) return found;
  const { review, versionId } = found.value;
  const row = (await scriptFilesOf(tx, versionId)).find((file) => file.path === path);
  if (!row) return notFound;
  const [file] = await readFiles(tx, [row]);
  const content = new TextDecoder().decode(file?.bytes);
  const skill = review.skillId ? await loadSkill(tx, review.skillId) : null;
  const previousId = skill?.currentVersionId ?? null;
  let diff: ScriptFileBody['diff'] = null;
  if (previousId && previousId !== versionId) {
    const [old] = (await versionFiles(tx, previousId)).filter((item) => item.path === path);
    const before = old ? new TextDecoder().decode((await readFiles(tx, [old]))[0]?.bytes) : '';
    diff = { previousVersionId: previousId, ...lineDiff(before, content) };
  }
  const decider = isDecider(actor);
  if (decider) {
    await recordScriptView(tx, {
      reviewId: review.id,
      memberId: actor.memberId,
      path,
      scanRevision: review.scanRevision,
    });
  }
  return ok({
    path,
    content,
    lines: lineCount(content),
    flags: (review.findings ?? [])
      .filter((item) => item.path === path && typeof item.line === 'number')
      .map((item) => ({ line: item.line as number, ruleId: item.ruleId, severity: item.severity })),
    diff,
    viewedByMe: decider,
  });
}

const SAFE_NAME = /^[^/\\]{1,100}$/;

/** PUT …/trial-files/:filename — type and size like attached files, never `.py` (D6). */
export async function saveTrialFile(
  tx: CompanyTx,
  actor: FreshActor,
  id: string,
  filename: string,
  bytes: Uint8Array,
): Promise<Outcome<{ filename: string; size: number }>> {
  const found = await scriptReview(tx, actor, id, true);
  if (!found.ok) return found;
  const { review } = found.value;
  const mediaType = mediaTypeOf(filename);
  if (!SAFE_NAME.test(filename) || !mediaType || checkFile(filename, bytes) !== null) {
    return rejected(422, 'bad_trial_file');
  }
  const others = (await trialFilesOf(tx, review.id)).filter((file) => file.filename !== filename);
  if (!inputsWithinLimits([...others.map((file) => file.size), bytes.length])) {
    return rejected(422, 'trial_files_too_large', {
      maxFiles: SCRIPT_INPUT_MAX_FILES,
      maxBytes: SCRIPT_INPUT_MAX_BYTES,
    });
  }
  await putTrialFile(tx, {
    reviewId: review.id,
    filename,
    mediaType,
    content: Buffer.from(bytes),
    memberId: actor.memberId,
  });
  return ok({ filename, size: bytes.length });
}

export async function removeTrialFile(
  tx: CompanyTx,
  actor: FreshActor,
  id: string,
  filename: string,
): Promise<Outcome<null>> {
  const found = await scriptReview(tx, actor, id, true);
  if (!found.ok) return found;
  return (await deleteTrialFile(tx, found.value.review.id, filename)) ? ok(null) : notFound;
}

export interface TrialInput {
  readonly script: string;
  readonly request?: string | undefined;
  readonly inputs: readonly string[];
  readonly scanRevision: number;
}

/** POST …/trial-runs (D8): the checks in order, a `running` row, then the job (D9). */
export async function startTrial(
  tx: CompanyTx,
  actor: FreshActor,
  companyId: string,
  id: string,
  input: TrialInput,
  deps: TrialDeps,
): Promise<Outcome<{ id: string; status: 'running' }>> {
  const found = await scriptReview(tx, actor, id, true);
  if (!found.ok) return found;
  const { review, versionId } = found.value;
  if (input.scanRevision !== review.scanRevision) return rejected(409, 'review_changed');
  if (!trialAvailable(deps)) return rejected(409, 'sandbox_unavailable');
  const runs = await trialRunsOf(tx, review.id);
  if (runs.length >= SCRIPT_TRIALS_PER_REVIEW) return rejected(409, 'trial_limit');
  if (runs.some((run) => run.status === 'running')) return rejected(409, 'trial_running');
  if ((await deps.balance(companyId)) <= 0) return rejected(402, 'insufficient_credit');
  const scripts = (await scriptFilesOf(tx, versionId)).map((row) => row.path);
  if (!scripts.includes(input.script)) return rejected(422, 'script_not_found');
  const files = await trialFileContents(tx, review.id, input.inputs);
  if (files.length !== new Set(input.inputs).size) return rejected(422, 'trial_file_not_found');
  const request = input.request?.trim() || null;
  if (request && [...request].length > SCRIPT_REQUEST_MAX_CHARS) {
    return rejected(422, 'request_too_long');
  }
  if (!review.skillId) return noConditions();
  const run = await insertSkillRun(tx, {
    skillId: review.skillId,
    skillVersionId: versionId,
    script: input.script,
    reviewId: review.id,
    startedByMemberId: actor.memberId,
    scanRevision: review.scanRevision,
    request,
  });
  // Inputs in the order chosen: the run records exactly what was sent (D6).
  for (const name of input.inputs) {
    const file = files.find((item) => item.filename === name);
    if (!file) continue;
    await addSkillRunFile(tx, { runId: run.id, direction: 'in', ...file });
  }
  await recordAudit(tx, {
    actorMemberId: actor.memberId,
    action: 'review.trial_started',
    targetType: 'review',
    targetId: review.id,
    details: { runId: run.id, inputs: input.inputs.length },
  });
  await deps.queue.trial({ companyId, runId: run.id }, { tx });
  return ok({ id: run.id, status: 'running' });
}

/** POST …/trial-runs/:runId/stop — the job sees the flag within 2 seconds (D9). */
export async function stopTrial(
  tx: CompanyTx,
  actor: FreshActor,
  id: string,
  runId: string,
): Promise<Outcome<{ id: string; stopRequested: boolean }>> {
  const review = await visibleReview(tx, actor, id);
  if (!review) return notFound;
  const run = await skillRunById(tx, runId);
  if (!run || run.reviewId !== review.id) return notFound;
  if (run.status !== 'running') return rejected(409, 'not_running');
  await requestStopSkillRun(tx, run.id);
  return ok({ id: run.id, stopRequested: true });
}
