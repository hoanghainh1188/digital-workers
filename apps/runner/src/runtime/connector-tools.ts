import {
  type AnyConnector,
  type AnyConnectorTool,
  actionByKey,
  type CodeFilled,
  connectorActionKey,
  connectorTool,
  grantLevels,
  openCredentials,
  type ToolContext,
  type ToolResult,
  workerConnectorTools,
} from '@dw/connectors';
import { type ActionDefinition, APPROVAL_TEXTS } from '@dw/core';
import {
  type CompanyTx,
  type ConnectionRow,
  connectionFor,
  type GrantLevelValue,
  listWorkerGrants,
  resolveGrant,
  workerConnectorGrants,
} from '@dw/db';
import { declareTool, type ToolSet } from '@dw/llm';
import type { ToolOutput } from './skill-tools.ts';

/**
 * Connector tools in the worker loop (change add-connector-google-sheets design D6). Every call
 * is checked against the database before anything runs; the tool list shown to the model is a
 * hint only. A call over the worker's grant stops the whole step (D8).
 */

export interface ConnectorRuntime {
  /** Opens sealed credentials (`SecretBox.open`). */
  readonly open: (sealed: string, aad: string) => string;
  /** A client for credentials. Default: the connector's own; tests pass a fake. */
  readonly connect: (connector: AnyConnector, credentials: unknown) => unknown;
  /** Google refused the credentials while a worker used them: needs_check (spec connectors). */
  readonly onAuthFailed: (connectionId: string) => Promise<void>;
}

/** The tools a worker may be shown: connector tools of its grant levels (D6, task 5.1). */
export async function connectorToolSet(tx: CompanyTx, workerId: string): Promise<ToolSet> {
  const tools = workerConnectorTools(grantLevels(await workerConnectorGrants(tx, workerId)));
  return Object.fromEntries(
    tools.map((tool) => [tool.name, declareTool(tool.description, tool.inputSchema)]),
  );
}

export interface Denial {
  readonly tool: string;
  readonly need: GrantLevelValue;
  readonly have: GrantLevelValue | null;
}

/** Pass 1 of a step (D6.1–3): reads only, never writes. */
export type ConnectorCheck =
  | { readonly kind: 'not_connector' }
  | { readonly kind: 'bad_params'; readonly output: ToolOutput }
  | { readonly kind: 'denied'; readonly denial: Denial }
  | {
      readonly kind: 'allowed';
      readonly connector: AnyConnector;
      readonly tool: AnyConnectorTool;
      readonly params: Record<string, unknown>;
      readonly connection: ConnectionRow;
      readonly resource: ToolContext['resource'];
      readonly level: GrantLevelValue | null;
      readonly files: ToolContext['files'];
    };

export async function checkConnectorCall(
  tx: CompanyTx,
  workerId: string,
  toolName: string,
  input: unknown,
): Promise<ConnectorCheck> {
  const found = connectorTool(toolName);
  if (!found) return { kind: 'not_connector' };
  const { connector, tool } = found;
  const parsed = tool.params.safeParse(input);
  if (!parsed.success) {
    const fields = [...new Set(parsed.error.issues.map((issue) => issue.path.join('.') || '?'))];
    return {
      kind: 'bad_params',
      output: { ok: false, text: `${APPROVAL_TEXTS.badParams}${fields.join(', ')}` },
    };
  }
  const params = parsed.data as Record<string, unknown>;
  const files = (await listWorkerGrants(tx, workerId))
    .filter((grant) => grant.connectorKey === connector.key)
    .map((grant) => ({
      resource: {
        id: grant.resourceId,
        externalId: grant.externalId,
        title: grant.title,
        config: grant.config ?? null,
      },
      level: grant.level,
    }));
  const denied = (have: GrantLevelValue | null): ConnectorCheck => ({
    kind: 'denied',
    denial: { tool: tool.name, need: tool.level, have },
  });

  if (!tool.resourceParam) {
    // Listing: allowed with any grant on this connector, and shows only those files.
    const connection = await connectionFor(tx, connector.key);
    if (files.length === 0 || !connection) return denied(null);
    return {
      kind: 'allowed',
      connector,
      tool,
      params,
      connection,
      resource: null,
      level: null,
      files,
    };
  }
  const grant = await resolveGrant(tx, {
    workerId,
    resourceId: String(params[tool.resourceParam]),
    connectorKey: connector.key,
    level: tool.level,
  });
  if (!grant.ok) return denied(grant.have);
  return {
    kind: 'allowed',
    connector,
    tool,
    params,
    connection: grant.connection,
    resource: grant.resource,
    level: grant.level,
    files,
  };
}

/** An allowed call, pass 2 (D6.4–6): what the loop does with it. */
export type ConnectorPlan =
  | { readonly kind: 'output'; readonly output: ToolOutput }
  | { readonly kind: 'read'; readonly run: (signal: AbortSignal) => Promise<ToolOutput> }
  | {
      readonly kind: 'action';
      readonly action: ActionDefinition;
      /** The model's params + the checked file's title, filled by code (D6.6). */
      readonly payload: Record<string, unknown>;
      readonly context: (signal: AbortSignal) => ToolContext | null;
      readonly onAuthFailed: () => Promise<void>;
    };

type Allowed = Extract<ConnectorCheck, { kind: 'allowed' }>;
export type WorkerRef = { readonly id: string; readonly name: string };

/** What a tool runs against, built only after the grant check (D6, D9). */
function contextFor(
  runtime: ConnectorRuntime,
  worker: WorkerRef,
  check: Allowed,
  signal: AbortSignal,
): ToolContext | null {
  const creds = openCredentials(check.connector, runtime.open, check.connection);
  if (!creds) return null;
  return {
    worker,
    resource: check.resource,
    level: check.level,
    files: check.files,
    client: runtime.connect(check.connector, creds),
    signal,
  };
}

/** How long the approval card's lookup may take before the card goes without it. */
export const DESCRIBE_TIMEOUT_MS = 15_000;

/**
 * Before a step's transaction (change 10 D8): the lines only a connector can read for the
 * approval card (the mail a reply answers). Each call is checked like pass 1 in a short
 * transaction of its own; the lookup itself runs outside it. Best effort: a denied call, a
 * connection to check, or any error just leaves the card without the line.
 */
export async function describeConnectorCalls(
  withTx: <T>(work: (tx: CompanyTx) => Promise<T>) => Promise<T>,
  runtime: ConnectorRuntime,
  worker: WorkerRef,
  calls: readonly {
    readonly toolCallId: string;
    readonly toolName: string;
    readonly input: unknown;
  }[],
  signal: AbortSignal,
): Promise<ReadonlyMap<string, Pick<CodeFilled, 'replyTo'>>> {
  const described = new Map<string, Pick<CodeFilled, 'replyTo'>>();
  for (const call of calls) {
    const tool = connectorTool(call.toolName)?.tool;
    if (!tool?.describe || !tool.action) continue;
    const check = await withTx((tx) =>
      checkConnectorCall(tx, worker.id, call.toolName, call.input),
    );
    if (check.kind !== 'allowed' || check.connection.status === 'needs_check') continue;
    const ctx = contextFor(
      runtime,
      worker,
      check,
      AbortSignal.any([signal, AbortSignal.timeout(DESCRIBE_TIMEOUT_MS)]),
    );
    if (!ctx) continue;
    try {
      described.set(call.toolCallId, await tool.describe(ctx, check.params));
    } catch {
      // Nothing for the card; the action checks the mail again when it runs.
    }
  }
  return described;
}

export function planConnectorCall(
  runtime: ConnectorRuntime,
  worker: WorkerRef,
  check: Allowed,
  /** From `describeConnectorCalls`: code-filled lines for the approval card. */
  described: Pick<CodeFilled, 'replyTo'> = {},
): ConnectorPlan {
  if (check.connection.status === 'needs_check') {
    return {
      kind: 'output',
      output: { ok: false, text: check.connector.texts.errors.needs_check },
    };
  }
  const context = (signal: AbortSignal) => contextFor(runtime, worker, check, signal);
  if (!check.tool.action) {
    return {
      kind: 'read',
      run: async (signal) => {
        const ctx = context(signal);
        if (!ctx)
          return toOutput({
            ok: false,
            error: check.connector.texts.errors.needs_check,
            code: 'auth_failed',
          });
        const result = await check.tool.run(ctx, check.params);
        if (!result.ok && result.code === 'auth_failed') {
          await runtime.onAuthFailed(check.connection.id);
        }
        return toOutput(result);
      },
    };
  }
  const action = actionByKey(connectorActionKey(check.connector.key, check.tool.name));
  const account = check.connector.accountLabel?.(check.connection.publicInfo) ?? null;
  if (!action) throw new Error(`connector action not registered: ${check.tool.name}`);
  return {
    kind: 'action',
    action,
    payload: {
      ...check.params,
      resourceTitle: check.resource?.title ?? '',
      // The connection's own address (mailbox), from code: shown on the approval card (D8).
      ...(account ? { account } : {}),
      ...(described.replyTo ? { replyTo: described.replyTo } : {}),
    },
    context,
    onAuthFailed: () => runtime.onAuthFailed(check.connection.id),
  };
}

export function toOutput(result: ToolResult): ToolOutput {
  return result.ok ? { ok: true, text: result.text } : { ok: false, text: result.error };
}
