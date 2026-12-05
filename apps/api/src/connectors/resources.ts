import { type AnyConnector, openCredentials } from '@dw/connectors';
import { CONNECTOR_API_TEXTS } from '@dw/core/connectors';
import {
  addResource,
  connectionFor,
  deleteResource,
  listResources,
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
  readonly addedByName: string | null;
  readonly createdAt: string;
  readonly grantCount: number;
}

export async function listConnectorResources(
  deps: ConnectorDeps,
  actor: Actor,
  connector: AnyConnector,
): Promise<readonly ResourceView[]> {
  return withCompany(deps.database, actor.companyId, async (tx) => {
    const connection = await connectionFor(tx, connector.key);
    if (!connection) return [];
    const rows = await listResources(tx, connection.id);
    return rows.map((row) => ({
      id: row.id,
      externalId: row.externalId,
      title: row.title,
      addedByName: row.addedByName,
      createdAt: row.createdAt.toISOString(),
      grantCount: row.grantCount,
    }));
  });
}

/** `{ link }` → parseLink → open with the company's key → store. */
export async function addConnectorResource(
  deps: ConnectorDeps,
  actor: Actor,
  connector: AnyConnector,
  link: string,
): Promise<Outcome<ResourceView>> {
  const externalId = connector.resource.parseLink(link);
  if (!externalId) {
    return rejected(400, 'NOT_A_LINK', {
      message: CONNECTOR_API_TEXTS.notSheetsLink,
      fields: [{ path: 'link', message: 'invalid' }],
    });
  }
  const connection = await withCompany(deps.database, actor.companyId, (tx) =>
    connectionFor(tx, connector.key),
  );
  if (!connection) return notConnected();
  const creds = openCredentials(connector, deps.secrets.open, connection);
  const opened = creds
    ? await connector.resource.open(deps.connect(connector, creds), externalId, signalFor(deps))
    : ({ ok: false, code: 'auth_failed' } as const);
  if (!opened.ok) {
    if (opened.code === 'auth_failed') {
      await withCompany(deps.database, actor.companyId, (tx) =>
        setConnectionStatus(tx, connection.id, 'needs_check'),
      );
    }
    return providerFailure(opened.code, connection.publicInfo.serviceAccountEmail);
  }

  return companyOutcome(deps.database, actor.companyId, async (tx) => {
    const current = await connectionFor(tx, connector.key, { lock: true });
    // Replaced by other credentials meanwhile: what was opened proves nothing for them.
    if (!current || current.credentialsSealed !== connection.credentialsSealed) {
      return notConnected();
    }
    const added = await addResource(tx, {
      connectionId: connection.id,
      externalId,
      title: opened.title,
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
    return ok({
      id: row.id,
      externalId: row.externalId,
      title: row.title,
      addedByName: row.addedByName,
      createdAt: row.createdAt.toISOString(),
      grantCount: row.grantCount,
    });
  });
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
