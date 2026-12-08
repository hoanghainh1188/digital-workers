import { CONNECTOR_ACTIONS, CONNECTORS } from '@dw/connectors';
import {
  buildSystemPrompt,
  type TaskLimits,
  TOOL_MESSAGES,
  truncatedFileNote,
  wrapData,
} from '@dw/core';
import {
  addSessionSpend,
  type CompanyTx,
  claimSession,
  companies,
  patchSession,
  type SkillBuilderSession,
  spentToday,
  type TrialResult,
  type TrialStep,
  withCompany,
} from '@dw/db';
import { eq } from '@dw/db/drizzle';
import type { SkillBuilderJob } from '@dw/db/queue';
import { declareTool, type ToolSet } from '@dw/llm';
import { isScriptPath, parseSkillMd } from '@dw/skills';
import { type LoopResult, runLoop } from '../runtime/loop.ts';
import type { LoopSink } from '../runtime/sink.ts';
import {
  MAX_SKILL_FILE_BYTES,
  SKILL_TOOL_NAMES,
  skillToolSet,
  type ToolOutput,
  truncateUtf8,
} from '../runtime/skill-tools.ts';
import {
  attachedFiles,
  finishJob,
  isTextMedia,
  type SkillBuilderDeps,
  type SkillBuilderErrorCode,
  type SourceFile,
  sourceLabel,
} from './common.ts';

/**
 * A trial run of the session's draft (change add-skill-builder-vi D5): the worker runtime's own
 * loop, prompt and limits, with a sink that writes no Task and simulates every connector and
 * action tool. No grant, no Approval, no network: the trial never reaches a connector's code.
 */

/** Profile of the stand-in worker (D5): official, no department. */
const TRIAL_WORKER_NAME = 'Nhân viên số chạy thử';

/** Every connector tool at every level (D5): the trial worker is shown full access. */
const TRIAL_CONNECTOR_TOOLS = CONNECTORS.flatMap((connector) => connector.tools);

function trialToolSet(): ToolSet {
  return {
    ...skillToolSet(),
    ...Object.fromEntries(
      TRIAL_CONNECTOR_TOOLS.map((tool) => [
        tool.name,
        declareTool(tool.description, tool.inputSchema),
      ]),
    ),
  };
}

const actionLabel = (toolName: string): string | null =>
  CONNECTOR_ACTIONS.find((action) => action.toolName === toolName)?.label ?? null;

/** What a simulated tool answers (D5): the test data for reads, a fixed line for writes. */
export function simulatedOutput(toolName: string, toolData: string): ToolOutput | null {
  const tool = TRIAL_CONNECTOR_TOOLS.find((item) => item.name === toolName);
  if (!tool) return null;
  const label = tool.action ? actionLabel(toolName) : null;
  if (tool.action || label) {
    return {
      ok: true,
      text: `Đã giả lập ${label ?? 'hành động này'}, không có gì được ghi hay gửi.`,
    };
  }
  return { ok: true, text: wrapData(`gia-lap:${sourceLabel(toolName)}`, toolData) };
}

type TrialSource = {
  readonly name: string;
  readonly skillMd: string;
  readonly files: readonly SourceFile[];
};

/** `load_skill` / `read_skill_file` on the session's draft and its real files (D5). */
function trialSkillTool(source: TrialSource, toolName: string, input: unknown): ToolOutput {
  const params = (input ?? {}) as { name?: unknown; path?: unknown };
  if (params.name !== source.name) return { ok: false, text: TOOL_MESSAGES.noSuchSkill };
  if (toolName === 'load_skill') {
    const list =
      source.files.length === 0
        ? 'Không có file đính kèm.'
        : source.files.map((file) => `- ${file.path} (${file.size} byte)`).join('\n');
    return { ok: true, text: `${source.skillMd}\n\n## File đính kèm\n${list}` };
  }
  if (typeof params.path !== 'string') return { ok: false, text: TOOL_MESSAGES.badInput };
  const path = params.path;
  if (isScriptPath(path)) return { ok: false, text: TOOL_MESSAGES.unreadableFile };
  const file = source.files.find((item) => item.path === path);
  if (!file) return { ok: false, text: TOOL_MESSAGES.noSuchFile };
  if (!isTextMedia(file.mediaType)) return { ok: false, text: TOOL_MESSAGES.unreadableFile };
  const { text, remainingBytes } = truncateUtf8(file.bytes, MAX_SKILL_FILE_BYTES);
  const wrapped = wrapData(`skill:${source.name}/${sourceLabel(path)}`, text);
  const note = remainingBytes > 0 ? `\n${truncatedFileNote(Math.ceil(remainingBytes / 1024))}` : '';
  return { ok: true, text: `${wrapped}${note}` };
}

const SKILL_TOOLS = new Set<string>(SKILL_TOOL_NAMES);

/**
 * The trial's sink (D5): a step's charge goes to the session and the member's day; every tool
 * call is answered here and listed. No `connectors` or `actions`: nothing real can run.
 */
export function trialSink(input: {
  readonly session: Pick<SkillBuilderSession, 'id' | 'memberId'>;
  readonly source: TrialSource;
  readonly toolData: string;
  readonly steps: TrialStep[];
  readonly startedAtMs: number;
  readonly clock: () => number;
  readonly now: () => Date;
}): LoopSink {
  const step = (tool: string, simulated: boolean) =>
    input.steps.push({ tool, simulated, ms: Math.max(0, input.clock() - input.startedAtMs) });
  return {
    recordStep: async (tx, chargeVnd) => {
      await addSessionSpend(tx, {
        id: input.session.id,
        memberId: input.session.memberId,
        chargeVnd,
        at: input.now(),
      });
      return true;
    },
    runSkillTool: async (_tx, toolName, toolInput) => {
      if (SKILL_TOOLS.has(toolName)) {
        step(toolName, false);
        return trialSkillTool(input.source, toolName, toolInput);
      }
      const simulated = simulatedOutput(toolName, input.toolData);
      step(toolName, simulated !== null);
      return simulated ?? { ok: false, text: TOOL_MESSAGES.noSuchTool };
    },
    onSkillLoaded: async () => {},
  };
}

export type TrialDeps = SkillBuilderDeps & {
  /** The Task limits of #123: steps, seconds and charge per run. */
  readonly taskLimits: TaskLimits;
  /** Process clock for the time limit (tests pass a fake). */
  readonly clock?: () => number;
};

/** The stop reason a trial shows (D5): the loop's, or the cap that set its charge limit. */
function stopReason(result: LoopResult, chargeCap: 'task' | 'session_cap' | 'daily_cap'): string {
  if (result.kind === 'answer') return 'answer';
  if (result.kind === 'stopped') {
    return result.reason === 'max_charge' && chargeCap !== 'task' ? chargeCap : result.reason;
  }
  return 'error';
}

async function companyName(tx: CompanyTx, companyId: string): Promise<string> {
  const [row] = await tx
    .select({ name: companies.name })
    .from(companies)
    .where(eq(companies.id, companyId));
  return row?.name ?? '';
}

export function createTrialJob(deps: TrialDeps) {
  const now = deps.now ?? (() => new Date());
  const clock = deps.clock ?? Date.now;

  async function record(
    job: SkillBuilderJob & { kind: 'trial' },
    session: SkillBuilderSession,
    patch: { trial?: TrialResult; error?: SkillBuilderErrorCode; trialCount?: number },
  ) {
    await withCompany(deps.database, job.companyId, (tx) =>
      patchSession(
        tx,
        session.id,
        session.memberId,
        {
          ...(patch.trial ? { trials: { ...session.trials, [job.testDataId]: patch.trial } } : {}),
          ...(patch.error ? { assistant: { ...session.assistant, error: patch.error } } : {}),
          ...(patch.trialCount !== undefined ? { trialCount: patch.trialCount } : {}),
        },
        now(),
      ),
    );
  }

  return async function runTrial(job: SkillBuilderJob & { kind: 'trial' }): Promise<void> {
    const session = await withCompany(deps.database, job.companyId, (tx) =>
      claimSession(tx, { id: job.sessionId, token: job.token, now: now() }),
    );
    if (!session) return;
    try {
      const testData = session.testData.find((set) => set.id === job.testDataId);
      // The 10-run cap holds here too, even if the api was bypassed (D7).
      if (!testData || session.trialCount >= deps.limits.maxTrials) {
        await record(job, session, { error: 'trial_cap' });
        return;
      }
      const prepared = await withCompany(deps.database, job.companyId, async (tx) => ({
        today: await spentToday(tx, session.memberId, now()),
        files: await attachedFiles(tx, session),
        company: await companyName(tx, job.companyId),
      }));
      const sessionLeft = deps.limits.maxVnd - session.spentVnd;
      const dayLeft = deps.limits.maxVndPerDay - prepared.today;
      if (sessionLeft <= 0 || dayLeft <= 0) {
        await record(job, session, { error: sessionLeft <= 0 ? 'session_cap' : 'daily_cap' });
        return;
      }
      // The run's charge limit is the smallest of the three; checked before every step (#123).
      const maxChargeVnd = Math.min(deps.taskLimits.maxChargeVnd, sessionLeft, dayLeft);
      const chargeCap =
        maxChargeVnd === deps.taskLimits.maxChargeVnd
          ? 'task'
          : maxChargeVnd === sessionLeft
            ? 'session_cap'
            : 'daily_cap';
      await record(job, session, { trialCount: session.trialCount + 1 });

      const frontmatter = parseSkillMd(session.skillMd).frontmatter;
      const name = typeof frontmatter?.name === 'string' ? frontmatter.name : 'ky-nang-moi';
      const description =
        typeof frontmatter?.description === 'string' ? frontmatter.description : '';
      const steps: TrialStep[] = [];
      const startedAtMs = clock();
      const sink = trialSink({
        session,
        source: { name, skillMd: session.skillMd, files: prepared.files },
        toolData: testData.toolData,
        steps,
        startedAtMs,
        clock,
        now,
      });
      const before = session.spentVnd;
      const result = await runLoop(
        {
          database: deps.database,
          gateway: deps.gateway,
          model: deps.workerModel,
          limits: { ...deps.taskLimits, maxChargeVnd },
          logger: deps.logger,
          now: clock,
        },
        {
          companyId: job.companyId,
          workerId: null,
          taskId: null,
          system: buildSystemPrompt(
            {
              workerName: TRIAL_WORKER_NAME,
              companyName: prepared.company,
              departmentName: '',
              jobDescription: '',
              voicePreset: null,
              voiceCustom: null,
              status: 'active',
            },
            [{ name, description }],
            now(),
          ),
          messages: [{ role: 'user', content: testData.input }],
          tools: trialToolSet(),
          startedAtMs,
          sink,
        },
      );
      const after = await withCompany(deps.database, job.companyId, (tx) =>
        tx.query.skillBuilderSessions.findFirst({
          columns: { spentVnd: true },
          where: (table, { eq: is }) => is(table.id, session.id),
        }),
      );
      const scripts = prepared.files.some((file) => isScriptPath(file.path));
      await record(job, session, {
        trialCount: session.trialCount + 1,
        trial: {
          steps,
          answer:
            result.kind === 'answer'
              ? result.text
              : result.kind === 'stopped'
                ? result.partialText
                : '',
          stopReason:
            result.kind === 'stopped' && result.reason === 'credit_exhausted'
              ? 'credit_exhausted'
              : stopReason(result, chargeCap),
          chargeVnd: (after?.spentVnd ?? before) - before,
          notes: scripts ? ['scripts_not_run'] : [],
          at: now().toISOString(),
        },
      });
    } finally {
      await finishJob(deps.database, job, session.memberId, 'trial', now());
    }
  };
}
