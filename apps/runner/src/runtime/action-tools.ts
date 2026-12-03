import {
  type ActionDefinition,
  APPROVAL_TEXTS,
  evaluate,
  type RequiredGroup,
  runAction,
} from '@dw/core';
import {
  type ApprovalRow,
  type CompanyTx,
  conditionContext,
  createApproval,
  listApprovalRules,
  recordAudit,
  workerApprovalFacts,
} from '@dw/db';
import type { ApprovalQueue } from '@dw/db/queue';
import { declareTool, type ToolSet } from '@dw/llm';
import type { ToolOutput } from './skill-tools.ts';

/**
 * Action tools (change add-approval-inbox D5): every call goes through the approval rules in
 * code before anything runs (spec worker-runtime "Tool do code quyết định"). A call that needs
 * approval becomes an Approval and ends the Task's loop; nothing is executed. A call that needs
 * none is only **decided** here, in the step's transaction (`action.executed` audit, ids only);
 * the caller runs it after that transaction commits (`runDecidedAction`), so a rollback never
 * hides an action that already happened and no connection is held while it runs.
 */

export function actionToolSet(actions: readonly ActionDefinition[]): ToolSet {
  return Object.fromEntries(
    actions.map((action) => [
      action.toolName,
      declareTool(action.toolDescription, action.toolInput),
    ]),
  );
}

export interface ActionCallContext {
  readonly workerId: string;
  readonly taskId: string;
  readonly assignerMemberId: string | null;
  readonly queue: ApprovalQueue;
}

export type ActionToolOutcome =
  /** Refused or already waiting: the result goes back to the model, the loop goes on. */
  | { readonly kind: 'result'; readonly output: ToolOutput }
  /** No approval needed: run it after the transaction commits, then give the model the result. */
  | { readonly kind: 'run'; readonly run: DecidedAction }
  /** Needs approval: the loop ends here, later calls of the step are not run. */
  | {
      readonly kind: 'waiting';
      readonly approval: ApprovalRow;
      readonly groups: readonly RequiredGroup[];
    }
  /** The Task is not running any more (ended by the reaper). */
  | { readonly kind: 'lost' };

export interface DecidedAction {
  readonly action: ActionDefinition;
  readonly params: Record<string, unknown>;
}

export async function runActionTool(
  tx: CompanyTx,
  ctx: ActionCallContext,
  action: ActionDefinition,
  input: unknown,
): Promise<ActionToolOutcome> {
  const parsed = action.params.safeParse(input);
  if (!parsed.success) {
    // One step for the model, no Approval (spec approvals "Tham số sai").
    const fields = [...new Set(parsed.error.issues.map((issue) => issue.path.join('.') || '?'))];
    return {
      kind: 'result',
      output: { ok: false, text: `${APPROVAL_TEXTS.badParams}${fields.join(', ')}` },
    };
  }
  const facts = await workerApprovalFacts(tx, ctx.workerId);
  if (!facts) return { kind: 'lost' };
  const groups = evaluate(
    action,
    parsed.data,
    { status: facts.workerStatus },
    await listApprovalRules(tx, ctx.workerId),
    await conditionContext(tx),
  );
  if (groups.length === 0) {
    // Committed with the step or not at all; the action runs only once this is committed.
    await recordAudit(tx, {
      actorMemberId: null,
      action: 'action.executed',
      targetType: 'task',
      targetId: ctx.taskId,
      fields: [`action:${action.key}`],
    });
    return { kind: 'run', run: { action, params: parsed.data } };
  }
  const created = await createApproval(tx, {
    taskId: ctx.taskId,
    workerId: ctx.workerId,
    assignerMemberId: ctx.assignerMemberId,
    actionKey: action.key,
    payload: parsed.data,
    groups,
  });
  if (created.kind === 'duplicate') {
    return { kind: 'result', output: { ok: true, text: APPROVAL_TEXTS.duplicate(created.code) } };
  }
  if (created.kind === 'task_not_running') return { kind: 'lost' };
  await recordAudit(tx, {
    actorMemberId: null,
    action: 'approval.created',
    targetType: 'approval',
    targetId: created.approval.id,
  });
  // Committed with the Approval or not at all.
  await ctx.queue.send(
    { kind: 'notify', companyId: created.approval.companyId, approvalId: created.approval.id },
    { tx },
  );
  return { kind: 'waiting', approval: created.approval, groups };
}

/**
 * Runs an action decided by `runActionTool`, outside any transaction, with the time limit
 * (design D7). Any failure becomes an error result for the model; it is never re-run.
 */
export async function runDecidedAction(
  decided: DecidedAction,
  signal: AbortSignal,
  onError: (error: unknown) => void,
): Promise<ToolOutput> {
  try {
    const result = await runAction(decided.action, decided.params, { signal });
    return result.ok ? { ok: true, text: result.text } : { ok: false, text: result.error };
  } catch (error) {
    onError(error);
    return { ok: false, text: APPROVAL_TEXTS.actionFailed };
  }
}
