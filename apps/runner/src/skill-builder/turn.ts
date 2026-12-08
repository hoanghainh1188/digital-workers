import { randomUUID } from 'node:crypto';
import { describeError, wrapData } from '@dw/core';
import {
  addSessionSpend,
  claimSession,
  patchSession,
  readSkillBuilderModel,
  SKILL_BUILDER_TEST_DATA_LIMITS,
  type SkillBuilderSession,
  type TestData,
  type TranscriptEntry,
  withCompany,
  writeDraft,
} from '@dw/db';
import type { SkillBuilderJob } from '@dw/db/queue';
import { CreditExhaustedError, declareTool, type GenerateResult } from '@dw/llm';
import { buildDraft, MAX_SKILL_MD_BYTES, mergeManualEdit, parseSkillMd } from '@dw/skills';
import { z } from 'zod';
import {
  attachedFiles,
  capReached,
  filesAsData,
  finishJob,
  type SkillBuilderDeps,
  type SkillBuilderErrorCode,
} from './common.ts';
import { SKILL_BUILDER_SYSTEM_PROMPT, turnInstruction } from './prompt.ts';

/**
 * One assistant turn of a skill builder session (change add-skill-builder-vi D1, D2, D6, D7,
 * D12). The model may only call `reply`; code renders SKILL.md from its data, so every draft
 * passes the SKILL.md checks, and a reply that does not fit keeps the previous draft.
 */

export const TURN_MAX_OUTPUT_TOKENS = 4_096;
export const MAX_QUESTIONS = 3;
export const MAX_QUESTION_ROUNDS = 3;
export const MAX_TEST_DATA = SKILL_BUILDER_TEST_DATA_LIMITS.sets;
export const ASSISTANT_TEST_DATA = 2;
const UNDERSTOOD_MAX = 600;
const QUESTION_MAX = 300;
export const TEST_DATA_LIMITS = SKILL_BUILDER_TEST_DATA_LIMITS;

const REPLY_TOOL = 'reply';

const lines = { type: 'array', items: { type: 'string' } } as const;
const replyTool = declareTool(
  'Trả lời người dùng: điều bạn hiểu, câu hỏi (nếu còn lượt), bản nháp kỹ năng và dữ liệu giả.',
  {
    type: 'object',
    properties: {
      understood: { type: 'string', description: '"Mình hiểu là: …", tối đa 600 ký tự' },
      questions: { ...lines, description: 'Tối đa 3 câu hỏi; để trống khi không còn lượt hỏi' },
      draft: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          title: { type: 'string' },
          description: { type: 'string' },
          whenToUse: lines,
          needs: lines,
          steps: lines,
          mustNot: lines,
          output: lines,
          missing: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                section: {
                  type: 'string',
                  enum: ['whenToUse', 'needs', 'steps', 'mustNot', 'output'],
                },
                question: { type: 'string' },
              },
              required: ['section', 'question'],
              additionalProperties: false,
            },
          },
        },
        required: [
          'name',
          'title',
          'description',
          'whenToUse',
          'needs',
          'steps',
          'mustNot',
          'output',
          'missing',
        ],
        additionalProperties: false,
      },
      testData: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            label: { type: 'string' },
            input: { type: 'string' },
            toolData: { type: 'string' },
          },
          required: ['label', 'input', 'toolData'],
          additionalProperties: false,
        },
      },
    },
    required: ['understood', 'questions'],
    additionalProperties: false,
  },
);

const clip = (text: string, max: number) => (text.length <= max ? text : text.slice(0, max));

/** The reply's loose shape: everything past it is checked and cut by code. */
const ReplyShape = z.object({
  understood: z.string(),
  questions: z.array(z.unknown()).default([]),
  draft: z.unknown().optional(),
  testData: z.array(z.unknown()).optional(),
});

const TestDataShape = z.object({ label: z.string(), input: z.string(), toolData: z.string() });

export type TurnReply = {
  readonly understood: string;
  readonly questions: readonly string[];
  readonly draft: unknown;
  readonly testData: ReadonlyArray<Omit<TestData, 'id' | 'author'>>;
};

/** The `reply` call of a model answer, cut to the limits; null when it does not fit. */
export function readReply(result: Pick<GenerateResult, 'toolCalls'>): TurnReply | null {
  const call = result.toolCalls.find((item) => item.toolName === REPLY_TOOL);
  const parsed = ReplyShape.safeParse(call?.input);
  if (!parsed.success) return null;
  const questions = parsed.data.questions
    .filter((item): item is string => typeof item === 'string')
    .map((item) => clip(item.trim(), QUESTION_MAX))
    .filter((item) => item !== '');
  const testData = (parsed.data.testData ?? []).flatMap((item) => {
    const set = TestDataShape.safeParse(item);
    return set.success ? [fitTestData(set.data)] : [];
  });
  return {
    understood: clip(parsed.data.understood.trim(), UNDERSTOOD_MAX),
    questions,
    draft: parsed.data.draft,
    testData,
  };
}

/** One test data set within its limits: label 80, input 2.000, tool data 6.000, all 8 KB (D6). */
export function fitTestData(set: {
  readonly label: string;
  readonly input: string;
  readonly toolData: string;
}): Omit<TestData, 'id' | 'author'> {
  const label = clip(set.label.trim(), TEST_DATA_LIMITS.label) || 'Bộ dữ liệu';
  const input = clip(set.input, TEST_DATA_LIMITS.input);
  let toolData = clip(set.toolData, TEST_DATA_LIMITS.toolData);
  const bytes = () => Buffer.byteLength(label + input + toolData);
  while (bytes() > TEST_DATA_LIMITS.total && toolData.length > 0) {
    toolData = toolData.slice(0, Math.floor(toolData.length * 0.9));
  }
  return { label, input, toolData };
}

/** Is this turn the last that may ask (D2)? After it, questions are dropped. */
export function isFinalTurn(
  session: Pick<SkillBuilderSession, 'questionRound' | 'writeNow'>,
  turn: string,
): boolean {
  return turn === 'write_now' || session.writeNow || session.questionRound >= MAX_QUESTION_ROUNDS;
}

/** The user's words so far, as data, and the assistant's own past questions as plain text. */
function history(transcript: readonly TranscriptEntry[]): string[] {
  return transcript.map((entry) => {
    if (entry.role === 'assistant') return `Trợ lý đã trả lời: ${entry.text}`;
    if (entry.kind === 'story') return wrapData('user_story', entry.text);
    return wrapData('user_answer', entry.text);
  });
}

function nameOf(skillMd: string): string | undefined {
  const name = parseSkillMd(skillMd).frontmatter?.name;
  return typeof name === 'string' ? name : undefined;
}

/** Keeps sections the user added by hand (D1) when the merge still fits; else the frame. */
function withManualSections(current: string, rendered: string): string {
  const merged = mergeManualEdit(current, rendered);
  const fits =
    Buffer.byteLength(merged) <= MAX_SKILL_MD_BYTES && parseSkillMd(merged).frontmatter !== null;
  return fits ? merged : rendered;
}

type TurnOutcome = {
  readonly skillMd: string | null;
  readonly patch: Parameters<typeof patchSession>[3];
};

/** Applies a reply to the session (D1, D2, D6). Pure apart from ids. */
export function applyReply(
  session: SkillBuilderSession,
  turn: SkillBuilderJob & { kind: 'turn' },
  reply: TurnReply | null,
  now: Date,
): TurnOutcome {
  const final = isFinalTurn(session, turn.turn);
  if (!reply) {
    return {
      skillMd: null,
      patch: {
        assistant: { ...session.assistant, error: 'reply_error' satisfies SkillBuilderErrorCode },
        ...(turn.turn === 'write_now' ? { writeNow: true } : {}),
      },
    };
  }
  const fixedName = session.mode === 'edit' ? nameOf(session.skillMd) : undefined;
  const built =
    reply.draft === undefined
      ? null
      : buildDraft(reply.draft, session.skillMd, fixedName ? { fixedName } : {});
  const skillMd = built?.ok ? withManualSections(session.skillMd, built.skillMd) : null;
  const questions = final ? [] : reply.questions.slice(0, MAX_QUESTIONS);
  const questionRound =
    !final && questions.length > 0
      ? Math.min(MAX_QUESTION_ROUNDS, session.questionRound + 1)
      : session.questionRound;
  const testData = nextTestData(session, turn.turn, built?.ok ? built.draft.needs : [], reply);
  const text = [reply.understood, ...questions.map((q, i) => `${i + 1}. ${q}`)].join('\n');
  const entry: TranscriptEntry = { role: 'assistant', kind: 'reply', text, at: now.toISOString() };
  return {
    skillMd,
    patch: {
      assistant: {
        understood: reply.understood,
        questions,
        error: built && !built.ok ? 'reply_error' : null,
      },
      transcript: [...session.transcript, entry],
      questionRound,
      ...(turn.turn === 'write_now' ? { writeNow: true } : {}),
      ...(testData ? { testData } : {}),
    },
  };
}

/**
 * Test data after this turn (D6): 2 assistant sets the first time "Cần có" has content, or on
 * a `test_data` turn, which replaces the assistant's sets and keeps the user's. At most 5.
 */
function nextTestData(
  session: SkillBuilderSession,
  turn: string,
  needs: readonly string[],
  reply: TurnReply,
): TestData[] | null {
  const hasAssistantSets = session.testData.some((set) => set.author === 'assistant');
  const wanted = turn === 'test_data' || (!hasAssistantSets && needs.some((n) => n.trim()));
  if (!wanted || reply.testData.length === 0) return null;
  const users = session.testData.filter((set) => set.author === 'user');
  const kept = turn === 'test_data' ? users : session.testData;
  const room = Math.max(0, MAX_TEST_DATA - kept.length);
  const fresh = reply.testData
    .slice(0, Math.min(ASSISTANT_TEST_DATA, room))
    .map((set) => ({ ...set, id: randomUUID(), author: 'assistant' as const }));
  return fresh.length === 0 ? null : [...kept, ...fresh];
}

/** The user message of a turn: everything from the user is data (D12). */
async function turnMessage(
  deps: SkillBuilderDeps,
  job: SkillBuilderJob & { kind: 'turn' },
  session: SkillBuilderSession,
): Promise<string> {
  const files = await withCompany(deps.database, job.companyId, (tx) => attachedFiles(tx, session));
  const final = isFinalTurn(session, job.turn);
  const wantsTestData =
    job.turn === 'test_data' || !session.testData.some((set) => set.author === 'assistant');
  return [
    ...history(session.transcript),
    ...filesAsData(files),
    wrapData('current_draft', session.skillMd),
    turnInstruction({
      turn: job.turn,
      mode: session.mode,
      roundsLeft: final ? 0 : MAX_QUESTION_ROUNDS - session.questionRound,
      wantsTestData,
    }),
  ].join('\n\n');
}

export function createTurnJob(deps: SkillBuilderDeps) {
  const now = deps.now ?? (() => new Date());

  async function call(
    job: SkillBuilderJob & { kind: 'turn' },
    session: SkillBuilderSession,
  ): Promise<GenerateResult | SkillBuilderErrorCode> {
    const model = (await readSkillBuilderModel(deps.database.db)) ?? deps.workerModel;
    const content = await turnMessage(deps, job, session);
    try {
      return await deps.gateway.generate({
        companyId: job.companyId,
        workerId: null,
        taskId: null,
        model,
        system: SKILL_BUILDER_SYSTEM_PROMPT,
        messages: [{ role: 'user', content }],
        tools: { [REPLY_TOOL]: replyTool },
        toolChoice: { toolName: REPLY_TOOL },
        maxOutputTokens: TURN_MAX_OUTPUT_TOKENS,
      });
    } catch (error) {
      if (error instanceof CreditExhaustedError) return 'credit_exhausted';
      deps.logger.warn(
        { error: describeError(error), sessionId: job.sessionId },
        'skill builder turn failed',
      );
      return 'model_error';
    }
  }

  /** Runs one turn job. Never throws for an expected outcome: the session shows it. */
  return async function runTurn(job: SkillBuilderJob & { kind: 'turn' }): Promise<void> {
    const session = await withCompany(deps.database, job.companyId, (tx) =>
      claimSession(tx, { id: job.sessionId, token: job.token, now: now() }),
    );
    // A replaced token, a duplicate job or a deleted session: nothing to do (D4).
    if (!session) return;
    try {
      const cap = await withCompany(deps.database, job.companyId, (tx) =>
        capReached(tx, session, session.spentVnd, deps.limits, now()),
      );
      const result = cap ?? (await call(job, session));
      await withCompany(deps.database, job.companyId, async (tx) => {
        if (typeof result === 'string') {
          await patchSession(
            tx,
            session.id,
            session.memberId,
            { assistant: { ...session.assistant, error: result } },
            now(),
          );
          return;
        }
        // The model ran: the call is paid for, whatever its answer (D1).
        await addSessionSpend(tx, {
          id: session.id,
          memberId: session.memberId,
          chargeVnd: result.chargeVnd,
          at: now(),
        });
        const outcome = applyReply(session, job, readReply(result), now());
        if (outcome.skillMd !== null && outcome.skillMd !== session.skillMd) {
          // A manual edit since the claim wins: the assistant's draft is dropped (D1).
          await writeDraft(tx, {
            id: session.id,
            memberId: session.memberId,
            revision: session.draftRevision,
            skillMd: outcome.skillMd,
            now: now(),
          });
        }
        await patchSession(tx, session.id, session.memberId, outcome.patch, now());
      });
    } finally {
      await finishJob(deps.database, job, session.memberId, 'turn', now());
    }
  };
}
