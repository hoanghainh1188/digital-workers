import {
  type AnyConnector,
  credentialErrorFields,
  type OpenResult,
  type OptionsResult,
  openCredentials,
  type ResourceOption,
} from '@dw/connectors';
import { CONNECTOR_API_TEXTS } from '@dw/core/connectors';
import {
  addResource,
  type ConnectionRow,
  connectionFor,
  deleteResource,
  listResources,
  type ResourceRow,
  recordAudit,
  resourceById,
  setConnectionStatus,
  withCompany,
} from '@dw/db';
import { companyOutcome, notFound, type Outcome, ok, rejected } from '../org/outcome.ts';
import {
  type Actor,
  type ConnectorDeps,
  notConnected,
  providerFailure,
  signalFor,
} from './connections.ts';

/**
 * Files a company registers for its workers (spec connectors "File được dùng"). A file is
 * opened with the company's own credentials before it is stored; its title is never audited.
 */

export interface ResourceView {
  readonly id: string;
  readonly externalId: string;
  readonly title: string;
  /** Form resources: the stored filter (no secret in it); null for links. */
  readonly config: unknown;
  readonly addedByName: string | null;
  readonly createdAt: string;
  readonly grantCount: number;
}

const resourceView = (row: ResourceRow): ResourceView => ({
  id: row.id,
  externalId: row.externalId,
  title: row.title,
  config: row.config ?? null,
  addedByName: row.addedByName,
  createdAt: row.createdAt.toISOString(),
  grantCount: row.grantCount,
});

export async function listConnectorResources(
  deps: ConnectorDeps,
  actor: Actor,
  connector: AnyConnector,
): Promise<readonly ResourceView[]> {
  return withCompany(deps.database, actor.companyId, async (tx) => {
    const connection = await connectionFor(tx, connector.key);
    if (!connection) return [];
    const rows = await listResources(tx, connection.id);
    return rows.map(resourceView);
  });
}

/** What a POST adds: a link (Google Sheets) or a form (email filter), D5. */
export type ResourceInput =
  | { readonly link: string }
  | { readonly name: string; readonly config: unknown };

type Prepared =
  | { readonly kind: 'link'; readonly externalId: string }
  | {
      readonly kind: 'form';
      readonly externalId: string;
      readonly name: string;
      readonly config: unknown;
    };

/** Checks the input against the connector's resource kind, before any outside call. */
function prepareResource(connector: AnyConnector, input: ResourceInput): Outcome<Prepared> {
  const resource = connector.resource;
  // A bad link to a link connector keeps change 9's code (the web maps it).
  const code = resource.kind === 'link' && 'link' in input ? 'NOT_A_LINK' : 'WRONG_RESOURCE';
  const wrong = rejected(400, code, {
    message: connector.texts.api.wrongResource,
    fields: [{ path: 'link' in input ? 'link' : 'config', message: 'invalid' }],
  });
  if (resource.kind === 'link') {
    if (!('link' in input)) return wrong;
    const externalId = resource.parseLink(input.link);
    return externalId ? ok({ kind: 'link', externalId }) : wrong;
  }
  if ('link' in input) return wrong;
  const parsed = resource.config.safeParse(input.config);
  if (!parsed.success) {
    return rejected(400, 'VALIDATION_ERROR', {
      message: CONNECTOR_API_TEXTS.badForm,
      fields: credentialErrorFields(parsed.error.issues).map((field) => ({
        path: `config.${field}`,
        message: 'invalid',
      })),
    });
  }
  const config = resource.normalize(parsed.data);
  return ok({ kind: 'form', externalId: resource.externalId(config), name: input.name, config });
}

/**
 * Opens a prepared resource with the company's credentials. An auth failure marks the
 * connection needs_check (spec connectors).
 */
async function openPrepared(
  deps: ConnectorDeps,
  actor: Actor,
  connector: AnyConnector,
  connection: ConnectionRow,
  prepared: Prepared,
): Promise<Outcome<{ readonly title: string }>> {
  const creds = openCredentials(connector, deps.secrets.open, connection);
  const resource = connector.resource;
  let opened: OpenResult = { ok: false, code: 'auth_failed' };
  if (creds) {
    const client = deps.connect(connector, creds);
    opened =
      resource.kind === 'link' && prepared.kind === 'link'
        ? await resource.open(client, prepared.externalId, signalFor(deps))
        : resource.kind === 'form' && prepared.kind === 'form'
          ? await resource.open(client, prepared.config, signalFor(deps))
          : { ok: false, code: 'not_found' };
  }
  if (!opened.ok) {
    if (opened.code === 'auth_failed') {
      await withCompany(deps.database, actor.companyId, (tx) =>
        setConnectionStatus(tx, connection.id, 'needs_check'),
      );
    }
    return providerFailure(connector, opened.code, connection.publicInfo);
  }
  // A form resource keeps the name its admin typed; a link resource the provider's title.
  return ok({ title: prepared.kind === 'form' ? prepared.name : opened.title });
}

/** Link or form → open with the company's credentials → store (spec connectors). */
export async function addConnectorResource(
  deps: ConnectorDeps,
  actor: Actor,
  connector: AnyConnector,
  input: ResourceInput,
): Promise<Outcome<ResourceView>> {
  const prepared = prepareResource(connector, input);
  if (!prepared.ok) return prepared;
  const connection = await withCompany(deps.database, actor.companyId, (tx) =>
    connectionFor(tx, connector.key),
  );
  if (!connection) return notConnected(connector);
  const opened = await openPrepared(deps, actor, connector, connection, prepared.value);
  if (!opened.ok) return opened;

  return companyOutcome(deps.database, actor.companyId, async (tx) => {
    const current = await connectionFor(tx, connector.key, { lock: true });
    // Replaced by other credentials meanwhile: what was opened proves nothing for them.
    if (!current || current.credentialsSealed !== connection.credentialsSealed) {
      return notConnected(connector);
    }
    const added = await addResource(tx, {
      connectionId: connection.id,
      externalId: prepared.value.externalId,
      title: opened.value.title,
      ...(prepared.value.kind === 'form' ? { config: prepared.value.config } : {}),
      actorMemberId: actor.memberId,
    });
    await recordAudit(tx, {
      actorMemberId: actor.memberId,
      action: added.created ? 'connector.resource_added' : 'connector.resource_refreshed',
      targetType: 'connector_resource',
      targetId: added.id,
      fields: [connector.key],
    });
    const rows = await listResources(tx, connection.id);
    const row = rows.find((candidate) => candidate.id === added.id);
    if (!row) throw new Error('added resource vanished');
    return ok(resourceView(row));
  });
}

/**
 * Choices for a form resource, read with the company's own connection (email: its folders).
 * 400 for a link connector; never another company's mailbox (RLS picks the connection).
 */
export async function connectorResourceOptions(
  deps: ConnectorDeps,
  actor: Actor,
  connector: AnyConnector,
): Promise<Outcome<{ readonly options: readonly ResourceOption[] }>> {
  const resource = connector.resource;
  if (resource.kind !== 'form') {
    return rejected(400, 'WRONG_RESOURCE', { message: connector.texts.api.wrongResource });
  }
  const connection = await withCompany(deps.database, actor.companyId, (tx) =>
    connectionFor(tx, connector.key),
  );
  if (!connection) return notConnected(connector);
  const creds = openCredentials(connector, deps.secrets.open, connection);
  const result: OptionsResult = creds
    ? await resource.options(deps.connect(connector, creds), signalFor(deps))
    : { ok: false, code: 'auth_failed' };
  if (!result.ok) {
    if (result.code === 'auth_failed') {
      await withCompany(deps.database, actor.companyId, (tx) =>
        setConnectionStatus(tx, connection.id, 'needs_check'),
      );
    }
    return providerFailure(connector, result.code, connection.publicInfo);
  }
  return ok({ options: result.options });
}

/** Removes a file of this connector and every grant on it. */
export async function removeConnectorResource(
  deps: ConnectorDeps,
  actor: Actor,
  connector: AnyConnector,
  resourceId: string,
): Promise<Outcome<null>> {
  return companyOutcome(deps.database, actor.companyId, async (tx) => {
    const connection = await connectionFor(tx, connector.key);
    const resource = await resourceById(tx, resourceId);
    if (!connection || !resource || resource.connectionId !== connection.id) return notFound;
    await deleteResource(tx, resourceId);
    await recordAudit(tx, {
      actorMemberId: actor.memberId,
      action: 'connector.resource_removed',
      targetType: 'connector_resource',
      targetId: resourceId,
      fields: [connector.key],
    });
    return ok(null);
  });
}
