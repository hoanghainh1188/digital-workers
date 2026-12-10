import type { ApprovalMissing, RuleId, Severity } from '@dw/core/review';
import {
  inputsWithinLimits,
  SCRIPT_INPUT_MAX_BYTES,
  SCRIPT_INPUT_MAX_FILES,
  SCRIPT_REQUEST_MAX_CHARS,
  SCRIPT_RUN_MAX_MS,
} from '@dw/core/skills';
import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query';
import type { MessageKey } from '../i18n/vi.ts';
import { ApiError, api } from './api.ts';

/**
 * Script part of the review screen (change add-skill-scripts-ui, design D1–D5). Shapes mirror
 * apps/api/src/reviews/scripts.ts (`ScriptSection`) and trials.ts (`ScriptFileBody`). The API
 * decides every condition; the helpers here only mirror its data so the page can explain.
 */

export type SkillRunStatus =
  | 'running'
  | 'succeeded'
  | 'timed_out'
  | 'stopped'
  | 'output_too_large'
  | 'failed';

export interface ScriptFileView {
  readonly path: string;
  readonly lines: number;
  readonly size: number;
  readonly viewedByMe: boolean;
}

export interface RunOutput {
  readonly id: string;
  readonly filename: string;
  readonly size: number;
  readonly purged: boolean;
}

export interface TrialRun {
  readonly id: string;
  readonly script: string;
  readonly status: SkillRunStatus;
  readonly errorCode: string | null;
  readonly startedBy: { readonly id: string; readonly name: string | null } | null;
  readonly startedAt: string;
  readonly endedAt: string | null;
  readonly durationMs: number | null;
  /** Micro-đồng as a BigInt string. */
  readonly chargeMicroVnd: string;
  readonly logTail: string | null;
  readonly countsNow: boolean;
  readonly outputs: readonly RunOutput[];
}

export interface TrialFile {
  readonly filename: string;
  readonly size: number;
}

export interface ScriptSection {
  readonly required: boolean;
  readonly files: readonly ScriptFileView[];
  readonly trialRuns: readonly TrialRun[];
  readonly trialFiles: readonly TrialFile[];
  readonly trialsLeft: number;
  readonly trialAvailable: boolean;
}

export interface ScriptDiffLine {
  readonly op: 'same' | 'add' | 'del';
  readonly text: string;
  readonly line: number | null;
}

export interface ScriptFileBody {
  readonly path: string;
  readonly content: string;
  readonly lines: number;
  readonly flags: readonly { line: number; ruleId: RuleId; severity: Severity }[];
  readonly diff: {
    readonly previousVersionId: string;
    readonly added: number;
    readonly removed: number;
    readonly lines: readonly ScriptDiffLine[];
  } | null;
  readonly viewedByMe: boolean;
}

/* ---------- polling (D1) ---------- */

export const TRIAL_POLL_MS = 2_000;

export function hasRunningTrial(script: ScriptSection | null | undefined): boolean {
  return script?.trialRuns.some((run) => run.status === 'running') ?? false;
}

/** `refetchInterval` of the review detail: every 2 s while a trial runs, else off. */
export function trialPollInterval(script: ScriptSection | null | undefined): number | false {
  return hasRunningTrial(script) ? TRIAL_POLL_MS : false;
}

/* ---------- queries and mutations ---------- */

const reviewPath = (id: string) => `/api/reviews/${encodeURIComponent(id)}`;

/** Path segments encoded one by one: `scripts/a b.py` → `scripts/a%20b.py`. */
export function scriptFilePath(reviewId: string, path: string): string {
  return `${reviewPath(reviewId)}/scripts/${path.split('/').map(encodeURIComponent).join('/')}`;
}

export const scriptFileQuery = (reviewId: string, scanRevision: number, path: string) =>
  queryOptions({
    // Outside the ['reviews'] prefix on purpose: a GET records a viewed mark for the review's
    // current scan, so it runs only when the reader opens the file — never from a broad
    // refetch, e.g. after a decide 409 when the scan has changed under an open file.
    queryKey: ['review-script', reviewId, scanRevision, path],
    queryFn: () => api<ScriptFileBody>(scriptFilePath(reviewId, path)),
    staleTime: Number.POSITIVE_INFINITY,
  });

function useInvalidateDetail(reviewId: string) {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: ['reviews', 'detail', reviewId] });
}

/** PUT with the raw bytes (the API reads `application/octet-stream`). */
async function putRaw(path: string, body: Blob): Promise<TrialFile> {
  const response = await fetch(path, {
    method: 'PUT',
    credentials: 'same-origin',
    headers: { 'content-type': 'application/octet-stream' },
    body,
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    const error = payload?.error ?? {};
    throw new ApiError(response.status, String(error.code ?? 'UNKNOWN'), error.details ?? []);
  }
  return payload as TrialFile;
}

const trialFilePath = (reviewId: string, filename: string) =>
  `${reviewPath(reviewId)}/trial-files/${encodeURIComponent(filename)}`;

export function useUploadTrialFile(reviewId: string) {
  const invalidate = useInvalidateDetail(reviewId);
  return useMutation({
    mutationFn: (file: File) => putRaw(trialFilePath(reviewId, file.name), file),
    onSettled: invalidate,
  });
}

export function useDeleteTrialFile(reviewId: string) {
  const invalidate = useInvalidateDetail(reviewId);
  return useMutation({
    mutationFn: (filename: string) =>
      api<null>(trialFilePath(reviewId, filename), { method: 'DELETE' }),
    onSettled: invalidate,
  });
}

export interface TrialRequest {
  readonly script: string;
  readonly request?: string;
  readonly inputs: readonly string[];
  readonly scanRevision: number;
}

/** After the 202 the detail reloads at once, so the 2-second polling starts (D3). */
export function useStartTrial(reviewId: string) {
  const invalidate = useInvalidateDetail(reviewId);
  return useMutation({
    mutationFn: (body: TrialRequest) =>
      api<{ id: string; status: 'running' }>(`${reviewPath(reviewId)}/trial-runs`, {
        method: 'POST',
        body,
      }),
    onSettled: invalidate,
  });
}

export function useStopTrial(reviewId: string) {
  const invalidate = useInvalidateDetail(reviewId);
  return useMutation({
    mutationFn: (runId: string) =>
      api<{ id: string; stopRequested: boolean }>(
        `${reviewPath(reviewId)}/trial-runs/${encodeURIComponent(runId)}/stop`,
        { method: 'POST' },
      ),
    onSettled: invalidate,
  });
}

/* ---------- errors (D3) ---------- */

export const TRIAL_ERROR_KEYS = {
  review_changed: 'reviews.trial.error.review_changed',
  sandbox_unavailable: 'reviews.trial.error.sandbox_unavailable',
  trial_limit: 'reviews.trial.error.trial_limit',
  trial_running: 'reviews.trial.error.trial_running',
  insufficient_credit: 'reviews.trial.error.insufficient_credit',
  bad_trial_file: 'reviews.trial.error.bad_trial_file',
  trial_files_too_large: 'reviews.trial.error.trial_files_too_large',
  request_too_long: 'reviews.trial.error.request_too_long',
  script_not_found: 'reviews.trial.error.script_not_found',
  trial_file_not_found: 'reviews.trial.error.trial_file_not_found',
  not_pending: 'reviews.trial.error.not_pending',
  no_script_conditions: 'reviews.trial.error.no_script_conditions',
} as const satisfies Readonly<Record<string, MessageKey>>;

export type TrialErrorCode = keyof typeof TRIAL_ERROR_KEYS;

/** Codes after which the page reloads the detail (the review or its data changed). */
const RELOAD_CODES: ReadonlySet<string> = new Set([
  'review_changed',
  'trial_running',
  'script_not_found',
  'trial_file_not_found',
  'not_pending',
  'no_script_conditions',
  'not_running',
]);

export function trialErrorCode(error: unknown): string | null {
  return error instanceof ApiError ? error.code : null;
}

/** The sentence for a trial / fake-file error; an unknown code gets the generic one. */
export function trialErrorKey(error: unknown): MessageKey {
  const code = trialErrorCode(error);
  return code && Object.hasOwn(TRIAL_ERROR_KEYS, code)
    ? TRIAL_ERROR_KEYS[code as TrialErrorCode]
    : 'reviews.trial.error.generic';
}

export function reloadsDetail(error: unknown): boolean {
  return RELOAD_CODES.has(trialErrorCode(error) ?? '');
}

/* ---------- run status (D3: one translator for trials and the task log) ---------- */

/**
 * Vietnamese label of a run's `status` + `errorCode`, shared with the "Việc đã làm" tab.
 * `hasLog: false` (the task log shows no log) drops "(xem log)" from the tool-error label.
 */
export function runStatusKey(
  status: SkillRunStatus,
  errorCode: string | null,
  { hasLog = true }: { readonly hasLog?: boolean } = {},
): MessageKey {
  switch (status) {
    case 'running':
      return 'reviews.run.status.running';
    case 'succeeded':
      if (errorCode === 'execution_time_exceeded') {
        return 'reviews.run.status.succeededTimeExceeded';
      }
      if (errorCode === 'tool_error') {
        return hasLog
          ? 'reviews.run.status.succeededToolError'
          : 'reviews.run.status.succeededToolErrorNoLog';
      }
      return 'reviews.run.status.succeeded';
    case 'timed_out':
      return 'reviews.run.status.timedOut';
    case 'stopped':
      return 'reviews.run.status.stopped';
    case 'output_too_large':
      return 'reviews.run.status.outputTooLarge';
    case 'failed':
      return errorCode === 'interrupted'
        ? 'reviews.run.status.interrupted'
        : 'reviews.run.status.failed';
  }
}

/** Tone of a run status for colour: ok / bad / run. */
export function runTone(
  status: SkillRunStatus,
  errorCode: string | null,
): 'ok' | 'warn' | 'bad' | 'run' {
  if (status === 'running') return 'run';
  if (status === 'succeeded') return errorCode ? 'warn' : 'ok';
  return 'bad';
}

/* ---------- conditions (D2, spec "Duyệt đầy đủ trên web") ---------- */

export interface ScriptConditionState {
  readonly unviewed: readonly string[];
  readonly trialDone: boolean;
  readonly missing: readonly ApprovalMissing[];
}

/** The two script conditions, read only from `viewedByMe` and `countsNow` of the API. */
export function scriptConditions(script: ScriptSection | null | undefined): ScriptConditionState {
  if (!script?.required) return { unviewed: [], trialDone: true, missing: [] };
  const unviewed = script.files.filter((file) => !file.viewedByMe).map((file) => file.path);
  const trialDone = script.trialRuns.some((run) => run.countsNow);
  const missing: ApprovalMissing[] = [];
  if (unviewed.length > 0) missing.push('scripts_viewed');
  if (!trialDone) missing.push('trial_run');
  return { unviewed, trialDone, missing };
}

/* ---------- trial form (spec "Bắt đầu chạy thử trên web", "File giả trên web") ---------- */

export type TrialBlock = 'unavailable' | 'running' | 'limit' | 'tooLong';

export function requestLength(text: string): number {
  return [...text.trim()].length;
}

/** Why "Chạy thử" is off, in the order the page explains it; null = on. */
export function trialBlock(script: ScriptSection, request: string): TrialBlock | null {
  if (!script.trialAvailable) return 'unavailable';
  if (hasRunningTrial(script)) return 'running';
  if (script.trialsLeft <= 0) return 'limit';
  if (requestLength(request) > SCRIPT_REQUEST_MAX_CHARS) return 'tooLong';
  return null;
}

export type FakeFileProblem = 'python' | 'tooMany' | 'tooLarge';

/**
 * The checks the page makes before uploading (D3): `.py`, the number of files and the total
 * size. Other file types are the API's call. A file with an existing name replaces it.
 */
export function fakeFileProblem(
  existing: readonly TrialFile[],
  file: { readonly name: string; readonly size: number },
): FakeFileProblem | null {
  if (/\.py$/i.test(file.name.trim())) return 'python';
  const others = existing.filter((item) => item.filename !== file.name);
  if (others.length + 1 > SCRIPT_INPUT_MAX_FILES) return 'tooMany';
  if (!inputsWithinLimits([...others.map((item) => item.size), file.size])) return 'tooLarge';
  return null;
}

/**
 * Pick one fake file: checks the web can do first (`.py`, count, total size) and only then
 * calls `upload`, so a file the web already refuses never reaches the API. Other types are
 * the API's call (422 `bad_trial_file`).
 */
export function pickFakeFile<F extends { readonly name: string; readonly size: number }>(
  existing: readonly TrialFile[],
  file: F,
  upload: (file: F) => void,
): FakeFileProblem | null {
  const problem = fakeFileProblem(existing, file);
  if (!problem) upload(file);
  return problem;
}

export const FAKE_FILE_LIMITS = {
  files: SCRIPT_INPUT_MAX_FILES,
  mb: SCRIPT_INPUT_MAX_BYTES / (1024 * 1024),
} as const;

/* ---------- time and size ---------- */

/** 42_000 → "0:42"; capped at the 2-minute limit. */
export function formatClock(ms: number): string {
  const seconds = Math.floor(Math.min(Math.max(ms, 0), SCRIPT_RUN_MAX_MS) / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

/** 18_400 → "18,4". */
export function formatSeconds(ms: number): string {
  return new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 1 }).format(ms / 1000);
}

/** 12_288 → "12 KB"; 3_200 → "3,1 KB"; 2_097_152 → "2 MB". */
export function formatSize(bytes: number): string {
  const format = (value: number) =>
    new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 1 }).format(value);
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${format(bytes / 1024)} KB`;
  return `${format(bytes / (1024 * 1024))} MB`;
}

/* ---------- diff view ---------- */

export type DiffRow =
  | { readonly kind: 'line'; readonly line: ScriptDiffLine }
  | { readonly kind: 'gap'; readonly count: number };

/** "Chỉ dòng đổi": unchanged runs fold into one "… N dòng không đổi …" row. */
export function changedOnly(lines: readonly ScriptDiffLine[]): readonly DiffRow[] {
  const rows: DiffRow[] = [];
  let gap = 0;
  for (const line of lines) {
    if (line.op === 'same') {
      gap += 1;
      continue;
    }
    if (gap > 0) rows.push({ kind: 'gap', count: gap });
    gap = 0;
    rows.push({ kind: 'line', line });
  }
  if (gap > 0) rows.push({ kind: 'gap', count: gap });
  return rows;
}

/** Lines of the file as the API counts them (a final newline adds no line). */
export function splitLines(text: string): readonly string[] {
  if (text === '') return [];
  const lines = text.split('\n');
  if (lines[lines.length - 1] === '') lines.pop();
  return lines.map((line) => line.replace(/\r$/, ''));
}
