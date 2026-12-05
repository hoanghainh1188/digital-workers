import type {
  ActionFacts,
  ActionRisk,
  ConditionKind,
  GrantLevel,
  JsonSchemaNode,
} from '@dw/core/approvals';
import type { ConnectorErrorCode } from '@dw/core/connectors';
import type { ReviewKeywords } from '@dw/core/review';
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
  /**
   * The stored config of a form resource (an email filter), read from the database with the
   * grant check (change add-connector-email D5). Null for link resources. A tool never takes
   * it from the model.
   */
  readonly config?: unknown;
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

/** Payload fields filled by code next to the model's params (change 9 D6.6, change 10 D8). */
export interface CodeFilled {
  readonly resourceTitle?: string;
  readonly account?: string;
  /** The mail a reply answers, "<người gửi> — <tiêu đề>", looked up by code (change 10 D8). */
  readonly replyTo?: string;
}

/** How a writing tool appears in the approval engine (change 7 catalog). */
export interface ToolActionSpec<P> {
  /** Verb phrase used in rule sentences. */
  readonly label: string;
  readonly risk: ActionRisk;
  readonly conditions: readonly ConditionKind[];
  readonly mandatoryConditions: readonly ConditionKind[];
  readonly facts: (params: P) => ActionFacts;
  /** Fields an approver may edit on the web (#179); checked again by `params` (D10). */
  readonly editable?: readonly (keyof P & string)[];
  /**
   * `resourceTitle` (the checked resource) and `account` (the connection's own address, e.g.
   * the mailbox) are filled by code, never by the model.
   */
  readonly summarize: (params: P & CodeFilled) => string;
  readonly doneText: (params: P & CodeFilled) => string;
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
  /**
   * Lines for the approval card that only the connector can read (the mail a reply answers,
   * change 10 D8). Run by the runtime after the grant check and outside any transaction; best
   * effort: an error or nothing found leaves the card without them, and `run` checks again.
   */
  describe?(ctx: ToolContext<Client>, params: P): Promise<Pick<CodeFilled, 'replyTo'>>;
  run(ctx: ToolContext<Client>, params: P): Promise<ToolResult>;
}

export type VerifyResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly code: ConnectorErrorCode };

export type OpenResult =
  | { readonly ok: true; readonly title: string }
  | { readonly ok: false; readonly code: ConnectorErrorCode };

/** One choice of a form resource field, read from the connection (email: a folder). */
export interface ResourceOption {
  readonly value: string;
  readonly label: string;
  /** Special-use flags (`\\All`, `\\Sent`…) so the UI can warn (D4). */
  readonly flags: readonly string[];
}

export type OptionsResult =
  | { readonly ok: true; readonly options: readonly ResourceOption[] }
  | { readonly ok: false; readonly code: ConnectorErrorCode };

/** A resource registered from a pasted link (Google Sheets). */
export interface LinkResource<Client> {
  readonly kind: 'link';
  /** The outside id from a link the user pasted, or null when it is not this connector's. */
  parseLink(link: string): string | null;
  open(client: Client, externalId: string, signal: AbortSignal): Promise<OpenResult>;
}

/** A resource registered from a form the connector declares (email filter, D5). */
export interface FormResource<Client, Config = unknown> {
  readonly kind: 'form';
  /** The form, strict. Errors name fields only. */
  readonly config: z.ZodType<Config>;
  /** Choices read from the connection (email: folders). */
  options(client: Client, signal: AbortSignal): Promise<OptionsResult>;
  /** Normalized config: the same filter always gives the same value. */
  normalize(config: Config): Config;
  /** Key against duplicates, from the normalized config. */
  externalId(config: Config): string;
  /** Checked with the company's connection before it is stored. */
  open(client: Client, config: Config, signal: AbortSignal): Promise<OpenResult>;
}

// biome-ignore lint/suspicious/noExplicitAny: each form has its own config type; its Zod schema checks it.
export type ResourceKind<Client> = LinkResource<Client> | FormResource<Client, any>;

/** Every sentence of a connector (D5): the model and people only ever see these. */
export interface ConnectorTexts {
  readonly errors: Readonly<Record<ConnectorErrorCode, string>>;
  /** Grant levels in sentences ("đọc", "soạn nháp", "gửi thư"). */
  readonly levels: Readonly<Record<GrantLevel, string>>;
  /** Words of the excess-grant check (change add-review-and-scanner D4, FR-07-05). */
  readonly reviewKeywords: ReviewKeywords;
  /** What a resource is called ("file", "bộ lọc"). */
  readonly resourceNoun: string;
  readonly api: {
    /** 409: the identity is bound to another company. Never names it. */
    readonly identityTaken: string;
    /** 422: the provider refused the credentials. */
    readonly credentialsRejected: string;
    /** 409: the company has no connection yet. */
    readonly notConnected: string;
    /** 400: a resource of the wrong kind (link vs form) or a link not of this connector. */
    readonly wrongResource: string;
    /** 422 when a resource cannot be opened; null = the error text of the code. */
    readonly cannotOpen?: (
      code: ConnectorErrorCode,
      publicInfo: Readonly<Record<string, string>>,
    ) => string | null;
  };
}

export interface ConnectorDefinition<Creds = unknown, Client = unknown> {
  readonly key: string;
  readonly label: string;
  /** The credentials pasted by Owner / Admin. Errors must name fields only. */
  readonly credentials: z.ZodType<Creds>;
  /** The outside identity bound to one company for good (design D2). */
  identity(creds: Creds): string;
  /** What the API may return ("đã cấu hình" + this), never a secret. */
  publicInfo(creds: Creds): Readonly<Record<string, string>>;
  /** The connection's own address shown on approval cards ("Gửi email từ …"), if any. */
  accountLabel?(publicInfo: Readonly<Record<string, string>>): string | null;
  /** A client for the credentials; `fetchFn` is replaced in tests. */
  connect(creds: Creds, fetchFn?: typeof fetch): Client;
  verify(client: Client, signal: AbortSignal): Promise<VerifyResult>;
  readonly resource: ResourceKind<Client>;
  readonly texts: ConnectorTexts;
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
