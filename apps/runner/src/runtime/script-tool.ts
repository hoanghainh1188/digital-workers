import {
  describeError,
  inputsWithinLimits,
  SCRIPT_ERROR_TEXTS,
  SCRIPT_INPUT_MAX_FILES,
  SCRIPT_REQUEST_MAX_CHARS,
  SCRIPT_RUNS_PER_TASK,
  SCRIPT_TOOL_TEXTS,
  SCRIPT_TRIAL_TEXTS,
  type ScriptErrorCode,
  TOOL_MESSAGES,
  wrapData,
} from '@dw/core';
import {
  addSkillRunFile,
  addTaskCharge,
  type CompanyTx,
  claimSkillRun,
  type Database,
  type EffectiveSkill,
  finishSkillRun,
  insertSkillRun,
  setSkillRunProviderRefs,
  skillBlobs,
  skillVersionFiles,
  taskScriptRunCount,
  withCompany,
} from '@dw/db';
import { and, asc, eq } from '@dw/db/drizzle';
import {
  declareTool,
  type Sandbox,
  type SandboxFile,
  SandboxRefusedError,
  type SandboxRunResult,
  type ToolSet,
} from '@dw/llm';
import { z } from 'zod';
import { MAX_SKILL_FILE_BYTES, type ToolOutput, truncateUtf8 } from './skill-tools.ts';

/**
 * Tool `run_skill_script` (change add-skill-scripts D5). Offered and checked in code: the
 * checks run in the step's transaction; the sandbox call runs after it commits, like a
 * connector read, so no transaction stays open for up to 120 seconds.
 */

export const RUN_SKILL_SCRIPT = 'run_skill_script';

/** Text files the model may write for an official worker (D5). */
const INPUT_TYPES: Readonly<Record<string, string>> = {
  csv: 'text/csv',
  tsv: 'text/tab-separated-values',
  json: 'application/json',
  txt: 'text/plain',
  md: 'text/markdown',
};
const INPUT_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;

const scriptInput = z.strictObject({
  name: z.string().min(1).max(64),
  script: z.string().min(1).max(200),
  request: z.string().min(1).max(SCRIPT_REQUEST_MAX_CHARS).optional(),
  packageInputs: z.array(z.string().min(1).max(200)).max(SCRIPT_INPUT_MAX_FILES).optional(),
  inputs: z
    .array(
      z.strictObject({
        filename: z
          .string()
          .regex(INPUT_NAME)
          .refine((name) => (name.split('.').pop()?.toLowerCase() ?? '') in INPUT_TYPES),
        content: z.string(),
      }),
    )
    .max(SCRIPT_INPUT_MAX_FILES)
    .optional(),
});

export function scriptToolSet(): ToolSet {
  return {
    [RUN_SKILL_SCRIPT]: declareTool(
      'Chạy một script trong thư mục scripts/ của kỹ năng, trong sandbox không có mạng. Trả về kết quả, danh sách file ra và nhật ký.',
      {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Tên kỹ năng' },
          script: { type: 'string', description: 'Đường dẫn script, ví dụ scripts/tinh.py' },
          request: {
            type: 'string',
            description: 'Yêu cầu cho lần chạy (tối đa 2.000 ký tự). Chỉ nhân viên số chính thức.',
          },
          packageInputs: {
            type: 'array',
            items: { type: 'string' },
            description: 'Đường dẫn file có sẵn trong gói kỹ năng, truyền làm đối số',
          },
          inputs: {
            type: 'array',
            description:
              'File văn bản bạn viết từ dữ liệu đã đọc được (.csv .tsv .json .txt .md). Chỉ nhân viên số chính thức.',
            items: {
              type: 'object',
              properties: {
                filename: { type: 'string' },
                content: { type: 'string' },
              },
              required: ['filename', 'content'],
              additionalProperties: false,
            },
          },
        },
        required: ['name', 'script'],
        additionalProperties: false,
      },
    ),
  };
}

export interface ScriptRules {
  /** The worker's model: only Anthropic has a sandbox (0.2 #287). */
  readonly provider: 'anthropic' | 'openai';
  /** Probation: sample files only, any approved version (D5). */
  readonly probation: boolean;
}

/** A skill whose scripts this worker may run now (spec "Tool chạy script do code quyết định"). */
export function scriptRunnable(skill: EffectiveSkill, rules: ScriptRules): boolean {
  return (
    skill.hasScripts &&
    rules.provider === 'anthropic' &&
    (rules.probation || skill.scriptReviewedAt !== null)
  );
}

export function scriptToolOffered(skills: readonly EffectiveSkill[], rules: ScriptRules): boolean {
  return skills.some((skill) => scriptRunnable(skill, rules));
}

/** Lines `load_skill` adds for a skill with scripts (D5). */
export function loadSkillScriptLines(
  skill: EffectiveSkill,
  scripts: readonly string[],
  rules: ScriptRules,
): string {
  const list = scripts.map((path) => `- ${path}`).join('\n');
  const note =
    rules.provider !== 'anthropic'
      ? SCRIPT_TOOL_TEXTS.modelUnavailable
      : !rules.probation && skill.scriptReviewedAt === null
        ? SCRIPT_TOOL_TEXTS.notScriptReviewed
        : rules.probation
          ? `${SCRIPT_TOOL_TEXTS.canRun} ${SCRIPT_TOOL_TEXTS.probationNote}`
          : SCRIPT_TOOL_TEXTS.canRun;
  return `${SCRIPT_TOOL_TEXTS.scriptsHeading}\n${list}\n${note}`;
}

/** Everything one run needs, read inside the step's transaction. */
export interface ScriptPlan {
  readonly skill: EffectiveSkill;
  readonly script: string;
  readonly skillFiles: { path: string; content: Buffer }[];
  readonly packageInputs: readonly string[];
  readonly inputs: readonly SandboxFile[];
  /** Official worker's request, or the fixed sentence of a probation run; null: none. */
  readonly request: string | null;
}

export type ScriptPlanResult =
  | { readonly kind: 'output'; readonly output: ToolOutput }
  | { readonly kind: 'run'; readonly plan: ScriptPlan };

const refuse = (text: string): ScriptPlanResult => ({
  kind: 'output',
  output: { ok: false, text },
});

async function versionFiles(tx: CompanyTx, versionId: string) {
  const rows = await tx
    .select({ path: skillVersionFiles.path, content: skillBlobs.content })
    .from(skillVersionFiles)
    .innerJoin(
      skillBlobs,
      and(
        eq(skillBlobs.companyId, skillVersionFiles.companyId),
        eq(skillBlobs.sha256, skillVersionFiles.sha256),
      ),
    )
    .where(eq(skillVersionFiles.versionId, versionId))
    .orderBy(asc(skillVersionFiles.path));
  return rows.map((row) => ({ path: row.path, content: Buffer.from(row.content) }));
}

/**
 * The checks of D5, in order: skill in effect, script in the version, worker status rules,
 * runs left in the Task, sizes. `pending` counts calls of this step already planned.
 */
export async function planScriptRun(
  tx: CompanyTx,
  input: {
    readonly skills: readonly EffectiveSkill[];
    readonly rules: ScriptRules;
    readonly taskId: string;
    readonly pending: number;
  },
  raw: unknown,
): Promise<ScriptPlanResult> {
  const parsed = scriptInput.safeParse(raw);
  if (!parsed.success) return refuse(TOOL_MESSAGES.badInput);
  const call = parsed.data;
  const skill = input.skills.find((item) => item.name === call.name);
  if (!skill) return refuse(TOOL_MESSAGES.noSuchSkill);
  if (input.rules.provider !== 'anthropic') return refuse(SCRIPT_TOOL_TEXTS.modelUnavailable);
  const files = skill.hasScripts ? await versionFiles(tx, skill.versionId) : [];
  if (!call.script.startsWith('scripts/') || !files.some((file) => file.path === call.script)) {
    return refuse(SCRIPT_ERROR_TEXTS.script_not_found);
  }
  if (input.rules.probation && (call.inputs?.length || call.request)) {
    return refuse(SCRIPT_TOOL_TEXTS.probationSampleOnly);
  }
  if (!input.rules.probation && skill.scriptReviewedAt === null) {
    return refuse(SCRIPT_TOOL_TEXTS.notScriptReviewed);
  }
  if ((await taskScriptRunCount(tx, input.taskId)) + input.pending >= SCRIPT_RUNS_PER_TASK) {
    return refuse(SCRIPT_TOOL_TEXTS.tooManyRuns);
  }
  const packageInputs = call.packageInputs ?? [];
  if (packageInputs.some((path) => !files.some((file) => file.path === path))) {
    return refuse(TOOL_MESSAGES.noSuchFile);
  }
  const inputs: SandboxFile[] = (call.inputs ?? []).map((file) => ({
    filename: file.filename,
    mediaType: INPUT_TYPES[file.filename.split('.').pop()?.toLowerCase() ?? ''] ?? 'text/plain',
    content: Buffer.from(file.content, 'utf8'),
  }));
  if (
    new Set(inputs.map((file) => file.filename)).size !== inputs.length ||
    !inputsWithinLimits(inputs.map((file) => file.content.length))
  ) {
    return refuse(SCRIPT_ERROR_TEXTS.input_too_large);
  }
  return {
    kind: 'run',
    plan: {
      skill,
      script: call.script,
      skillFiles: files,
      packageInputs,
      inputs,
      // Probation: a fixed sentence, never free text (D5, #292).
      request: input.rules.probation
        ? SCRIPT_TRIAL_TEXTS.probationInstruction
        : (call.request ?? null),
    },
  };
}

/** What a run gives the loop: the tool result, its charge, and whether the Task must stop. */
export interface ScriptOutcome {
  readonly output: ToolOutput;
  readonly chargeVnd: number;
  /** Task ends: script past its deadline (D2), or no credit left (spec "Hết credit"). */
  readonly fatal: 'script_timeout' | 'credit_exhausted' | null;
  /** A run happened: its log and outputs are private data (D5). */
  readonly ran: boolean;
}

export interface ScriptRunContext {
  readonly database: Pick<Database, 'db'>;
  readonly sandbox: Sandbox;
  readonly model: { readonly provider: 'anthropic' | 'openai'; readonly id: string };
  readonly companyId: string;
  readonly workerId: string;
  readonly taskId: string;
  readonly logger: { readonly warn: (details: object, message: string) => void };
}

const label = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9/._-]/g, '-')
    .slice(0, 100);

const isText = (mediaType: string) => {
  const base = mediaType.split(';')[0]?.trim() ?? '';
  return base.startsWith('text/') || base === 'application/json';
};

function resultText(
  runId: string,
  result: SandboxRunResult,
  outputs: readonly { id: string; file: SandboxFile }[],
): string {
  const lines: string[] = [SCRIPT_TOOL_TEXTS.status[result.status]];
  if (result.errorCode && result.status === 'succeeded') {
    lines.push(SCRIPT_ERROR_TEXTS[result.errorCode]);
  }
  if (outputs.length === 0) {
    lines.push(SCRIPT_TOOL_TEXTS.noOutputs);
  } else {
    lines.push(SCRIPT_TOOL_TEXTS.outputsHeading);
    for (const { id, file } of outputs) {
      lines.push(
        `- ${file.filename} (${file.content.length} byte, ${file.mediaType}): [[file:${id}]]`,
      );
    }
    for (const { file } of outputs) {
      if (!isText(file.mediaType)) continue;
      const { text } = truncateUtf8(file.content, MAX_SKILL_FILE_BYTES);
      lines.push(wrapData(`script:${runId}/${label(file.filename)}`, text));
    }
    lines.push(SCRIPT_TOOL_TEXTS.sendLinkHint);
  }
  if (result.logTail) {
    lines.push(SCRIPT_TOOL_TEXTS.logHeading, wrapData(`script:${runId}/log`, result.logTail));
  }
  return lines.join('\n');
}

const refusedOutcome = (code: ScriptErrorCode): ScriptOutcome => ({
  output: { ok: false, text: SCRIPT_ERROR_TEXTS[code] },
  chargeVnd: 0,
  fatal: code === 'insufficient_credit' ? 'credit_exhausted' : null,
  ran: false,
});

/**
 * Runs a planned script after the step committed (D1, D5): prechecks first, so a refused run
 * leaves no `SkillRun`; then the row, the sandbox call, the outputs and the Task's charge.
 */
export async function executeScriptRun(
  ctx: ScriptRunContext,
  plan: ScriptPlan,
  deadline: Date,
  abortSignal?: AbortSignal,
): Promise<ScriptOutcome> {
  const inCompany = <T>(fn: (tx: CompanyTx) => Promise<T>) =>
    withCompany(ctx.database, ctx.companyId, fn);
  try {
    await ctx.sandbox.precheck({
      companyId: ctx.companyId,
      model: ctx.model,
      script: plan.script,
      skillPaths: plan.skillFiles.map((file) => file.path),
      inputSizes: plan.inputs.map((file) => file.content.length),
    });
  } catch (error) {
    if (error instanceof SandboxRefusedError) return refusedOutcome(error.code);
    throw error;
  }
  const runId = await inCompany(async (tx) => {
    const run = await insertSkillRun(tx, {
      skillId: plan.skill.skillId,
      skillVersionId: plan.skill.versionId,
      script: plan.script,
      workerId: ctx.workerId,
      taskId: ctx.taskId,
      request: plan.request,
    });
    // Taken at once: the sweep measures a Task's run from here (D9).
    await claimSkillRun(tx, run.id);
    for (const file of plan.inputs) {
      await addSkillRunFile(tx, { runId: run.id, direction: 'in', ...file });
    }
    return run.id;
  });

  let result: SandboxRunResult;
  try {
    result = await ctx.sandbox.run({
      companyId: ctx.companyId,
      workerId: ctx.workerId,
      taskId: ctx.taskId,
      runId,
      model: ctx.model,
      skillFiles: plan.skillFiles,
      skillDescription: plan.skill.description,
      script: plan.script,
      packageInputs: plan.packageInputs,
      inputs: plan.inputs,
      request: plan.request,
      deadline,
      ...(abortSignal ? { abortSignal } : {}),
      onProviderRefs: (refs) => inCompany((tx) => setSkillRunProviderRefs(tx, runId, refs)),
    });
  } catch (error) {
    const code: ScriptErrorCode =
      error instanceof SandboxRefusedError ? error.code : 'provider_error';
    if (!(error instanceof SandboxRefusedError)) {
      ctx.logger.warn({ runId, error: describeError(error) }, 'script run failed');
    }
    await inCompany((tx) =>
      finishSkillRun(tx, runId, {
        status: 'failed',
        errorCode: code,
        chargeMicroVnd: 0n,
        cleanupPending: false,
      }),
    );
    return refusedOutcome(code);
  }

  const outputs = await inCompany(async (tx) => {
    await finishSkillRun(tx, runId, {
      status: result.status,
      errorCode: result.errorCode,
      logTail: result.logTail || null,
      chargeMicroVnd: result.chargeMicroVnd,
      cleanupPending: result.cleanupPending,
    });
    const saved: { id: string; file: SandboxFile }[] = [];
    for (const file of result.outputs) {
      saved.push({ id: await addSkillRunFile(tx, { runId, direction: 'out', ...file }), file });
    }
    if (result.chargeVnd > 0) await addTaskCharge(tx, ctx.taskId, result.chargeVnd);
    return saved;
  });
  return {
    output: { ok: result.status === 'succeeded', text: resultText(runId, result, outputs) },
    chargeVnd: result.chargeVnd,
    fatal: result.status === 'timed_out' ? 'script_timeout' : null,
    ran: true,
  };
}
