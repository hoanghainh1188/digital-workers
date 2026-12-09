import type { ActionDefinition } from '@dw/core';
import {
  bumpActivity,
  type CompanyTx,
  type EffectiveSkill,
  recordStep,
  recordTaskSkill,
} from '@dw/db';
import {
  type ActionCallContext,
  type ActionToolOutcome,
  type ConnectorActionHooks,
  recordActionEnd,
  runActionTool,
} from './action-tools.ts';
import {
  type ConnectorCheck,
  type ConnectorRuntime,
  checkConnectorCall,
  type Denial,
  type WorkerRef,
} from './connector-tools.ts';
import {
  executeScriptRun,
  planScriptRun,
  type ScriptOutcome,
  type ScriptPlan,
  type ScriptPlanResult,
  type ScriptRules,
  type ScriptRunContext,
} from './script-tool.ts';
import { runSkillTool, SKILL_TOOL_NAMES, type ToolOutput } from './skill-tools.ts';

/**
 * Where the loop's writes and tool sources go (change add-skill-builder-vi D5). `taskSink`
 * is the code the loop called directly before: a Task's steps, skill, monitor counters,
 * actions and connector grants. A skill-builder trial run uses its own sink (no Task).
 */
export interface LoopSink {
  /** Adds one step's charge. False: the run is not ours any more (the reaper ended it). */
  readonly recordStep: (tx: CompanyTx, chargeVnd: number) => Promise<boolean>;
  /** `load_skill`, `read_skill_file`, and any tool name outside the list built in code. */
  readonly runSkillTool: (tx: CompanyTx, toolName: string, input: unknown) => Promise<ToolOutput>;
  /** The first skill loaded is the run's kind of work (change 13 D3). */
  readonly onSkillLoaded: (tx: CompanyTx, skillId: string) => Promise<void>;
  /** Connector tools, checked in code (change add-connector-google-sheets D6). */
  readonly connectors?: SinkConnectors;
  /** Action tools and their approval rules (change add-approval-inbox D1). */
  readonly actions?: SinkActions;
  /** `run_skill_script` (change add-skill-scripts D5): checks in the step, run after it. */
  readonly scripts?: SinkScripts;
}

export interface SinkScripts {
  /** In the step's transaction; `pending` = calls of this step already planned. */
  readonly plan: (tx: CompanyTx, input: unknown, pending: number) => Promise<ScriptPlanResult>;
  /** After the step committed, outside any transaction. */
  /** `abortSignal`: stopping the Task (time limit today, cancel / pause later) stops the run. */
  readonly execute: (
    plan: ScriptPlan,
    deadline: Date,
    abortSignal?: AbortSignal,
  ) => Promise<ScriptOutcome>;
}

export interface SinkConnectors {
  readonly runtime: ConnectorRuntime;
  readonly worker: WorkerRef;
  readonly check: (tx: CompanyTx, toolName: string, input: unknown) => Promise<ConnectorCheck>;
  /** A call that passed the grant check and really runs: counted for the monitor (D12). */
  readonly onCall: (tx: CompanyTx) => Promise<void>;
  /**
   * A call over the grant (D8), in the step's transaction: ends the run and records the
   * denial with it. Nothing of the step has been decided or run.
   */
  readonly onDenied: (tx: CompanyTx, denial: Denial) => Promise<void>;
}

export interface SinkActions {
  readonly definitions: readonly ActionDefinition[];
  readonly run: (
    tx: CompanyTx,
    action: ActionDefinition,
    input: unknown,
    connector?: ConnectorActionHooks,
  ) => Promise<ActionToolOutcome>;
  /** After a decided action ran, outside the step's transaction. */
  readonly onEnd: (
    tx: CompanyTx,
    actionKey: string,
    outcome: 'finished' | 'failed',
  ) => Promise<void>;
}

export interface TaskSinkInput {
  readonly workerId: string;
  readonly taskId: string;
  readonly skills: readonly EffectiveSkill[];
  readonly actions?: {
    readonly definitions: readonly ActionDefinition[];
    readonly context: Omit<ActionCallContext, 'workerId' | 'taskId'>;
  };
  readonly connectors?: ConnectorRuntime & {
    readonly workerName: string;
    readonly onDenied: (tx: CompanyTx, denial: Denial) => Promise<void>;
  };
  /** The worker's script rules (D5): always known, for `load_skill`. */
  readonly scriptRules?: ScriptRules;
  /** The sandbox: without it no script runs (the tool is not offered either). */
  readonly scripts?: Omit<ScriptRunContext, 'workerId' | 'taskId'>;
}

const SKILL_TOOLS = new Set<string>(SKILL_TOOL_NAMES);

/** The sink of a Task: every write goes to the Task, its worker and its audit trail. */
export function taskSink(input: TaskSinkInput): LoopSink {
  const { workerId, taskId } = input;
  const actions = input.actions;
  const connectors = input.connectors;
  return {
    recordStep: (tx, chargeVnd) => recordStep(tx, taskId, chargeVnd),
    // A tool outside the list built in code is never run (spec "Tool do code quyết định").
    runSkillTool: (tx, toolName, toolInput) =>
      runSkillTool(
        tx,
        input.skills,
        SKILL_TOOLS.has(toolName) ? toolName : '',
        toolInput,
        input.scriptRules,
      ),
    onSkillLoaded: (tx, skillId) => recordTaskSkill(tx, taskId, skillId),
    ...(actions
      ? {
          actions: {
            definitions: actions.definitions,
            run: (tx, action, actionInput, connector) =>
              runActionTool(
                tx,
                { ...actions.context, workerId, taskId },
                action,
                actionInput,
                connector,
              ),
            onEnd: (tx, actionKey, outcome) => recordActionEnd(tx, taskId, actionKey, outcome),
          },
        }
      : {}),
    ...(input.scripts && input.scriptRules
      ? {
          scripts: {
            plan: (tx, toolInput, pending) =>
              planScriptRun(
                tx,
                {
                  skills: input.skills,
                  rules: input.scriptRules as ScriptRules,
                  taskId,
                  pending,
                },
                toolInput,
              ),
            execute: (plan, deadline, abortSignal) =>
              executeScriptRun(
                { ...(input.scripts as ScriptRunContext), workerId, taskId },
                plan,
                deadline,
                abortSignal,
              ),
          },
        }
      : {}),
    ...(connectors
      ? {
          connectors: {
            runtime: connectors,
            worker: { id: workerId, name: connectors.workerName },
            check: (tx, toolName, toolInput) =>
              checkConnectorCall(tx, workerId, toolName, toolInput),
            onCall: (tx) => bumpActivity(tx, workerId, 'connectorCalls'),
            onDenied: connectors.onDenied,
          },
        }
      : {}),
  };
}
