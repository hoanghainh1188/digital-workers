import { type ActionDefinition, erase } from '@dw/core/approvals';
import { CONNECTOR_TEXTS } from '@dw/core/connectors';
import { z } from 'zod';
import type { AnyConnector, CodeFilled, ConnectorTool, ToolContext } from './types.ts';

/**
 * `resourceTitle`, `account` and `replyTo` ride with a stored payload: filled by code, shown on approval
 * cards. Zod keeps the tool schema's own refinements (cross-field checks) on `extend`.
 */
const withTitle = <P extends Record<string, unknown>>(params: z.ZodType<P>) =>
  (params as unknown as z.ZodObject).extend({
    resourceTitle: z.string().max(300).optional(),
    account: z.string().max(320).optional(),
    replyTo: z.string().max(400).optional(),
  }) as unknown as z.ZodType<P & CodeFilled>;

/** Action key of a connector tool: `<connector>.<tool>` (design D1). */
export const connectorActionKey = (connectorKey: string, toolName: string) =>
  `${connectorKey}.${toolName}`;

/**
 * A draft / write tool as an action of the approval engine (design D1). `execute` runs the
 * tool against the context the runtime built after the grant check; without one it refuses.
 */
export function toolAction<P extends Record<string, unknown>>(
  connector: AnyConnector,
  // biome-ignore lint/suspicious/noExplicitAny: the tool's client type does not matter here.
  tool: ConnectorTool<P, any>,
): ActionDefinition | null {
  const spec = tool.action;
  if (!spec || !tool.resourceParam) return null;
  const definition: ActionDefinition<P & CodeFilled> = {
    key: connectorActionKey(connector.key, tool.name),
    toolName: tool.name,
    toolDescription: tool.description,
    toolInput: tool.inputSchema,
    label: spec.label,
    risk: spec.risk,
    connector: { key: connector.key, level: tool.level, resourceParam: tool.resourceParam },
    params: withTitle(tool.params),
    conditions: spec.conditions,
    mandatoryConditions: spec.mandatoryConditions,
    editable: spec.editable ?? [],
    facts: (params) => spec.facts(params),
    summarize: (params) => spec.summarize(params),
    doneText: (params) => spec.doneText(params),
    async execute(params, options) {
      const context = options.context as ToolContext | null;
      if (!context) return { ok: false, error: CONNECTOR_TEXTS.noContext };
      const { resourceTitle: _title, account: _account, replyTo: _reply, ...input } = params;
      const result = await tool.run({ ...context, signal: options.signal }, input as unknown as P);
      return result.ok ? result : { ok: false, error: result.error, code: result.code };
    },
  };
  return erase(definition);
}
