import {
  type ActionDefinition,
  type CatalogOptions,
  coreActions,
  demoSend,
  erase,
  type GrantLevel,
  summarizeWith,
} from '@dw/core/approvals';
import { toolAction } from './adapter.ts';
import { email } from './email/index.ts';
import { googleSheets } from './google-sheets/index.ts';
import type { AnyConnector, AnyConnectorTool } from './types.ts';

/**
 * The registered connectors (design D1, FR-07-05): adding a connector = its package + one
 * line here. Runtime, approval catalog, API and web read this list.
 */
export const CONNECTORS: readonly AnyConnector[] = [googleSheets, email];

export function connectorByKey(key: string): AnyConnector | null {
  return CONNECTORS.find((connector) => connector.key === key) ?? null;
}

/** The connector and tool of a tool name, or null (unknown tools stay plain errors). */
export function connectorTool(name: string): {
  readonly connector: AnyConnector;
  readonly tool: AnyConnectorTool;
} | null {
  for (const connector of CONNECTORS) {
    const tool = connector.tools.find((candidate) => candidate.name === name);
    if (tool) return { connector, tool };
  }
  return null;
}

/** Every connector tool that is an action (draft / write). */
export const CONNECTOR_ACTIONS: readonly ActionDefinition[] = CONNECTORS.flatMap((connector) =>
  connector.tools.flatMap((tool) => {
    const action = toolAction(connector, tool);
    return action ? [action] : [];
  }),
);

/** Every action in code (lookups of stored approvals): demo.send whatever the flag. */
const ALL_ACTIONS: readonly ActionDefinition[] = [erase(demoSend), ...CONNECTOR_ACTIONS];

export function actionByKey(key: string): ActionDefinition | null {
  return ALL_ACTIONS.find((action) => action.key === key) ?? null;
}

/** Actions a rule can be set for (rules page): demo when on + every connector action. */
export function catalogActions(options: CatalogOptions): readonly ActionDefinition[] {
  return [...coreActions(options), ...CONNECTOR_ACTIONS];
}

/** A worker's connector grants, by connector: the highest level held on any file. */
export type WorkerGrantLevels = ReadonlyMap<string, GrantLevel>;

const RANK: Readonly<Record<GrantLevel, number>> = { read: 1, draft: 2, write: 3 };

export function grantLevels(
  grants: readonly { readonly connectorKey: string; readonly level: GrantLevel }[],
): WorkerGrantLevels {
  const levels = new Map<string, GrantLevel>();
  for (const grant of grants) {
    const current = levels.get(grant.connectorKey);
    if (!current || RANK[grant.level] > RANK[current]) levels.set(grant.connectorKey, grant.level);
  }
  return levels;
}

/**
 * Tools a worker is shown (design D6): every tool of a connector whose level the worker holds
 * on at least one file. Only a hint for the model — every call is checked again from the
 * database, per file.
 */
export function workerConnectorTools(levels: WorkerGrantLevels): readonly AnyConnectorTool[] {
  return CONNECTORS.flatMap((connector) => {
    const level = levels.get(connector.key);
    return level ? connector.tools.filter((tool) => RANK[tool.level] <= RANK[level]) : [];
  });
}

/** Actions a worker may call: demo when on + its connector actions by grant. */
export function workerActions(
  options: CatalogOptions,
  levels: WorkerGrantLevels = new Map(),
): readonly ActionDefinition[] {
  const names = new Set(workerConnectorTools(levels).map((tool) => tool.name));
  return [
    ...coreActions(options),
    ...CONNECTOR_ACTIONS.filter((action) => names.has(action.toolName)),
  ];
}

/** The summary of a stored payload, or the action label when it no longer parses. */
export function summarizePayload(actionKey: string, payload: unknown): string {
  return summarizeWith(actionByKey(actionKey), actionKey, payload);
}

export const GRANT_RANK = RANK;
