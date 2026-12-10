import type { RiskLevel, SkillVersionStatus } from '@dw/core/skills';
import { queryOptions } from '@tanstack/react-query';
import { isMessageKey, t, tf } from '../i18n/t.ts';
import type { MessageKey } from '../i18n/vi.ts';
import { ApiError, api } from './api.ts';
import { formatVnd } from './money.ts';
import { hasFullFrame } from './skill-markers.ts';
import { type Check, encodePath, sendRaw } from './skills.ts';

/**
 * Skill builder screen (change add-skill-builder-ui D2, D5–D9): the session shape of
 * `GET /api/skill-builder/sessions/:id`, the api calls, and the pure rules of the screen so
 * they are unit tested without React.
 */

export type TranscriptEntry = {
  role: 'user' | 'assistant';
  kind: 'story' | 'answer' | 'edit' | 'write_now' | 'reply' | 'error';
  text: string;
  clientMessageId?: string;
  at: string;
};

export type AssistantState = {
  understood?: string;
  questions?: string[];
  /** Code of the last turn's error (`builder.error.*`), or null. */
  error?: string | null;
};

export type TestData = {
  id: string;
  label: string;
  input: string;
  toolData: string;
  author: 'assistant' | 'user';
};

export type TrialStep = { tool: string; simulated: boolean; ms: number };

export type TrialResult = {
  steps: TrialStep[];
  answer: string;
  stopReason: string;
  chargeVnd: number;
  notes: string[];
  at: string;
};

export type DiffLine = { op: 'same' | 'add' | 'del'; text: string; line: number | null };

export type SessionChecks = {
  ok: boolean;
  checks: Check[];
  name: {
    name: string | null;
    taken: boolean;
    takenTitle: string | null;
    suggestion: string | null;
  };
  missing: { count: number; sections: string[] };
  fileCount: number;
  totalBytes: number;
  suggestedRisk: RiskLevel;
};

export type SessionCost = {
  spentVnd: number;
  maxVnd: number;
  trialCount: number;
  maxTrials: number;
  todayLeftVnd: number;
};

export type SessionView = {
  id: string;
  mode: 'create' | 'edit';
  skillId: string | null;
  skillMd: string;
  revision: number;
  started: boolean;
  busy: boolean;
  questionRound: number;
  writeNow: boolean;
  transcript: TranscriptEntry[];
  assistant: AssistantState;
  testData: TestData[];
  trials: Record<string, TrialResult>;
  files: { path: string; size: number }[];
  checks: SessionChecks;
  base: { number: number; status: SkillVersionStatus } | null;
  diff: { added: number; removed: number; lines: DiffLine[] } | null;
  /** ISO time the session is deleted if nothing happens (D2, D5). */
  expiresAt: string;
  cost: SessionCost;
};

export type Saved =
  | { mode: 'create'; skillId: string; name: string; number: 1 }
  | { mode: 'edit'; skillId: string; number: number; revision: number };

export type TestDataInput = { label: string; input: string; toolData: string };

/** Turns of questions before the draft is written anyway (change 14, 0.2 #279). */
export const MAX_QUESTION_ROUNDS = 3;
export const STORY_MAX = 20_000;
export const ANSWER_MAX = 4_000;
export const TEST_DATA_LIMITS = { label: 80, input: 2_000, toolData: 6_000 } as const;
/** Remind this long before `expiresAt` (D5). */
export const EXPIRY_WARNING_MS = 15 * 60 * 1_000;
/** Ask the session again this often while the socket is down and the assistant works (D3). */
export const BUSY_POLL_MS = 5_000;
/** Folder of the files a new skill carries (spec skill-builder "File đi kèm của phiên"). */
export const FILES_FOLDER = 'references';

// ── Api ─────────────────────────────────────────────────────────────────────

const base = '/api/skill-builder/sessions';

export const builderSessionKey = (id: string) => ['skill-builder', id] as const;

export const builderSessionQuery = (id: string) =>
  queryOptions({
    queryKey: builderSessionKey(id),
    queryFn: () => api<SessionView>(`${base}/${id}`),
    retry: false,
  });

export const builderApi = {
  open: (body: { story: string } | { skillId: string }) =>
    api<{ id: string }>(base, { method: 'POST', body }),
  discard: (id: string) => api<null>(`${base}/${id}`, { method: 'DELETE' }),
  start: (id: string) => api<unknown>(`${base}/${id}/start`, { method: 'POST' }),
  message: (id: string, text: string, clientMessageId: string) =>
    api<unknown>(`${base}/${id}/messages`, { method: 'POST', body: { text, clientMessageId } }),
  writeNow: (id: string) => api<unknown>(`${base}/${id}/write-now`, { method: 'POST' }),
  generateTestData: (id: string) =>
    api<unknown>(`${base}/${id}/test-data/generate`, { method: 'POST' }),
  trial: (id: string, testDataId: string) =>
    api<unknown>(`${base}/${id}/trials`, { method: 'POST', body: { testDataId } }),
  draft: (id: string, skillMd: string, revision: number) =>
    api<{ revision: number }>(`${base}/${id}/draft`, {
      method: 'PUT',
      body: { skillMd, revision },
    }),
  addTestData: (id: string, set: TestDataInput) =>
    api<unknown>(`${base}/${id}/test-data`, { method: 'POST', body: set }),
  updateTestData: (id: string, dataId: string, set: TestDataInput) =>
    api<unknown>(`${base}/${id}/test-data/${encodeURIComponent(dataId)}`, {
      method: 'PUT',
      body: set,
    }),
  removeTestData: (id: string, dataId: string) =>
    api<unknown>(`${base}/${id}/test-data/${encodeURIComponent(dataId)}`, { method: 'DELETE' }),
  save: (id: string, revision: number) =>
    api<Saved>(`${base}/${id}/save`, { method: 'POST', body: { revision } }),
  putFile: (id: string, path: string, body: Blob) =>
    sendRaw<{ path: string; size: number }>(`${base}/${id}/files/${encodePath(path)}`, 'PUT', body),
  removeFile: (id: string, path: string) =>
    sendRaw<null>(`${base}/${id}/files/${encodePath(path)}`, 'DELETE'),
};

/** The session is gone on the server: expired, discarded, or replaced in another tab (D5). */
export const isSessionGone = (error: unknown) => error instanceof ApiError && error.status === 404;

// ── Screen state (D10 steps, design screens) ────────────────────────────────

export type BuilderScreen =
  | 'start'
  | 'asking'
  | 'draft'
  | 'test'
  | 'saved'
  | 'invalid'
  | 'limit'
  | 'ended';

export interface ScreenInput {
  readonly view: SessionView | null;
  readonly saved: boolean;
  readonly ended: boolean;
  readonly tab: 'draft' | 'test';
}

/** Which of the 8 drawn screens a session is in. */
export function screenOf({ view, saved, ended, tab }: ScreenInput): BuilderScreen {
  if (ended) return 'ended';
  if (saved) return 'saved';
  if (!view) return 'start';
  if (capped(view)) return 'limit';
  if (isAsking(view)) return 'asking';
  if (view.checks.name.taken) return 'invalid';
  return tab === 'test' ? 'test' : 'draft';
}

/** Still in the question rounds: not started, or questions are open. */
export function isAsking(view: SessionView): boolean {
  if (!view.started) return true;
  if (view.writeNow) return false;
  return (view.assistant.questions?.length ?? 0) > 0;
}

/** The 5 steps of the strip: Kể → Hỏi lại → Bản nháp → Chạy thử → Lưu. */
export const STEP_KEYS = [
  'builder.step.story',
  'builder.step.questions',
  'builder.step.draft',
  'builder.step.test',
  'builder.step.save',
] as const satisfies readonly MessageKey[];

/** Index of the current step (all done after saving: 5). */
export function stepIndex(screen: BuilderScreen): number {
  switch (screen) {
    case 'start':
      return 0;
    case 'asking':
      return 1;
    case 'test':
      return 3;
    case 'saved':
      return STEP_KEYS.length;
    default:
      return 2;
  }
}

/** Questions may still be asked: "Viết luôn" is offered. */
export function canWriteNow(view: SessionView): boolean {
  return (
    view.started &&
    !view.writeNow &&
    view.questionRound < MAX_QUESTION_ROUNDS &&
    (view.assistant.questions?.length ?? 0) > 0
  );
}

// ── Cost and caps (D6) ──────────────────────────────────────────────────────

export const CAP_ERROR_CODES: ReadonlySet<string> = new Set([
  'session_cap',
  'daily_cap',
  'credit_exhausted',
]);

/** The assistant cannot be asked again; editing by hand and saving still work. */
export function capped(view: SessionView): boolean {
  return (
    view.cost.spentVnd >= view.cost.maxVnd ||
    view.cost.todayLeftVnd <= 0 ||
    CAP_ERROR_CODES.has(view.assistant.error ?? '')
  );
}

/** Why the session is capped, as a `builder.error.*` key. */
export function capReason(view: SessionView): MessageKey | null {
  const error = view.assistant.error ?? '';
  if (CAP_ERROR_CODES.has(error)) return `builder.error.${error}` as MessageKey;
  if (view.cost.spentVnd >= view.cost.maxVnd) return 'builder.error.session_cap';
  if (view.cost.todayLeftVnd <= 0) return 'builder.error.daily_cap';
  return null;
}

export const trialsLeft = (view: SessionView) =>
  Math.max(0, view.cost.maxTrials - view.cost.trialCount);

/** Running a trial is possible right now (draft complete, not capped, trials left). */
export function canRunTrial(view: SessionView): boolean {
  return hasFullFrame(view.skillMd) && !view.busy && !capped(view) && trialsLeft(view) > 0;
}

// ── SKILL.md frame and markers (D7, D9): lib/skill-markers.ts ─────────────────

export {
  FRAME_SECTIONS,
  findMarker,
  frameSections,
  hasFullFrame,
  MISSING_MARKER,
  markersBySection,
  type SectionState,
  TOP_OF_FILE,
} from './skill-markers.ts';

/** `title` / heading `# …` and `name:` of the draft for the pane head. */
export function draftHeader(skillMd: string): { title: string | null; name: string | null } {
  const lines = skillMd.split(/\r?\n/);
  const name =
    lines
      .find((line) => line.startsWith('name:'))
      ?.slice(5)
      .trim() || null;
  const title =
    lines
      .find((line) => /^#[ \t]+\S/.test(line))
      ?.replace(/^#[ \t]+/, '')
      .trim() || null;
  return { title, name };
}

/** `SKILL.md` with `name:` set to `name` (rename when the name is taken). */
export function withName(skillMd: string, name: string): string {
  return skillMd.replace(/^name:.*$/m, `name: ${name}`);
}

// ── Labels and errors ───────────────────────────────────────────────────────

/** Trial step label: known tools have a Vietnamese name, others show the tool name (D8). */
export function toolLabel(tool: string): string {
  const key = `builder.tool.${tool}`;
  return isMessageKey(key) ? t(key) : tool;
}

export function stopLabel(reason: string): string {
  const key = `builder.stop.${reason}`;
  return isMessageKey(key) ? t(key) : reason;
}

export function noteLabel(note: string): string {
  const key = `builder.note.${note}`;
  return isMessageKey(key) ? t(key) : note;
}

/** The assistant's last error (`builder.error.*`), or the generic one for an unknown code. */
export function assistantErrorText(code: string): string {
  const key = `builder.error.${code}`;
  return isMessageKey(key) ? t(key) : t('builder.error.unknown');
}

function errorValues(info: unknown): Record<string, string | number> {
  if (typeof info !== 'object' || info === null) return {};
  const values: Record<string, string | number> = {};
  for (const [name, value] of Object.entries(info)) {
    if (typeof value === 'number') {
      values[name] = name.endsWith('Vnd') || name.endsWith('VndPerDay') ? groupVnd(value) : value;
    } else if (typeof value === 'string') values[name] = value;
  }
  return values;
}

/** 100000 → "100.000" (the message adds "đ"). */
const groupVnd = (value: number) => formatVnd(value).replace(/đ$/, '');

/** Vietnamese text of an api error of the builder, with its details filled in. */
export function builderErrorText(error: unknown): string {
  if (!(error instanceof ApiError)) return t('app.error.network');
  const key = `error.${error.code}`;
  if (!isMessageKey(key)) return t('app.error.generic');
  return tf(key, errorValues(error.info));
}

/** Formatted cost lines of the cost box (D6). */
export function costText(cost: SessionCost): { spent: string; trials: string; today: string } {
  return {
    spent: `${formatVnd(cost.spentVnd)} / ${formatVnd(cost.maxVnd)}`,
    trials: tf('builder.cost.trials', { n: cost.trialCount, max: cost.maxTrials }),
    today: tf('builder.cost.today', { amount: formatVnd(cost.todayLeftVnd) }),
  };
}

// ── Ending (D5) ─────────────────────────────────────────────────────────────

export type EndReason = 'expired' | 'elsewhere';

/** Why a known session is gone: past its `expiresAt`, or replaced / discarded elsewhere. */
export function endReason(expiresAt: string | null, now: number): EndReason {
  if (!expiresAt) return 'elsewhere';
  return now >= Date.parse(expiresAt) ? 'expired' : 'elsewhere';
}

/** The 15-minute reminder is due. */
export function expiryWarningDue(expiresAt: string, now: number): boolean {
  const at = Date.parse(expiresAt);
  return now >= at - EXPIRY_WARNING_MS && now < at;
}

// ── Files at the start (spec "Màn Bắt đầu": same rules as a .zip import) ───────

const ALLOWED_EXTENSIONS = new Set([
  'md',
  'txt',
  'csv',
  'tsv',
  'json',
  'yaml',
  'yml',
  'xml',
  'xlsx',
  'docx',
  'pdf',
  'png',
  'jpg',
  'jpeg',
  'gif',
  'webp',
]);
export const MAX_SESSION_FILES = 10;

/** Path a chosen file gets in the package; null when its type is not accepted. */
export function sessionFilePath(filename: string): string | null {
  const dot = filename.lastIndexOf('.');
  const ext = dot < 0 ? '' : filename.slice(dot + 1).toLowerCase();
  if (!ALLOWED_EXTENSIONS.has(ext)) return null;
  return `${FILES_FOLDER}/${filename}`;
}

// ── Trials (D9) ─────────────────────────────────────────────────────────────

/** Seconds of a step or a run from its cumulative `ms` (D9): whole seconds, at least 0. */
export const secondsOf = (ms: number) => Math.max(0, Math.round(ms / 1_000));

/** "n bước · s giây · tiền" of a trial: the run lasts until its last step or its answer. */
export function trialSummary(result: TrialResult): string {
  const lastMs = result.steps.reduce((max, step) => Math.max(max, step.ms), 0);
  return tf('builder.test.summary', {
    steps: result.steps.length,
    seconds: secondsOf(lastMs),
    amount: formatVnd(result.chargeVnd),
  });
}

/** The set the trial runs on: the chosen one while it exists, else the first. */
export function chosenTestData(view: SessionView, chosen: string | null): TestData | null {
  return view.testData.find((set) => set.id === chosen) ?? view.testData[0] ?? null;
}

/** Caps the session view shows by itself (`capReason`); credit has no such field. */
const VIEW_CAP_CODES = new Set(['SESSION_CAP', 'DAILY_CAP']);

/**
 * What a failed command does to the screen (D5, D6): a 404 ends the session; a cap the page
 * already shows is silent; anything else (409 `SKILL_CHANGED`, `BUSY`, …) keeps the session
 * and shows its sentence.
 */
export function commandFailure(
  error: unknown,
): { kind: 'ended' } | { kind: 'silent' } | { kind: 'notice'; text: string } {
  if (isSessionGone(error)) return { kind: 'ended' };
  if (error instanceof ApiError && VIEW_CAP_CODES.has(error.code)) return { kind: 'silent' };
  return { kind: 'notice', text: builderErrorText(error) };
}
