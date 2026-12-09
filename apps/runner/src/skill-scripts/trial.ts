import { describeError, SCRIPT_STOP_POLL_MS, type ScriptErrorCode, scriptDeadline } from '@dw/core';
import {
  addSkillRunFile,
  type CompanyTx,
  claimSkillRun,
  type Database,
  finishSkillRun,
  isStopRequested,
  type SkillRunRow,
  setSkillRunProviderRefs,
  skillBlobs,
  skillRunFiles,
  skillVersionFiles,
  skillVersions,
  withCompany,
} from '@dw/db';
import { and, asc, eq } from '@dw/db/drizzle';
import type { SkillScriptJob } from '@dw/db/queue';
import {
  type ProviderRefs,
  type Sandbox,
  SandboxRefusedError,
  type SandboxRunResult,
} from '@dw/llm';

/**
 * Job `skill-script.trial` (change add-skill-scripts D9): one trial run of a review's script
 * with the reviewer's fake files. The job carries ids only; everything is read here. No Task,
 * no Approval, no message, no connector: the run's CostEntry has neither worker nor Task.
 */

export type ScriptJobLogger = {
  readonly info: (details: object, message: string) => void;
  readonly warn: (details: object, message: string) => void;
  readonly error: (details: object, message: string) => void;
};

export type ScriptJobDeps = {
  readonly database: Database;
  readonly sandbox: Sandbox;
  /** `WORKER_MODEL`: the model that drives the code execution tool. */
  readonly workerModel: { readonly provider: 'anthropic' | 'openai'; readonly id: string };
  readonly logger: ScriptJobLogger;
  readonly now?: () => Date;
  /** Stop flag poll interval; 2 seconds (D9). */
  readonly stopPollMs?: number;
};

type TrialInputs = {
  readonly run: SkillRunRow;
  readonly description: string;
  readonly skillFiles: { path: string; content: Buffer }[];
  readonly inputs: { filename: string; mediaType: string; content: Buffer }[];
};

/** Takes the run (D9) and reads what it needs; null when it is not this job's to run. */
async function loadTrial(tx: CompanyTx, runId: string): Promise<TrialInputs | null> {
  const run = await claimSkillRun(tx, runId);
  if (!run?.reviewId) return null;
  const [version] = await tx
    .select({ description: skillVersions.description })
    .from(skillVersions)
    .where(eq(skillVersions.id, run.skillVersionId));
  if (!version) return null;
  const files = await tx
    .select({ path: skillVersionFiles.path, content: skillBlobs.content })
    .from(skillVersionFiles)
    .innerJoin(
      skillBlobs,
      and(
        eq(skillBlobs.companyId, skillVersionFiles.companyId),
        eq(skillBlobs.sha256, skillVersionFiles.sha256),
      ),
    )
    .where(eq(skillVersionFiles.versionId, run.skillVersionId))
    .orderBy(asc(skillVersionFiles.path));
  const inputs = await tx
    .select({
      filename: skillRunFiles.filename,
      mediaType: skillRunFiles.mediaType,
      content: skillRunFiles.content,
    })
    .from(skillRunFiles)
    .where(and(eq(skillRunFiles.runId, run.id), eq(skillRunFiles.direction, 'in')))
    .orderBy(asc(skillRunFiles.createdAt));
  return {
    run,
    description: version.description,
    skillFiles: files.map((file) => ({ path: file.path, content: Buffer.from(file.content) })),
    inputs: inputs.flatMap((file) =>
      file.content
        ? [{ filename: file.filename, mediaType: file.mediaType, content: file.content }]
        : [],
    ),
  };
}

const refused = (code: ScriptErrorCode): SandboxRunResult => ({
  status: 'failed',
  errorCode: code,
  outputs: [],
  logTail: '',
  chargeMicroVnd: 0n,
  chargeVnd: 0,
  sandboxSeconds: null,
  turns: 0,
  providerRefs: {},
  cleanupPending: false,
});

export const hasProviderRefs = (refs: ProviderRefs): boolean =>
  Boolean(refs.skillId) ||
  (refs.inputFileIds?.length ?? 0) > 0 ||
  (refs.outputFileIds?.length ?? 0) > 0;

export function createScriptTrialJob(deps: ScriptJobDeps) {
  const now = deps.now ?? (() => new Date());
  const pollMs = deps.stopPollMs ?? SCRIPT_STOP_POLL_MS;
  const inCompany = <T>(companyId: string, fn: (tx: CompanyTx) => Promise<T>) =>
    withCompany(deps.database, companyId, fn);

  /** Polls the stop flag (D9) and aborts the sandbox call when it is set. */
  function watchStop(companyId: string, runId: string, controller: AbortController) {
    const timer = setInterval(() => {
      inCompany(companyId, (tx) => isStopRequested(tx, runId))
        .then((stop) => {
          if (stop) controller.abort();
        })
        .catch((error: unknown) =>
          deps.logger.warn({ runId, error: describeError(error) }, 'stop poll failed'),
        );
    }, pollMs);
    return () => clearInterval(timer);
  }

  async function execute(job: SkillScriptJob, trial: TrialInputs): Promise<SandboxRunResult> {
    const controller = new AbortController();
    const stopWatching = watchStop(job.companyId, job.runId, controller);
    try {
      return await deps.sandbox.run({
        companyId: job.companyId,
        workerId: null,
        taskId: null,
        runId: trial.run.id,
        model: deps.workerModel,
        skillFiles: trial.skillFiles,
        skillDescription: trial.description,
        script: trial.run.script,
        packageInputs: [],
        inputs: trial.inputs,
        request: trial.run.request ?? null,
        deadline: scriptDeadline(now()),
        abortSignal: controller.signal,
        onProviderRefs: (refs) =>
          inCompany(job.companyId, (tx) => setSkillRunProviderRefs(tx, job.runId, refs)),
      });
    } catch (error) {
      if (error instanceof SandboxRefusedError) return refused(error.code);
      deps.logger.error(
        { runId: job.runId, error: describeError(error) },
        'script trial run failed',
      );
      return refused('provider_error');
    } finally {
      stopWatching();
    }
  }

  return async function trial(job: SkillScriptJob): Promise<void> {
    const loaded = await inCompany(job.companyId, (tx) => loadTrial(tx, job.runId));
    if (!loaded) return;
    const result = await execute(job, loaded);
    const ended = await inCompany(job.companyId, async (tx) => {
      const done = await finishSkillRun(tx, job.runId, {
        status: result.status,
        errorCode: result.errorCode,
        logTail: result.logTail || null,
        chargeMicroVnd: result.chargeMicroVnd,
        cleanupPending: result.cleanupPending,
      });
      // Outputs are kept only for a run this job ended (the sweep may have ended it first).
      if (done) {
        for (const file of result.outputs) {
          await addSkillRunFile(tx, { runId: job.runId, direction: 'out', ...file });
        }
      }
      return done;
    });
    deps.logger.info(
      { runId: job.runId, status: result.status, ended, turns: result.turns },
      'script trial run',
    );
  };
}
