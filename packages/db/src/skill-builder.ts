import { and, asc, eq, sql } from 'drizzle-orm';
import type { Database } from './client.ts';
import { vietnamDay } from './report-period.ts';
import {
  type SkillBuilderMode,
  skillBuilderFiles,
  skillBuilderSessions,
  skillBuilderUsage,
} from './schema/skill-builder.ts';
import { skillBlobs, skillVersionFiles } from './schema/skills.ts';
import { type CompanyTx, recordAudit } from './tenancy.ts';

/**
 * Skill builder sessions (change add-skill-builder-vi D3, D4, D7, D9b). Every read and write
 * filters on the caller's member id as well as the company (RLS): a session belongs to one
 * person only. Money is whole VND.
 */

/** Idle time after which the sweep ends a session (D3). */
export const SKILL_BUILDER_IDLE_MS = 2 * 60 * 60 * 1000;
/** How long a running job holds its session (D4), counted from when it starts. */
export const SKILL_BUILDER_HOLD_MS = 240 * 1000;
/** A reservation no job has claimed after this long may be replaced (D4). */
export const SKILL_BUILDER_STALE_RESERVATION_MS = 10 * 60 * 1000;
/** Chat history kept per session (D3). */
export const SKILL_BUILDER_TRANSCRIPT_MAX = 40;

export type TranscriptEntry = {
  readonly role: 'user' | 'assistant';
  readonly kind: 'story' | 'answer' | 'edit' | 'write_now' | 'reply' | 'error';
  readonly text: string;
  readonly clientMessageId?: string;
  readonly at: string;
};

export type AssistantState = {
  readonly understood?: string;
  readonly questions?: readonly string[];
  /** Vietnamese error of the last turn, or null. */
  readonly error?: string | null;
};

export type TestData = {
  readonly id: string;
  readonly label: string;
  readonly input: string;
  readonly toolData: string;
  readonly author: 'assistant' | 'user';
};

export type TrialStep = {
  readonly tool: string;
  readonly simulated: boolean;
  readonly ms: number;
};

export type TrialResult = {
  readonly steps: readonly TrialStep[];
  readonly answer: string;
  readonly stopReason: string;
  readonly chargeVnd: number;
  readonly notes: readonly string[];
  readonly at: string;
};

export type SkillBuilderSession = {
  readonly id: string;
  readonly companyId: string;
  readonly memberId: string;
  readonly mode: SkillBuilderMode;
  readonly skillId: string | null;
  readonly baseVersionId: string | null;
  readonly baseRevision: number | null;
  readonly skillMd: string;
  readonly draftRevision: number;
  readonly questionRound: number;
  readonly writeNow: boolean;
  readonly started: boolean;
  readonly transcript: readonly TranscriptEntry[];
  readonly assistant: AssistantState;
  readonly testData: readonly TestData[];
  readonly trials: Readonly<Record<string, TrialResult>>;
  readonly spentVnd: number;
  readonly trialCount: number;
  readonly busyToken: string | null;
  readonly busySince: Date | null;
  readonly busyUntil: Date | null;
  readonly lastActiveAt: Date;
  readonly createdAt: Date;
};

const s = skillBuilderSessions;

const columns = {
  id: s.id,
  companyId: s.companyId,
  memberId: s.memberId,
  mode: s.mode,
  skillId: s.skillId,
  baseVersionId: s.baseVersionId,
  baseRevision: s.baseRevision,
  skillMd: s.skillMd,
  draftRevision: s.draftRevision,
  questionRound: s.questionRound,
  writeNow: s.writeNow,
  started: s.started,
  transcript: s.transcript,
  assistant: s.assistant,
  testData: s.testData,
  trials: s.trials,
  spentVnd: s.spentVnd,
  trialCount: s.trialCount,
  busyToken: s.busyToken,
  busySince: s.busySince,
  busyUntil: s.busyUntil,
  lastActiveAt: s.lastActiveAt,
  createdAt: s.createdAt,
};

const asSession = (row: Record<keyof typeof columns, unknown>): SkillBuilderSession =>
  row as unknown as SkillBuilderSession;

export type EndReason = 'discarded' | 'replaced' | 'expired';

/**
 * Ends a session that was not saved (D9b): an `AuditEvent` when it had spent money, then the
 * session and its files are deleted. Usage of the day stays (D7).
 */
export async function endSession(
  tx: CompanyTx,
  session: Pick<
    SkillBuilderSession,
    'id' | 'memberId' | 'mode' | 'skillId' | 'spentVnd' | 'trialCount'
  >,
  reason: EndReason,
): Promise<void> {
  if (session.spentVnd > 0) {
    await recordAudit(tx, {
      actorMemberId: session.memberId,
      action: 'skill_builder.session_ended',
      targetType: session.skillId ? 'skill' : 'skill_builder_session',
      targetId: session.skillId ?? session.id,
      details: {
        reason,
        spentVnd: session.spentVnd,
        trials: session.trialCount,
        mode: session.mode,
      },
    });
  }
  await tx.delete(s).where(and(eq(s.id, session.id), eq(s.memberId, session.memberId)));
}

/** Deletes a session that was saved (D9): no "ended" event, the save writes its own. */
export async function deleteSavedSession(
  tx: CompanyTx,
  session: Pick<SkillBuilderSession, 'id' | 'memberId'>,
): Promise<void> {
  await tx.delete(s).where(and(eq(s.id, session.id), eq(s.memberId, session.memberId)));
}

/** Test data limits (D6): per set and in all, at most 5 sets. */
export const SKILL_BUILDER_TEST_DATA_LIMITS = {
  sets: 5,
  label: 80,
  input: 2_000,
  toolData: 6_000,
  total: 8 * 1024,
} as const;

/** Bytes of one test data set as counted against the 8 KB total. */
export const testDataBytes = (sets: readonly Pick<TestData, 'label' | 'input' | 'toolData'>[]) =>
  sets.reduce((sum, set) => sum + Buffer.byteLength(set.label + set.input + set.toolData), 0);

export type SourceFileRow = {
  readonly path: string;
  readonly size: number;
  /** Stored type for a version's file; null for a session file (typed by its path). */
  readonly mediaType: string | null;
  readonly bytes: Buffer;
};

/**
 * The files that go with the session's SKILL.md (D5, D9): a new skill's own uploads, or the
 * files of the version an edit session was opened from. SKILL.md itself is never listed.
 */
export async function sessionSourceFiles(
  tx: CompanyTx,
  session: Pick<SkillBuilderSession, 'id' | 'mode' | 'baseVersionId'>,
): Promise<SourceFileRow[]> {
  if (session.mode === 'create') {
    const files = await sessionFiles(tx, session.id);
    return files.map((file) => ({
      path: file.path,
      size: file.size,
      mediaType: null,
      bytes: Buffer.from(file.content),
    }));
  }
  if (!session.baseVersionId) return [];
  const rows = await tx
    .select({
      path: skillVersionFiles.path,
      size: skillVersionFiles.size,
      mediaType: skillVersionFiles.mediaType,
      content: skillBlobs.content,
    })
    .from(skillVersionFiles)
    .innerJoin(
      skillBlobs,
      and(
        eq(skillBlobs.companyId, skillVersionFiles.companyId),
        eq(skillBlobs.sha256, skillVersionFiles.sha256),
      ),
    )
    .where(eq(skillVersionFiles.versionId, session.baseVersionId))
    .orderBy(asc(skillVersionFiles.path));
  return rows
    .filter((row) => row.path !== 'SKILL.md')
    .map((row) => ({
      path: row.path,
      size: row.size,
      mediaType: row.mediaType,
      bytes: Buffer.from(row.content),
    }));
}

export type OpenSessionInput = {
  readonly memberId: string;
  readonly mode: SkillBuilderMode;
  readonly skillMd: string;
  readonly transcript: readonly TranscriptEntry[];
  readonly edit?: {
    readonly skillId: string;
    readonly baseVersionId: string;
    readonly baseRevision: number;
  };
  readonly now: Date;
};

/** Opens a session, ending the member's previous one first (D3, D9b). */
export async function openSession(
  tx: CompanyTx,
  input: OpenSessionInput,
): Promise<SkillBuilderSession> {
  const [previous] = await tx
    .select(columns)
    .from(s)
    .where(eq(s.memberId, input.memberId))
    .for('update');
  if (previous) await endSession(tx, asSession(previous), 'replaced');
  const [row] = await tx
    .insert(s)
    .values({
      companyId: sql`app.current_company_id()`,
      memberId: input.memberId,
      mode: input.mode,
      skillId: input.edit?.skillId ?? null,
      baseVersionId: input.edit?.baseVersionId ?? null,
      baseRevision: input.edit?.baseRevision ?? null,
      skillMd: input.skillMd,
      transcript: [...input.transcript],
      lastActiveAt: input.now,
      createdAt: input.now,
    })
    .returning(columns);
  await tx
    .insert(skillBuilderUsage)
    .values({
      companyId: sql`app.current_company_id()`,
      memberId: input.memberId,
      day: vietnamDay(input.now),
      sessions: 1,
    })
    .onConflictDoUpdate({
      target: [skillBuilderUsage.companyId, skillBuilderUsage.memberId, skillBuilderUsage.day],
      set: { sessions: sql`${skillBuilderUsage.sessions} + 1` },
    });
  if (!row) throw new Error('skill builder session was not created');
  return asSession(row);
}

/** The session `id` if it belongs to `memberId` (and, by RLS, to the company); else null. */
export async function readSession(
  tx: CompanyTx,
  id: string,
  memberId: string,
  options: { readonly lock?: boolean } = {},
): Promise<SkillBuilderSession | null> {
  const query = tx
    .select(columns)
    .from(s)
    .where(and(eq(s.id, id), eq(s.memberId, memberId)));
  const [row] = options.lock ? await query.for('update') : await query;
  return row ? asSession(row) : null;
}

/** The runner reads by id only: the job carries the session's company and its token. */
export async function readSessionForJob(
  tx: CompanyTx,
  id: string,
): Promise<SkillBuilderSession | null> {
  const [row] = await tx.select(columns).from(s).where(eq(s.id, id));
  return row ? asSession(row) : null;
}

export type SessionPatch = {
  readonly transcript?: readonly TranscriptEntry[];
  readonly assistant?: AssistantState;
  readonly testData?: readonly TestData[];
  readonly trials?: Readonly<Record<string, TrialResult>>;
  readonly questionRound?: number;
  readonly writeNow?: boolean;
  readonly started?: boolean;
  readonly trialCount?: number;
};

/** Writes parts of the session that need no revision check, and marks it active. */
export async function patchSession(
  tx: CompanyTx,
  id: string,
  memberId: string,
  patch: SessionPatch,
  now: Date,
): Promise<boolean> {
  const set: Record<string, unknown> = { lastActiveAt: now };
  if (patch.transcript) set.transcript = patch.transcript.slice(-SKILL_BUILDER_TRANSCRIPT_MAX);
  if (patch.assistant) set.assistant = patch.assistant;
  if (patch.testData) set.testData = [...patch.testData];
  if (patch.trials) set.trials = { ...patch.trials };
  if (patch.questionRound !== undefined) set.questionRound = patch.questionRound;
  if (patch.writeNow !== undefined) set.writeNow = patch.writeNow;
  if (patch.started !== undefined) set.started = patch.started;
  if (patch.trialCount !== undefined) set.trialCount = patch.trialCount;
  const rows = await tx
    .update(s)
    .set(set)
    .where(and(eq(s.id, id), eq(s.memberId, memberId)))
    .returning({ id: s.id });
  return rows.length === 1;
}

export type DraftWrite =
  | { readonly kind: 'ok'; readonly revision: number }
  | { readonly kind: 'stale'; readonly revision: number }
  | { readonly kind: 'missing' };

/** Replaces the draft if `revision` is still the current one (D1 manual edit, D4 turn). */
export async function writeDraft(
  tx: CompanyTx,
  input: {
    readonly id: string;
    readonly memberId: string;
    readonly revision: number;
    readonly skillMd: string;
    readonly now: Date;
  },
): Promise<DraftWrite> {
  const [row] = await tx
    .update(s)
    .set({
      skillMd: input.skillMd,
      draftRevision: sql`${s.draftRevision} + 1`,
      lastActiveAt: input.now,
    })
    .where(
      and(eq(s.id, input.id), eq(s.memberId, input.memberId), eq(s.draftRevision, input.revision)),
    )
    .returning({ revision: s.draftRevision });
  if (row) return { kind: 'ok', revision: row.revision };
  const current = await readSession(tx, input.id, input.memberId);
  return current ? { kind: 'stale', revision: current.draftRevision } : { kind: 'missing' };
}

/**
 * API side of D4: reserves the session for one job. Free, or held by a job whose hold has
 * run out, or reserved more than 10 minutes ago and never claimed. False = busy.
 */
export async function reserveSession(
  tx: CompanyTx,
  input: {
    readonly id: string;
    readonly memberId: string;
    readonly token: string;
    readonly now: Date;
  },
): Promise<boolean> {
  const stale = new Date(input.now.getTime() - SKILL_BUILDER_STALE_RESERVATION_MS);
  const rows = await tx
    .update(s)
    .set({ busyToken: input.token, busySince: input.now, busyUntil: null, lastActiveAt: input.now })
    .where(
      and(
        eq(s.id, input.id),
        eq(s.memberId, input.memberId),
        sql`(${s.busyToken} IS NULL
          OR ${s.busyUntil} < ${input.now}
          OR (${s.busyUntil} IS NULL AND ${s.busySince} < ${stale}))`,
      ),
    )
    .returning({ id: s.id });
  return rows.length === 1;
}

/**
 * Runner side of D4: a job claims the session it was queued for. Only one claim per token
 * succeeds, and a replaced token claims nothing. The hold counts from now, not from queueing.
 */
export async function claimSession(
  tx: CompanyTx,
  input: { readonly id: string; readonly token: string; readonly now: Date },
): Promise<SkillBuilderSession | null> {
  const [row] = await tx
    .update(s)
    .set({ busyUntil: new Date(input.now.getTime() + SKILL_BUILDER_HOLD_MS) })
    .where(and(eq(s.id, input.id), eq(s.busyToken, input.token), sql`${s.busyUntil} IS NULL`))
    .returning(columns);
  return row ? asSession(row) : null;
}

/** Frees the session if this job's token still holds it. */
export async function releaseSession(
  tx: CompanyTx,
  input: { readonly id: string; readonly token: string; readonly now: Date },
): Promise<void> {
  await tx
    .update(s)
    .set({ busyToken: null, busySince: null, busyUntil: null, lastActiveAt: input.now })
    .where(and(eq(s.id, input.id), eq(s.busyToken, input.token)));
}

/** Adds one model call's charge to the session and to the member's day, in one statement pair (D7). */
export async function addSessionSpend(
  tx: CompanyTx,
  input: {
    readonly id: string;
    readonly memberId: string;
    readonly chargeVnd: number;
    readonly at: Date;
  },
): Promise<void> {
  if (input.chargeVnd <= 0) return;
  await tx
    .update(s)
    .set({ spentVnd: sql`${s.spentVnd} + ${input.chargeVnd}` })
    .where(and(eq(s.id, input.id), eq(s.memberId, input.memberId)));
  await tx
    .insert(skillBuilderUsage)
    .values({
      companyId: sql`app.current_company_id()`,
      memberId: input.memberId,
      day: vietnamDay(input.at),
      spentVnd: input.chargeVnd,
    })
    .onConflictDoUpdate({
      target: [skillBuilderUsage.companyId, skillBuilderUsage.memberId, skillBuilderUsage.day],
      set: { spentVnd: sql`${skillBuilderUsage.spentVnd} + ${input.chargeVnd}` },
    });
}

/** What the member has spent on the builder on the Vietnam day of `at` (D7). */
export async function spentToday(tx: CompanyTx, memberId: string, at: Date): Promise<number> {
  const [row] = await tx
    .select({ spent: skillBuilderUsage.spentVnd })
    .from(skillBuilderUsage)
    .where(
      and(eq(skillBuilderUsage.memberId, memberId), eq(skillBuilderUsage.day, vietnamDay(at))),
    );
  return row?.spent ?? 0;
}

export type SessionFile = {
  readonly path: string;
  readonly content: Buffer;
  readonly size: number;
};

/** Files of a create session, by path. */
export async function sessionFiles(tx: CompanyTx, sessionId: string): Promise<SessionFile[]> {
  return tx
    .select({
      path: skillBuilderFiles.path,
      content: skillBuilderFiles.content,
      size: skillBuilderFiles.size,
    })
    .from(skillBuilderFiles)
    .where(eq(skillBuilderFiles.sessionId, sessionId))
    .orderBy(skillBuilderFiles.path);
}

/** Adds or replaces one file of a create session. */
export async function putSessionFile(
  tx: CompanyTx,
  input: { readonly sessionId: string; readonly path: string; readonly content: Buffer },
): Promise<void> {
  await tx
    .insert(skillBuilderFiles)
    .values({
      companyId: sql`app.current_company_id()`,
      sessionId: input.sessionId,
      path: input.path,
      content: input.content,
      size: input.content.length,
    })
    .onConflictDoUpdate({
      target: [skillBuilderFiles.companyId, skillBuilderFiles.sessionId, skillBuilderFiles.path],
      set: { content: input.content, size: input.content.length, createdAt: sql`now()` },
    });
}

export async function deleteSessionFile(
  tx: CompanyTx,
  input: { readonly sessionId: string; readonly path: string },
): Promise<boolean> {
  const rows = await tx
    .delete(skillBuilderFiles)
    .where(
      and(eq(skillBuilderFiles.sessionId, input.sessionId), eq(skillBuilderFiles.path, input.path)),
    )
    .returning({ path: skillBuilderFiles.path });
  return rows.length === 1;
}

/** Sessions idle since before `cutoff`, every company: ids only (`app.skill_builder_expired`). */
export async function expiredSkillBuilderSessions(
  database: Pick<Database, 'pool'>,
  cutoff: Date,
  limit = 500,
): Promise<Array<{ companyId: string; sessionId: string }>> {
  const { rows } = await database.pool.query<{ company_id: string; session_id: string }>(
    'select company_id, session_id from app.skill_builder_expired($1, $2)',
    [cutoff, limit],
  );
  return rows.map((row) => ({ companyId: row.company_id, sessionId: row.session_id }));
}

/** Deletes usage rows older than 400 days before the Vietnam day of `now`. */
export async function cleanupSkillBuilderUsage(
  database: Pick<Database, 'pool'>,
  now: Date,
): Promise<number> {
  const { rows } = await database.pool.query<{ deleted: string }>(
    'select app.skill_builder_usage_cleanup($1::date) as deleted',
    [vietnamDay(now)],
  );
  return Number(rows[0]?.deleted ?? 0);
}

/**
 * Ends one expired session in its company's transaction (D9b). Re-checks the idle time under
 * a lock, so a session touched after the sweep listed it is kept.
 */
export async function expireSession(
  tx: CompanyTx,
  sessionId: string,
  cutoff: Date,
): Promise<boolean> {
  const [row] = await tx
    .select(columns)
    .from(s)
    .where(and(eq(s.id, sessionId), sql`${s.lastActiveAt} < ${cutoff}`))
    .for('update');
  if (!row) return false;
  await endSession(tx, asSession(row), 'expired');
  return true;
}

/** LISTEN channel of the api's skill builder listener (D4). Payload: ids only. */
export const SKILL_BUILDER_EVENTS_CHANNEL = 'skill_builder_events';

export type SkillBuilderEvent = {
  readonly companyId: string;
  readonly sessionId: string;
  readonly memberId: string;
  readonly kind: 'turn' | 'trial';
};

export async function notifySkillBuilder(tx: CompanyTx, event: SkillBuilderEvent): Promise<void> {
  await tx.execute(
    sql`select pg_notify(${SKILL_BUILDER_EVENTS_CHANNEL}, ${JSON.stringify(event)})`,
  );
}
