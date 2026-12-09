import type { Provider } from '@dw/billing';
import {
  actionByToolName,
  checkTaskLimits,
  type LimitReason,
  scriptDeadline,
  type TaskLimits,
  taskVisibility,
  type Visibility,
} from '@dw/core';
import { CONNECTOR_TEXTS } from '@dw/core/connectors';
import { type Database, withCompany } from '@dw/db';
import type { ModelMessage, ToolSet } from '@dw/llm';
import {
  CreditExhaustedError,
  type Gateway,
  ModelNotPricedError,
  ProviderCallError,
  UsageNotRecordedError,
} from '@dw/llm';
import { type ActionToolOutcome, type DecidedAction, runDecidedAction } from './action-tools.ts';
import {
  type ConnectorCheck,
  describeConnectorCalls,
  planConnectorCall,
} from './connector-tools.ts';
import { RUN_SKILL_SCRIPT, type ScriptOutcome, type ScriptPlan } from './script-tool.ts';
import type { LoopSink } from './sink.ts';
import {
  REPLY_PRIVATELY,
  SKILL_TOOL_NAMES,
  TOOL_VISIBILITY,
  type ToolOutput,
} from './skill-tools.ts';

export interface LoopLogger {
  readonly info: (details: object, message: string) => void;
  readonly warn: (details: object, message: string) => void;
  readonly error: (details: object, message: string) => void;
}

export interface LoopInput {
  /**
   * Stops the Task from outside (cancel / pause, not built yet): a script run in flight is
   * stopped too. The time limit is not this signal: a run's own deadline already covers it.
   */
  readonly stop?: AbortSignal;
  readonly companyId: string;
  /** Null for a run without a worker or Task (skill-builder trial): "Chi phí chung" (#263). */
  readonly workerId: string | null;
  readonly taskId: string | null;
  readonly system: string;
  readonly messages: readonly ModelMessage[];
  readonly tools: ToolSet;
  /** A group Task: `reply_privately` is offered and answers may go privately (D9). */
  readonly group?: boolean;
  /** When the Task started (process clock: only for the time limit). */
  readonly startedAtMs: number;
  /** Where the loop writes and where its tools read (change add-skill-builder-vi D5). */
  readonly sink: LoopSink;
}

export interface LoopDeps {
  readonly database: Pick<Database, 'db'>;
  readonly gateway: Gateway;
  readonly model: { readonly provider: Provider; readonly id: string };
  readonly limits: TaskLimits;
  readonly logger: LoopLogger;
  readonly now?: () => number;
  readonly maxOutputTokens?: number;
}

export type LoopResult =
  | {
      readonly kind: 'answer';
      readonly text: string;
      readonly steps: number;
      /** Where the answer may go, decided in code (change add-channel-telegram D9). */
      readonly visibility: Visibility;
    }
  | {
      readonly kind: 'stopped';
      /** `script_timeout`: the Task ends failed (change add-skill-scripts D2). */
      readonly reason: LimitReason | 'credit_exhausted' | 'script_timeout';
      /** Text the model produced in its last step, sent along with the notice (D6). */
      readonly partialText: string;
      readonly steps: number;
      readonly visibility: Visibility;
    }
  /** An action needs approval (D5): the Task waits, no further model call. */
  | {
      readonly kind: 'waiting';
      readonly approval: Extract<ActionToolOutcome, { kind: 'waiting' }>;
      readonly steps: number;
      readonly visibility: Visibility;
    }
  | { readonly kind: 'failed'; readonly steps: number }
  /** Not running any more (ended by the reaper): the caller must not reply. */
  | { readonly kind: 'lost'; readonly steps: number }
  /** A call over the worker's grant (D8): the Task already ended `failed/permission_denied`. */
  | { readonly kind: 'denied'; readonly steps: number; readonly visibility: Visibility };

/**
 * The model ⇄ tool loop of one Task (design D6). One step = one gateway call. Limits are
 * checked before every call; the time limit also aborts the call in flight. The runtime
 * loops itself (the gateway never does) so limits, cost and tools stay in our code.
 */
export async function runLoop(deps: LoopDeps, input: LoopInput): Promise<LoopResult> {
  const now = deps.now ?? Date.now;
  const { sink } = input;
  const messages: ModelMessage[] = [...input.messages];
  const known = new Set<string>(SKILL_TOOL_NAMES);
  // Labels of the data the Task has read, and whether the model asked to reply privately.
  const read: Visibility[] = [];
  let choice: Visibility | null = null;
  const visibility = () => taskVisibility(read, choice);
  let steps = 0;
  let chargeVnd = 0;
  let partialText = '';

  const remaining = deps.limits.maxMs - (now() - input.startedAtMs);
  const deadline = new AbortController();
  const timer = setTimeout(
    () => deadline.abort(new Error('task time limit')),
    Math.max(0, remaining),
  );
  const log = { companyId: input.companyId, workerId: input.workerId, taskId: input.taskId };
  /** A connector read, outside the transaction; only data actually returned counts (D6.5). */
  const readConnector = async (
    run: (signal: AbortSignal) => Promise<ToolOutput>,
    label: Visibility,
  ): Promise<ToolOutput> => {
    try {
      const output = await run(deadline.signal);
      if (output.ok) read.push(label);
      return output;
    } catch (error) {
      if (deadline.signal.aborted) throw error;
      deps.logger.warn({ ...log, error: errorName(error) }, 'connector read failed');
      return { ok: false, text: TOOL_UNAVAILABLE };
    }
  };

  try {
    for (;;) {
      const limit = checkTaskLimits(
        { steps, chargeVnd, startedAtMs: input.startedAtMs },
        deps.limits,
        now(),
      );
      if (limit)
        return { kind: 'stopped', reason: limit, partialText, steps, visibility: visibility() };

      let result: Awaited<ReturnType<Gateway['generate']>>;
      try {
        result = await deps.gateway.generate({
          companyId: input.companyId,
          workerId: input.workerId,
          taskId: input.taskId,
          model: deps.model,
          system: input.system,
          messages,
          tools: input.tools,
          maxOutputTokens: deps.maxOutputTokens ?? 2048,
          abortSignal: deadline.signal,
        });
      } catch (error) {
        if (deadline.signal.aborted) {
          // Not charged by us; the provider may have billed it (design Risks).
          deps.logger.warn(log, 'model call aborted');
          return {
            kind: 'stopped',
            reason: 'max_seconds',
            partialText,
            steps,
            visibility: visibility(),
          };
        }
        if (error instanceof CreditExhaustedError) {
          return {
            kind: 'stopped',
            reason: 'credit_exhausted',
            partialText,
            steps,
            visibility: visibility(),
          };
        }
        if (error instanceof ModelNotPricedError) {
          deps.logger.warn(
            { ...log, provider: error.provider, model: error.model },
            'worker model has no price: set it in /platform/prices',
          );
        } else {
          deps.logger.error(
            { ...log, error: errorName(error), ...providerCode(error) },
            'task step failed',
          );
        }
        return { kind: 'failed', steps };
      }

      steps += 1;
      chargeVnd += result.chargeVnd;
      partialText = result.text;
      const stillOurs = await withCompany(deps.database, input.companyId, (tx) =>
        sink.recordStep(tx, result.chargeVnd),
      );
      // The reaper ended this Task (heartbeat lost): stop at once, reply nothing (D9).
      if (!stillOurs) return { kind: 'lost', steps };
      if (result.toolCalls.length === 0) {
        return { kind: 'answer', text: result.text, steps, visibility: visibility() };
      }

      messages.push({
        role: 'assistant',
        content: [
          ...(result.text ? [{ type: 'text' as const, text: result.text }] : []),
          ...result.toolCalls.map((call) => ({
            type: 'tool-call' as const,
            toolCallId: call.toolCallId,
            toolName: call.toolName,
            input: call.input,
          })),
        ],
      });
      type StepCall = (typeof result.toolCalls)[number];
      type StepResult =
        | { readonly call: StepCall; readonly output: ToolOutput }
        | { readonly call: StepCall; readonly run: DecidedAction }
        | {
            readonly call: StepCall;
            readonly read: (signal: AbortSignal) => Promise<ToolOutput>;
            readonly visibility: Visibility;
          }
        | { readonly call: StepCall; readonly script: ScriptPlan };
      const { connectors, actions } = sink;
      // Before the transaction: lines for approval cards that need the connector (D8).
      const described = connectors
        ? await describeConnectorCalls(
            (work) => withCompany(deps.database, input.companyId, work),
            connectors.runtime,
            connectors.worker,
            result.toolCalls,
            deadline.signal,
          )
        : new Map();
      const step = await withCompany(deps.database, input.companyId, async (tx) => {
        const results: StepResult[] = [];
        let plannedScripts = 0;
        // Pass 1 (D6): check every connector call of the step before anything is decided.
        const checks = new Map<string, ConnectorCheck>();
        if (connectors) {
          for (const call of result.toolCalls) {
            const check = await connectors.check(tx, call.toolName, call.input);
            if (check.kind === 'denied') {
              await connectors.onDenied(tx, check.denial);
              return { stop: { kind: 'denied' as const }, results: [] };
            }
            checks.set(call.toolCallId, check);
          }
        }
        // Pass 2: as change 7, plus the allowed connector calls.
        for (const call of result.toolCalls) {
          const check = checks.get(call.toolCallId);
          if (connectors && check && check.kind !== 'not_connector') {
            if (check.kind === 'bad_params') {
              results.push({ call, output: check.output });
              continue;
            }
            if (check.kind !== 'allowed') continue;
            const plan = planConnectorCall(
              connectors.runtime,
              connectors.worker,
              check,
              described.get(call.toolCallId),
            );
            if (plan.kind === 'output') {
              results.push({ call, output: plan.output });
              continue;
            }
            // Passed the grant check and really runs (not a `needs_check` connection):
            // counted for the monitor (D12).
            if (plan.kind === 'read') {
              await connectors.onCall(tx);
              results.push({ call, read: plan.run, visibility: check.tool.visibility });
              continue;
            }
            if (!actions) {
              results.push({ call, output: { ok: false, text: TOOL_UNAVAILABLE } });
              continue;
            }
            await connectors.onCall(tx);
            const outcome = await actions.run(tx, plan.action, plan.payload, {
              context: plan.context,
              onAuthFailed: plan.onAuthFailed,
            });
            if (outcome.kind === 'run') {
              results.push({ call, run: outcome.run });
              continue;
            }
            if (outcome.kind !== 'result') return { stop: outcome, results };
            results.push({ call, output: outcome.output });
            continue;
          }
          if (input.group && call.toolName === REPLY_PRIVATELY.name) {
            // The model may make the answer more private, never less (D9).
            choice = 'private';
            results.push({ call, output: { ok: true, text: REPLY_PRIVATELY.result } });
            continue;
          }
          const action = actions ? actionByToolName(actions.definitions, call.toolName) : undefined;
          if (action && actions) {
            const outcome = await actions.run(tx, action, call.input);
            if (outcome.kind === 'run') {
              results.push({ call, run: outcome.run });
              continue;
            }
            // Needs approval: stop here, the rest of the step is not run (0.2 #187).
            if (outcome.kind !== 'result') return { stop: outcome, results };
            results.push({ call, output: outcome.output });
            continue;
          }
          // Checked here, run after the commit (change add-skill-scripts D5).
          if (call.toolName === RUN_SKILL_SCRIPT && sink.scripts) {
            const plan = await sink.scripts.plan(tx, call.input, plannedScripts);
            if (plan.kind === 'output') {
              results.push({ call, output: plan.output });
              continue;
            }
            plannedScripts += 1;
            results.push({ call, script: plan.plan });
            continue;
          }
          // Skill tools, and any other name: the sink decides (a Task never runs an unknown tool).
          const output = await sink.runSkillTool(tx, call.toolName, call.input);
          // The first skill loaded is the run's kind of work (change 13 D3), once.
          if (output.ok && output.skillId) await sink.onSkillLoaded(tx, output.skillId);
          // Only data actually returned counts; the label comes from code, by tool.
          if (output.ok && known.has(call.toolName)) {
            read.push(TOOL_VISIBILITY[call.toolName as keyof typeof TOOL_VISIBILITY]);
          }
          results.push({ call, output });
        }
        return { stop: null, results };
      });
      // Committed: the decided actions (audit `action.started`) run now, in order, outside
      // the transaction (D5). They run even when a later call of the step stopped the loop.
      const outputs: Array<{ call: StepCall; output: ToolOutput }> = [];
      let scriptStop: ScriptOutcome['fatal'] = null;
      const runScript = async (plan: ScriptPlan): Promise<ToolOutput> => {
        // After a fatal run, later scripts of the step do not start.
        if (!sink.scripts || scriptStop) return { ok: false, text: TOOL_UNAVAILABLE };
        // min(120 s, what is left of the Task) (spec "Giới hạn thời gian mỗi lần chạy").
        const taskEnd = new Date(
          Date.now() + Math.max(0, deps.limits.maxMs - (now() - input.startedAtMs)),
        );
        const outcome = await sink.scripts.execute(
          plan,
          scriptDeadline(new Date(), taskEnd),
          input.stop,
        );
        chargeVnd += outcome.chargeVnd;
        // Its log and output files are private data (D5).
        if (outcome.ran) read.push('private');
        scriptStop = outcome.fatal;
        return outcome.output;
      };
      for (const entry of step.results) {
        outputs.push({
          call: entry.call,
          output:
            'script' in entry
              ? await runScript(entry.script)
              : 'read' in entry
                ? await readConnector(entry.read, entry.visibility)
                : 'run' in entry
                  ? await runDecidedAction(entry.run, deadline.signal, {
                      onError: (error) =>
                        deps.logger.warn(
                          { ...log, action: entry.run.action.key, error: errorName(error) },
                          'action failed',
                        ),
                      // Never fails the step: the action already ran; a missing end row reads as
                      // "started, outcome unknown", which is true.
                      onEnd: (outcome) =>
                        withCompany(deps.database, input.companyId, (tx) =>
                          actions
                            ? actions.onEnd(tx, entry.run.action.key, outcome)
                            : Promise.resolve(),
                        ).catch((error: unknown) =>
                          deps.logger.warn(
                            { ...log, action: entry.run.action.key, error: errorName(error) },
                            'action end not recorded',
                          ),
                        ),
                    })
                  : entry.output,
        });
      }
      if (step.stop?.kind === 'lost') return { kind: 'lost', steps };
      if (step.stop?.kind === 'denied') return { kind: 'denied', steps, visibility: visibility() };
      if (step.stop?.kind === 'waiting') {
        return { kind: 'waiting', approval: step.stop, steps, visibility: visibility() };
      }
      if (scriptStop) {
        return {
          kind: 'stopped',
          reason: scriptStop,
          partialText,
          steps,
          visibility: visibility(),
        };
      }
      messages.push({
        role: 'tool',
        content: outputs.map(({ call, output }) => ({
          type: 'tool-result' as const,
          toolCallId: call.toolCallId,
          toolName: call.toolName,
          output: output.ok
            ? { type: 'text' as const, value: output.text }
            : { type: 'error-text' as const, value: output.text },
        })),
      });
    }
  } catch (error) {
    deps.logger.error({ ...log, error: errorName(error) }, 'task loop failed');
    return { kind: 'failed', steps };
  } finally {
    clearTimeout(timer);
  }
}

/** A connector tool the Task cannot use here (no approval engine wired, or a read failed). */
const TOOL_UNAVAILABLE = CONNECTOR_TEXTS.toolUnavailable;

function errorName(error: unknown): string {
  if (error instanceof UsageNotRecordedError) return error.name;
  return error instanceof Error ? error.name : 'unknown';
}

function providerCode(error: unknown): { code?: string; status?: number | null } {
  return error instanceof ProviderCallError ? { code: error.code, status: error.status } : {};
}
