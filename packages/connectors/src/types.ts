import type {
  ActionFacts,
  ActionRisk,
  ConditionKind,
  GrantLevel,
  JsonSchemaNode,
} from '@dw/core/approvals';
import type { ConnectorErrorCode } from '@dw/core/connectors';
import type { z } from 'zod';

/**
 * The connector framework (change add-connector-google-sheets D1, 0.2 #206): each connector
 * declares its tools in the shape of an MCP tool (`name`, `description`, `inputSchema`, text
 * result) plus what the platform needs — the grant level, the data label (#152) and, for
 * tools that write, how the approval engine shows them. Runs in the runner process; no MCP
 * server, no MCP SDK.
 */

export type { ConnectorErrorCode, GrantLevel };

/** MCP `inputSchema`: a JSON Schema object. */
export interface JsonSchemaObject {
  readonly type: 'object';
  readonly properties: Readonly<Record<string, JsonSchemaNode>>;
  readonly required: readonly string[];
  readonly additionalProperties: false;
}

/** A file the worker may use, as checked by the runtime (design D6). */
export interface ResourceRef {
  readonly id: string;
  readonly externalId: string;
  readonly title: string;
}

/**
 * What a tool runs against. The runtime builds it only after the grant check (D6, D9): a
 * tool never reads the database or opens credentials itself, so it cannot reach a file the
 * check did not pass.
 */
export interface ToolContext<Client = unknown> {
  readonly worker: { readonly id: string; readonly name: string };
  /** The checked file; null only for tools without a file parameter (listing). */
  readonly resource: ResourceRef | null;
  readonly level: GrantLevel | null;
  /** Every file the worker holds a grant on for this connector (listing). */
  readonly files: readonly { readonly resource: ResourceRef; readonly level: GrantLevel }[];
  readonly client: Client;
  readonly signal: AbortSignal;
}

/** MCP `content[]` reduced to one text; outside data inside it is already wrapped. */
export type ToolResult =
  | { readonly ok: true; readonly text: string }
  | { readonly ok: false; readonly error: string; readonly code?: ConnectorErrorCode };

/** How a writing tool appears in the approval engine (change 7 catalog). */
export interface ToolActionSpec<P> {
  /** Verb phrase used in rule sentences. */
  readonly label: string;
  readonly risk: ActionRisk;
  readonly conditions: readonly ConditionKind[];
  readonly mandatoryConditions: readonly ConditionKind[];
  readonly facts: (params: P) => ActionFacts;
  /** `resourceTitle` is filled by code from the checked file, never by the model. */
  readonly summarize: (params: P & { readonly resourceTitle?: string }) => string;
  readonly doneText: (params: P & { readonly resourceTitle?: string }) => string;
}

export interface ConnectorTool<
  P extends Record<string, unknown> = Record<string, unknown>,
  Client = unknown,
> {
  /** MCP name. Unique across every registered connector. */
  readonly name: string;
  /** MCP description, Vietnamese. */
  readonly description: string;
  readonly inputSchema: JsonSchemaObject;
  /** The real check of the model's input (strict). */
  readonly params: z.ZodType<P>;
  readonly level: GrantLevel;
  /** #152: connector data defaults to private. */
  readonly visibility: 'group' | 'private';
  /** The parameter holding the file id; absent for listing tools. */
  readonly resourceParam?: keyof P & string;
  /** Present for `draft` / `write` tools: they are actions of the approval engine. */
  readonly action?: ToolActionSpec<P>;
  run(ctx: ToolContext<Client>, params: P): Promise<ToolResult>;
}

export type VerifyResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly code: ConnectorErrorCode };

export type OpenResult =
  | { readonly ok: true; readonly title: string }
  | { readonly ok: false; readonly code: ConnectorErrorCode };

export interface ConnectorDefinition<Creds = unknown, Client = unknown> {
  readonly key: string;
  readonly label: string;
  /** The credentials pasted by Owner / Admin. Errors must name fields only. */
  readonly credentials: z.ZodType<Creds>;
  /** The outside identity bound to one company for good (design D2). */
  identity(creds: Creds): string;
  /** What the API may return ("đã cấu hình" + this), never a secret. */
  publicInfo(creds: Creds): Readonly<Record<string, string>>;
  /** A client for the credentials; `fetchFn` is replaced in tests. */
  connect(creds: Creds, fetchFn?: typeof fetch): Client;
  verify(client: Client, signal: AbortSignal): Promise<VerifyResult>;
  readonly resource: {
    /** The outside id from a link the user pasted, or null when it is not this connector's. */
    parseLink(link: string): string | null;
    open(client: Client, externalId: string, signal: AbortSignal): Promise<OpenResult>;
  };
  // biome-ignore lint/suspicious/noExplicitAny: each tool has its own params type; its Zod schema checks them.
  readonly tools: readonly ConnectorTool<any, Client>[];
}

/**
 * A connector or tool of any credential, client and params type: the registry holds several,
 * and each one is only used through its own definition.
 */
// biome-ignore lint/suspicious/noExplicitAny: see above.
export type AnyConnector = ConnectorDefinition<any, any>;
// biome-ignore lint/suspicious/noExplicitAny: see above.
export type AnyConnectorTool = ConnectorTool<any, any>;
