import { randomUUID } from 'node:crypto';
import type { RiskLevel } from '@dw/core';
import {
  type CompanyTx,
  deleteSavedSession,
  deleteSessionFile,
  endSession,
  openSession,
  patchSession,
  putSessionFile,
  readSession,
  recordAudit,
  reserveSession,
  SKILL_BUILDER_HOLD_MS,
  SKILL_BUILDER_IDLE_MS,
  SKILL_BUILDER_TEST_DATA_LIMITS,
  type SkillBuilderSession,
  sessionSourceFiles,
  skills,
  skillVersions,
  spentToday,
  type TestData,
  type TranscriptEntry,
  testDataBytes,
  writeDraft,
} from '@dw/db';
import { and, eq, isNull } from '@dw/db/drizzle';
import type { SkillBuilderJob } from '@dw/db/queue';
import { computeRisk, scanSkillVersion } from '@dw/scanner';
import {
  type Check,
  checkFile,
  checkPackage,
  findMissingMarkers,
  MAX_UNPACKED_BYTES,
  type PackageFile,
  parseSkillMd,
  renderSkillMd,
  SKILL_MD,
  skeletonDraft,
} from '@dw/skills';
import { notFound, type Outcome, ok, rejected } from '../org/outcome.ts';
import { type LineDiff, lineDiff } from '../reviews/line-diff.ts';
import { scanContext } from '../reviews/scope.ts';
import { createSkill, packageInvalid, SKILL_ERRORS } from '../skills/create.ts';
import { loadSkill, loadVersions, readSkillMd } from '../skills/store.ts';
import { saveDraft } from '../skills/versions.ts';

/**
 * Skill builder sessions seen from the api (change add-skill-builder-vi D3, D4, D6, D7, D9,
 * D11). Company and member always come from the sign-in; a session of anybody else is "not
 * found". Model calls never happen here: commands reserve the session and queue a job.
 */

export type SkillBuilderLimits = {
  readonly maxVnd: number;
  readonly maxTrials: number;
  readonly maxVndPerDay: number;
};

export const DEFAULT_SKILL_BUILDER_LIMITS: SkillBuilderLimits = {
  maxVnd: 20_000,
  maxTrials: 10,
  maxVndPerDay: 100_000,
};

export type Caller = { readonly companyId: string; readonly memberId: string };

/** Files a new skill may carry from the builder (spec "File đi kèm của phiên"). */
export const MAX_SESSION_FILES = 10;

export const BUILDER_ERRORS = {
  creditExhausted: 'CREDIT_EXHAUSTED',
  dailyCap: 'DAILY_CAP',
  sessionCap: 'SESSION_CAP',
  trialCap: 'TRIAL_CAP',
  busy: 'BUSY',
  notStarted: 'NOT_STARTED',
  alreadyStarted: 'ALREADY_STARTED',
  editFilesLocked: 'EDIT_FILES_LOCKED',
  tooManyFiles: 'TOO_MANY_FILES',
  testDataLimit: 'TEST_DATA_LIMIT',
  testDataTooLarge: 'TEST_DATA_TOO_LARGE',
  testDataNotFound: 'TEST_DATA_NOT_FOUND',
  skillChanged: 'SKILL_CHANGED',
} as const;

const conflict = (code: string, details?: unknown) => rejected(409, code, details);
const encoder = new TextEncoder();

// ── Reading ────────────────────────────────────────────────────────────────

async function ownSession(
  tx: CompanyTx,
  caller: Caller,
  id: string,
  lock = false,
): Promise<Outcome<SkillBuilderSession>> {
  const session = await readSession(tx, id, caller.memberId, { lock });
  return session ? ok(session) : notFound;
}

async function sessionPackage(tx: CompanyTx, session: SkillBuilderSession): Promise<PackageFile[]> {
  const files = await sessionSourceFiles(tx, session);
  return [
    { path: SKILL_MD, bytes: encoder.encode(session.skillMd) },
    ...files.map((file) => ({ path: file.path, bytes: new Uint8Array(file.bytes) })),
  ];
}

/** A name the company does not use yet: `name-2`, `name-3`, … within 64 characters. */
async function freeName(tx: CompanyTx, name: string): Promise<string> {
  for (let n = 2; n < 100; n += 1) {
    const suffix = `-${n}`;
    const candidate = `${name.slice(0, 64 - suffix.length)}${suffix}`;
    if (!(await liveSkill(tx, candidate))) return candidate;
  }
  return `${name.slice(0, 55)}-${randomUUID().slice(0, 8)}`;
}

async function liveSkill(tx: CompanyTx, name: string) {
  const [row] = await tx
    .select({ id: skills.id, title: skills.title })
    .from(skills)
    .where(and(eq(skills.name, name), isNull(skills.archivedAt)));
  return row ?? null;
}

export type NameCheck = {
  readonly name: string | null;
  readonly taken: boolean;
  /** Display name of the skill that already has the name (own company only). */
  readonly takenTitle: string | null;
  readonly suggestion: string | null;
};

export type SessionChecks = {
  readonly ok: boolean;
  readonly checks: readonly Check[];
  readonly name: NameCheck;
  readonly missing: { readonly count: number; readonly sections: readonly string[] };
  readonly fileCount: number;
  readonly totalBytes: number;
  readonly suggestedRisk: RiskLevel;
};

/** The checks of the "Nhập .zip" screen on the session's draft (spec "Kiểm tra bản nháp"). */
async function sessionChecks(tx: CompanyTx, session: SkillBuilderSession): Promise<SessionChecks> {
  const files = await sessionPackage(tx, session);
  const checked = checkPackage(files);
  const name = checked.skill?.frontmatter?.name ?? null;
  // Only a new skill can collide; an edit session keeps its own name.
  const holder = session.mode === 'create' && name ? await liveSkill(tx, name) : null;
  const findings = scanSkillVersion(files, await scanContext(tx), `skill_builder:${session.id}`);
  return {
    ok: checked.ok && !holder,
    checks: checked.checks,
    name: {
      name,
      taken: Boolean(holder),
      takenTitle: holder?.title ?? null,
      suggestion: holder && name ? await freeName(tx, name) : null,
    },
    missing: findMissingMarkers(session.skillMd),
    fileCount: files.length - 1,
    totalBytes: files.reduce((sum, file) => sum + file.bytes.byteLength, 0),
    suggestedRisk: computeRisk({
      findings,
      hasScripts: checked.hasScripts,
      skillTexts: [session.skillMd],
    }),
  };
}

const isBusy = (session: SkillBuilderSession, now: Date) =>
  session.busyToken !== null &&
  (session.busyUntil === null || session.busyUntil.getTime() > now.getTime());

export type SessionBase = { readonly number: number; readonly status: string };

/**
 * The version an edit session started from and the line diff of the draft against it
 * (change add-skill-builder-ui D2, spec skill-builder "Thay đổi so với bản gốc ở phiên sửa").
 */
async function baseOf(
  tx: CompanyTx,
  session: SkillBuilderSession,
): Promise<{ base: SessionBase | null; diff: LineDiff | null }> {
  if (session.mode !== 'edit' || !session.baseVersionId) return { base: null, diff: null };
  const [row] = await tx
    .select({ number: skillVersions.number, status: skillVersions.status })
    .from(skillVersions)
    .where(eq(skillVersions.id, session.baseVersionId));
  if (!row) return { base: null, diff: null };
  const before = await readSkillMd(tx, session.baseVersionId);
  return { base: row, diff: lineDiff(before, session.skillMd) };
}

export async function sessionView(
  tx: CompanyTx,
  session: SkillBuilderSession,
  limits: SkillBuilderLimits,
  now: Date,
) {
  const today = await spentToday(tx, session.memberId, now);
  const files = await sessionSourceFiles(tx, session);
  const { base, diff } = await baseOf(tx, session);
  return {
    id: session.id,
    mode: session.mode,
    skillId: session.skillId,
    skillMd: session.skillMd,
    revision: session.draftRevision,
    started: session.started,
    busy: isBusy(session, now),
    questionRound: session.questionRound,
    writeNow: session.writeNow,
    transcript: session.transcript,
    assistant: session.assistant,
    testData: session.testData,
    trials: session.trials,
    files: files.map((file) => ({ path: file.path, size: file.size })),
    checks: await sessionChecks(tx, session),
    base,
    diff,
    /** When the sweep deletes the session if nothing happens (D2, D5). */
    expiresAt: new Date(session.lastActiveAt.getTime() + SKILL_BUILDER_IDLE_MS).toISOString(),
    cost: {
      spentVnd: session.spentVnd,
      maxVnd: limits.maxVnd,
      trialCount: session.trialCount,
      maxTrials: limits.maxTrials,
      todayLeftVnd: Math.max(0, limits.maxVndPerDay - today),
    },
  };
}

export type SessionView = Awaited<ReturnType<typeof sessionView>>;

export async function getSession(
  tx: CompanyTx,
  caller: Caller,
  id: string,
  limits: SkillBuilderLimits,
  now: Date,
): Promise<Outcome<SessionView>> {
  const session = await ownSession(tx, caller, id);
  if (!session.ok) return session;
  return ok(await sessionView(tx, session.value, limits, now));
}

// ── Opening and ending ─────────────────────────────────────────────────────

async function dayLeft(tx: CompanyTx, caller: Caller, limits: SkillBuilderLimits, now: Date) {
  return limits.maxVndPerDay - (await spentToday(tx, caller.memberId, now));
}

const dailyCap = (limits: SkillBuilderLimits) =>
  conflict(BUILDER_ERRORS.dailyCap, { maxVndPerDay: limits.maxVndPerDay });

/** POST /api/skill-builder/sessions `{ story }`: a new skill from the story (D3). */
export async function openCreateSession(
  tx: CompanyTx,
  caller: Caller,
  story: string,
  limits: SkillBuilderLimits,
  now: Date,
): Promise<Outcome<{ id: string }>> {
  if ((await dayLeft(tx, caller, limits, now)) <= 0) return dailyCap(limits);
  const transcript: TranscriptEntry[] = [
    { role: 'user', kind: 'story', text: story, at: now.toISOString() },
  ];
  const session = await openSession(tx, {
    memberId: caller.memberId,
    mode: 'create',
    skillMd: renderSkillMd(skeletonDraft(story)),
    transcript,
    now,
  });
  return ok({ id: session.id });
}

/**
 * POST /api/skill-builder/sessions `{ skillId }`: an edit of a live skill, from its open draft
 * or else its newest version, which is recorded as the base (spec "Mở phiên sửa kỹ năng").
 */
export async function openEditSession(
  tx: CompanyTx,
  caller: Caller,
  skillId: string,
  limits: SkillBuilderLimits,
  now: Date,
): Promise<Outcome<{ id: string }>> {
  const skill = await loadSkill(tx, skillId);
  if (!skill) return notFound;
  if (skill.archivedAt) return conflict(SKILL_ERRORS.skillArchived);
  if ((await dayLeft(tx, caller, limits, now)) <= 0) return dailyCap(limits);
  const [base] = await loadVersions(tx, skill.id);
  if (!base) return notFound;
  const session = await openSession(tx, {
    memberId: caller.memberId,
    mode: 'edit',
    skillMd: await readSkillMd(tx, base.id),
    transcript: [],
    edit: {
      skillId: skill.id,
      baseVersionId: base.id,
      baseRevision: base.status === 'draft' ? base.revision : 0,
    },
    now,
  });
  return ok({ id: session.id });
}

/** DELETE …/:id: ends the session without saving (D9b). */
export async function discardSession(
  tx: CompanyTx,
  caller: Caller,
  id: string,
): Promise<Outcome<null>> {
  const session = await ownSession(tx, caller, id, true);
  if (!session.ok) return session;
  await endSession(tx, session.value, 'discarded');
  return ok(null);
}

// ── Files (new skills only) ────────────────────────────────────────────────

export async function putFile(
  tx: CompanyTx,
  caller: Caller,
  id: string,
  input: { readonly path: string; readonly bytes: Uint8Array },
  now: Date,
): Promise<Outcome<{ path: string; size: number }>> {
  const session = await ownSession(tx, caller, id, true);
  if (!session.ok) return session;
  if (session.value.mode === 'edit') return rejected(422, BUILDER_ERRORS.editFilesLocked);
  if (input.path === SKILL_MD) {
    return rejected(400, SKILL_ERRORS.skillMdPath, [{ path: 'path', message: 'skill_md_path' }]);
  }
  const fileCheck = checkFile(input.path, input.bytes);
  if (fileCheck) return packageInvalid([fileCheck]);
  const others = (await sessionSourceFiles(tx, session.value)).filter(
    (file) => file.path !== input.path,
  );
  if (others.length + 1 > MAX_SESSION_FILES) {
    return rejected(422, BUILDER_ERRORS.tooManyFiles, { max: MAX_SESSION_FILES });
  }
  const total = others.reduce((sum, file) => sum + file.size, 0) + input.bytes.byteLength;
  if (total > MAX_UNPACKED_BYTES) {
    return rejected(422, SKILL_ERRORS.packageTooLarge, { max: MAX_UNPACKED_BYTES });
  }
  await deleteSessionFile(tx, { sessionId: id, path: input.path });
  await putSessionFile(tx, { sessionId: id, path: input.path, content: Buffer.from(input.bytes) });
  await patchSession(tx, id, caller.memberId, {}, now);
  return ok({ path: input.path, size: input.bytes.byteLength });
}

export async function removeFile(
  tx: CompanyTx,
  caller: Caller,
  id: string,
  path: string,
  now: Date,
): Promise<Outcome<null>> {
  const session = await ownSession(tx, caller, id, true);
  if (!session.ok) return session;
  if (session.value.mode === 'edit') return rejected(422, BUILDER_ERRORS.editFilesLocked);
  await deleteSessionFile(tx, { sessionId: id, path });
  await patchSession(tx, id, caller.memberId, {}, now);
  return ok(null);
}

// ── Commands that queue a job (D4, D7) ─────────────────────────────────────

export type Command =
  | { readonly kind: 'start' }
  | { readonly kind: 'answer'; readonly text: string; readonly clientMessageId: string }
  | { readonly kind: 'write_now' }
  | { readonly kind: 'test_data' }
  | { readonly kind: 'trial'; readonly testDataId: string };

/** Refusals before a model call (D7): spent session, spent day, ten trials. */
async function capRefusal(
  tx: CompanyTx,
  session: SkillBuilderSession,
  command: Command,
  limits: SkillBuilderLimits,
  now: Date,
): Promise<Outcome<never> | null> {
  if (session.spentVnd >= limits.maxVnd) {
    return conflict(BUILDER_ERRORS.sessionCap, { maxVnd: limits.maxVnd });
  }
  if ((await spentToday(tx, session.memberId, now)) >= limits.maxVndPerDay) {
    return dailyCap(limits);
  }
  if (command.kind === 'trial' && session.trialCount >= limits.maxTrials) {
    return conflict(BUILDER_ERRORS.trialCap, { maxTrials: limits.maxTrials });
  }
  return null;
}

function orderRefusal(session: SkillBuilderSession, command: Command): Outcome<never> | null {
  if (command.kind === 'start') {
    return session.started ? conflict(BUILDER_ERRORS.alreadyStarted) : null;
  }
  if (!session.started) return conflict(BUILDER_ERRORS.notStarted);
  if (command.kind === 'trial' && !session.testData.some((set) => set.id === command.testDataId)) {
    return rejected(422, BUILDER_ERRORS.testDataNotFound);
  }
  return null;
}

function sessionPatch(session: SkillBuilderSession, command: Command, now: Date) {
  const at = now.toISOString();
  switch (command.kind) {
    case 'start':
      return { started: true };
    case 'answer':
      return {
        transcript: [
          ...session.transcript,
          {
            role: 'user' as const,
            kind: 'answer' as const,
            text: command.text,
            clientMessageId: command.clientMessageId,
            at,
          },
        ],
      };
    case 'write_now':
      return {
        writeNow: true,
        transcript: [
          ...session.transcript,
          { role: 'user' as const, kind: 'write_now' as const, text: '', at },
        ],
      };
    default:
      return {};
  }
}

export type Queued = { readonly job: SkillBuilderJob | null };

/**
 * Checks, reserves the session with a fresh token and records the user's part (D4). The
 * job to send is returned; the route sends it after the transaction commits. A message
 * already received (same `clientMessageId`) is accepted again without a new job.
 */
export async function command(
  tx: CompanyTx,
  caller: Caller,
  id: string,
  input: Command,
  limits: SkillBuilderLimits,
  now: Date,
): Promise<Outcome<Queued>> {
  const found = await ownSession(tx, caller, id, true);
  if (!found.ok) return found;
  const session = found.value;
  if (
    input.kind === 'answer' &&
    session.transcript.some((entry) => entry.clientMessageId === input.clientMessageId)
  ) {
    return ok({ job: null });
  }
  const refusal =
    orderRefusal(session, input) ?? (await capRefusal(tx, session, input, limits, now));
  if (refusal) return refusal;
  const token = randomUUID();
  if (!(await reserveSession(tx, { id, memberId: caller.memberId, token, now }))) {
    return conflict(BUILDER_ERRORS.busy, { retryAfterMs: SKILL_BUILDER_HOLD_MS });
  }
  await patchSession(tx, id, caller.memberId, sessionPatch(session, input, now), now);
  const base = { companyId: caller.companyId, sessionId: id, token };
  const job: SkillBuilderJob =
    input.kind === 'trial'
      ? { kind: 'trial', ...base, testDataId: input.testDataId }
      : { kind: 'turn', ...base, turn: input.kind };
  return ok({ job });
}

// ── Manual edit (spec "Sửa tay bản nháp") ──────────────────────────────────

export async function editDraft(
  tx: CompanyTx,
  caller: Caller,
  id: string,
  input: { readonly skillMd: string; readonly revision: number },
  now: Date,
): Promise<Outcome<{ revision: number }>> {
  const found = await ownSession(tx, caller, id, true);
  if (!found.ok) return found;
  const session = found.value;
  const checked = checkPackage([{ path: SKILL_MD, bytes: encoder.encode(input.skillMd) }]);
  const name = checked.skill?.frontmatter?.name;
  if (!checked.ok || !name) return packageInvalid(checked.checks);
  if (session.mode === 'edit') {
    const original = parseSkillMd(session.skillMd).frontmatter?.name;
    if (name !== original) {
      return rejected(422, SKILL_ERRORS.nameImmutable, [
        { path: 'name', message: 'name_immutable' },
      ]);
    }
  }
  const written = await writeDraft(tx, {
    id,
    memberId: caller.memberId,
    revision: input.revision,
    skillMd: input.skillMd,
    now,
  });
  if (written.kind === 'missing') return notFound;
  if (written.kind === 'stale') {
    return conflict(SKILL_ERRORS.draftChanged, { revision: written.revision });
  }
  return ok({ revision: written.revision });
}

// ── Test data (D6) ─────────────────────────────────────────────────────────

export type TestDataInput = Pick<TestData, 'label' | 'input' | 'toolData'>;

export async function changeTestData(
  tx: CompanyTx,
  caller: Caller,
  id: string,
  change:
    | { readonly kind: 'add'; readonly set: TestDataInput }
    | { readonly kind: 'update'; readonly dataId: string; readonly set: TestDataInput }
    | { readonly kind: 'remove'; readonly dataId: string },
  now: Date,
): Promise<Outcome<{ testData: readonly TestData[] }>> {
  const found = await ownSession(tx, caller, id, true);
  if (!found.ok) return found;
  const current = found.value.testData;
  let next: TestData[];
  if (change.kind === 'add') {
    if (current.length >= SKILL_BUILDER_TEST_DATA_LIMITS.sets) {
      return rejected(422, BUILDER_ERRORS.testDataLimit, {
        max: SKILL_BUILDER_TEST_DATA_LIMITS.sets,
      });
    }
    next = [...current, { id: randomUUID(), ...change.set, author: 'user' }];
  } else {
    if (!current.some((set) => set.id === change.dataId)) {
      return rejected(422, BUILDER_ERRORS.testDataNotFound);
    }
    next =
      change.kind === 'remove'
        ? current.filter((set) => set.id !== change.dataId)
        : current.map((set) =>
            set.id === change.dataId ? { ...set, ...change.set, author: 'user' } : set,
          );
  }
  if (testDataBytes(next) > SKILL_BUILDER_TEST_DATA_LIMITS.total) {
    return rejected(422, BUILDER_ERRORS.testDataTooLarge, {
      max: SKILL_BUILDER_TEST_DATA_LIMITS.total,
    });
  }
  await patchSession(tx, id, caller.memberId, { testData: next }, now);
  return ok({ testData: next });
}

// ── Save (D9) ──────────────────────────────────────────────────────────────

export type Saved =
  | { readonly mode: 'create'; readonly skillId: string; readonly name: string; readonly number: 1 }
  | {
      readonly mode: 'edit';
      readonly skillId: string;
      readonly number: number;
      readonly revision: number;
    };

const auditDetails = (session: SkillBuilderSession) => ({
  trials: session.trialCount,
  spentVnd: session.spentVnd,
});

async function saveEdit(
  tx: CompanyTx,
  caller: Caller,
  session: SkillBuilderSession,
): Promise<Outcome<Saved>> {
  const skillId = session.skillId;
  if (!skillId) return notFound;
  const skill = await loadSkill(tx, skillId, 'update');
  if (!skill) return notFound;
  const [newest] = await loadVersions(tx, skillId);
  // Somebody saved a newer draft or version since the session opened (D9).
  if (
    !newest ||
    newest.id !== session.baseVersionId ||
    (newest.status === 'draft' && newest.revision !== session.baseRevision)
  ) {
    return conflict(BUILDER_ERRORS.skillChanged);
  }
  const saved = await saveDraft(tx, caller, skillId, {
    skillMd: session.skillMd,
    revision: newest.status === 'draft' ? newest.revision : null,
  });
  if (!saved.ok) {
    return saved.kind === 'rejected' && saved.code === SKILL_ERRORS.nameImmutable
      ? rejected(422, SKILL_ERRORS.nameImmutable, saved.details)
      : saved;
  }
  await recordAudit(tx, {
    actorMemberId: caller.memberId,
    action: 'skill.draft_edited_from_builder',
    targetType: 'skill',
    targetId: skillId,
    details: auditDetails(session),
  });
  await deleteSavedSession(tx, session);
  return ok({
    mode: 'edit',
    skillId,
    number: saved.value.number,
    revision: saved.value.revision,
  });
}

/** POST …/:id/save `{ revision }`: a Nháp skill (create) or the next draft (edit), D9. */
export async function saveSession(
  tx: CompanyTx,
  caller: Caller,
  id: string,
  revision: number,
  now: Date,
): Promise<Outcome<Saved>> {
  const found = await ownSession(tx, caller, id, true);
  if (!found.ok) return found;
  const session = found.value;
  if (isBusy(session, now)) return conflict(BUILDER_ERRORS.busy);
  if (session.draftRevision !== revision) {
    return conflict(SKILL_ERRORS.draftChanged, { revision: session.draftRevision });
  }
  if (session.mode === 'edit') return saveEdit(tx, caller, session);
  const created = await createSkill(
    tx,
    caller,
    await sessionPackage(tx, session),
    'skill.created_from_builder',
    auditDetails(session),
  );
  if (!created.ok) return created;
  await deleteSavedSession(tx, session);
  const { id: skillId, name, number } = created.value;
  return ok<Saved>({ mode: 'create', skillId, name, number });
}
