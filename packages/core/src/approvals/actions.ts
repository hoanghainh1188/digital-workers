import { z } from 'zod';
import type { ActionFacts, ConditionKind } from './conditions.ts';
import { formatVnd } from './money.ts';

/**
 * The action catalog (change add-approval-inbox D1): tools that write data or send things out.
 * Read-only tools and skill scripts are never actions (0.2 #191). Change 9 / 10 add real
 * actions through packages/connectors (`catalogActions`); the engine does not change.
 */

export type ActionRisk = 'high' | 'normal';

export type ActionResult =
  | { readonly ok: true; readonly text: string }
  /** `code`: a fixed failure code (connector actions: `auth_failed`, …), never shown. */
  | { readonly ok: false; readonly error: string; readonly code?: string };

/** One JSON Schema node (plain data, no SDK types): `type`, `description`, `items`, …. */
export type JsonSchemaNode = Readonly<Record<string, unknown>>;

/** JSON Schema of the tool the model sees (plain, no SDK types). */
export interface ActionToolInput {
  readonly type: 'object';
  readonly properties: Readonly<Record<string, JsonSchemaNode>>;
  readonly required: readonly string[];
  readonly additionalProperties: false;
}

/** Levels of a connector grant, cumulative (0.2 #209). */
export type GrantLevel = 'read' | 'draft' | 'write';

/**
 * Set on actions that come from a connector tool (change add-connector-google-sheets D1):
 * the runtime checks the worker's grant on `params[resourceParam]` before deciding and again
 * before running (D6, D9), and passes the checked context to `execute`.
 */
export interface ActionConnector {
  readonly key: string;
  readonly level: GrantLevel;
  readonly resourceParam: string;
}

/** Longest summary shown on Telegram and in lists (design D8). */
export const MAX_SUMMARY_LENGTH = 600;

export interface ActionDefinition<P extends Record<string, unknown> = Record<string, unknown>> {
  readonly key: string;
  /** Tool name given to the model. */
  readonly toolName: string;
  readonly toolDescription: string;
  readonly toolInput: ActionToolInput;
  /** Verb phrase used in rule sentences: "gửi tin thử ra ngoài". */
  readonly label: string;
  readonly risk: ActionRisk;
  /** Present when the action is a connector tool. */
  readonly connector?: ActionConnector;
  readonly params: z.ZodType<P>;
  /** Conditions a rule of this action may use. */
  readonly conditions: readonly ConditionKind[];
  /** Conditions the mandatory rule may be narrowed to (0.2 #184). */
  readonly mandatoryConditions: readonly ConditionKind[];
  /** Fields an approver may edit on the web (0.2 #179). */
  readonly editable: readonly (keyof P & string)[];
  facts(params: P): ActionFacts;
  /** One block of text: what will be done. No secrets, at most MAX_SUMMARY_LENGTH characters. */
  summarize(params: P): string;
  /** The sentence after "{người duyệt} đã đồng ý." once done. */
  doneText(params: P): string;
  /**
   * Runs the action. Called only when no approval is needed, or after approval, and never
   * inside a database transaction. Must stop when `signal` aborts (time limit): a real
   * connector passes it to its network calls so nothing happens after the run counts as
   * failed.
   */
  execute(params: P, options: ActionRunOptions): Promise<ActionResult>;
}

export interface ActionRunOptions {
  readonly signal: AbortSignal;
  /**
   * What a connector action runs against, built by the runtime only after the grant check
   * (a `ToolContext` of packages/connectors). Null for actions without a connector.
   */
  readonly context: unknown;
}

/**
 * How long one action may run; then it counts as failed and is aborted, never re-run. Below
 * the stuck sweep (5 minutes), so a slow action is never marked failed while it still runs
 * (change add-approval-inbox D7).
 */
export const ACTION_TIMEOUT_MS = 240_000;

/**
 * Runs an action with a time limit (design D7). On timeout, or when `signal` aborts, the
 * action's own signal aborts and this rejects. Throws whatever the action throws.
 */
export async function runAction(
  action: ActionDefinition,
  params: Record<string, unknown>,
  options: {
    readonly timeoutMs?: number;
    readonly signal?: AbortSignal;
    readonly context?: unknown;
  } = {},
): Promise<ActionResult> {
  const limit = new AbortController();
  const timer = setTimeout(
    () => limit.abort(new Error('action timed out')),
    options.timeoutMs ?? ACTION_TIMEOUT_MS,
  );
  const signal = options.signal ? AbortSignal.any([options.signal, limit.signal]) : limit.signal;
  let onAbort: (() => void) | undefined;
  const aborted = new Promise<never>((_, reject) => {
    onAbort = () => reject(signal.reason ?? new Error('action aborted'));
    if (signal.aborted) onAbort();
    else signal.addEventListener('abort', onAbort, { once: true });
  });
  try {
    return await Promise.race([
      action.execute(params, { signal, context: options.context ?? null }),
      aborted,
    ]);
  } finally {
    clearTimeout(timer);
    if (onAbort) signal.removeEventListener('abort', onAbort);
  }
}

export function clip(text: string, max = MAX_SUMMARY_LENGTH): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}

const demoSendParams = z.strictObject({
  to: z.string().trim().max(254).pipe(z.email()),
  subject: z.string().trim().min(1).max(200),
  body: z.string().trim().min(1).max(4000),
  amountVnd: z.number().int().min(0).max(1_000_000_000_000).optional(),
});
export type DemoSendParams = z.infer<typeof demoSendParams>;

/**
 * "Gửi tin thử ra ngoài" (0.2 #189): only with DEMO_ACTIONS=1, sends nothing at all — it
 * exists so change 7 can be shown and tested before real connectors (change 9 / 10).
 */
export const demoSend: ActionDefinition<DemoSendParams> = {
  key: 'demo.send',
  toolName: 'demo_send',
  toolDescription:
    'Gửi một tin (thử) ra ngoài tới một địa chỉ email. Tin thử không thật sự được gửi đi. Có thể cần người duyệt trước khi gửi.',
  toolInput: {
    type: 'object',
    properties: {
      to: { type: 'string', description: 'Địa chỉ email người nhận' },
      subject: { type: 'string', description: 'Tiêu đề, tối đa 200 ký tự' },
      body: { type: 'string', description: 'Nội dung, tối đa 4000 ký tự' },
      amountVnd: { type: 'integer', description: 'Số tiền trong tin (VNĐ), nếu có' },
    },
    required: ['to', 'subject', 'body'],
    additionalProperties: false,
  },
  label: 'gửi tin thử ra ngoài',
  risk: 'high',
  params: demoSendParams,
  conditions: ['always', 'external_recipient', 'amount_gt'],
  mandatoryConditions: ['always', 'external_recipient'],
  editable: ['subject', 'body', 'amountVnd'],
  facts: (params) => ({ recipients: [params.to], amountVnd: params.amountVnd ?? null }),
  summarize: (params) =>
    clip(
      [
        `Gửi tới ${params.to}: "${params.subject}"`,
        ...(params.amountVnd !== undefined ? [`Số tiền: ${formatVnd(params.amountVnd)}`] : []),
        params.body,
      ].join('\n'),
    ),
  doneText: (params) => `Đã gửi (thử) tin "${clip(params.subject, 120)}" tới ${params.to}.`,
  execute: async () => ({ ok: true, text: 'đã gửi (thử)' }),
};

export interface CatalogOptions {
  /** DEMO_ACTIONS=1 (staging only). */
  readonly demo: boolean;
}

/**
 * Stores a typed action in a catalog. Safe: the engine passes an action only parameters that
 * went through its own `params` schema.
 */
export function erase<P extends Record<string, unknown>>(
  action: ActionDefinition<P>,
): ActionDefinition {
  return action as unknown as ActionDefinition;
}

/** Actions defined in core: only the demo action (0.2 #189). Connectors add theirs. */
export function coreActions(options: CatalogOptions): readonly ActionDefinition[] {
  return options.demo ? [erase(demoSend)] : [];
}

export function actionByToolName(
  actions: readonly ActionDefinition[],
  name: string,
): ActionDefinition | null {
  return actions.find((action) => action.toolName === name) ?? null;
}

/**
 * The summary of a stored payload (lists, Telegram, web cards). A payload that no longer fits
 * the action's schema (or was emptied after 90 days) falls back to the action's label.
 */
export function summarizeWith(
  action: ActionDefinition | null,
  actionKey: string,
  payload: unknown,
): string {
  if (!action) return actionKey;
  const parsed = action.params.safeParse(payload);
  return parsed.success ? action.summarize(parsed.data) : action.label;
}
