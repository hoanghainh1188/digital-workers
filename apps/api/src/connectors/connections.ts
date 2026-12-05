import {
  type AnyConnector,
  connectorAad,
  connectorByKey,
  credentialErrorFields,
  openCredentials,
} from '@dw/connectors';
import type { ConnectorErrorCode } from '@dw/core/connectors';
import type { SecretBox } from '@dw/crypto';
import {
  type CompanyTx,
  type ConnectionRow,
  claimConnectorIdentity,
  connectionCounts,
  connectionFor,
  type Database,
  deleteConnection,
  recordAudit,
  saveConnection,
  setConnectionStatus,
  withCompany,
} from '@dw/db';
import { companyOutcome, notFound, type Outcome, ok, rejected } from '../org/outcome.ts';

/**
 * A company's connector connections (change add-connector-google-sheets design D2, D12).
 * Credentials are checked with the provider before anything is stored, sealed with the row's
 * AAD, and never leave this module: views carry "configured" and the public info only.
 */

export interface ConnectorDeps {
  readonly database: Pick<Database, 'db'>;
  readonly secrets: SecretBox;
  /** A client for credentials. Default: the connector's own; tests pass a fake. */
  readonly connect: (connector: AnyConnector, credentials: unknown) => unknown;
  /** Time allowed for one call to the provider. */
  readonly timeoutMs?: number;
}

export interface Actor {
  readonly companyId: string;
  readonly memberId: string;
}

export interface ConnectionView {
  readonly status: ConnectionRow['status'];
  readonly configured: true;
  readonly publicInfo: Readonly<Record<string, string>>;
  readonly checkedAt: string;
  readonly files: number;
  readonly grants: number;
}

export interface ConnectorView {
  readonly key: string;
  readonly label: string;
  readonly connection: ConnectionView | null;
}

const DEFAULT_TIMEOUT_MS = 15_000;

/** A failure with the sentence the user sees (no secret, no other company). */
export const failWith = (
  status: 400 | 409 | 422 | 502,
  code: string,
  message: string,
  extra: Record<string, unknown> = {},
): Outcome<never> => rejected(status, code, { message, ...extra });

/**
 * A provider error on a user action, in the connector's own words (change add-connector-email
 * D5): 400 for a mail host that is not allowed, 502 when the provider did not answer, 422
 * when it refused.
 */
export function providerFailure(
  connector: AnyConnector,
  code: ConnectorErrorCode,
  publicInfo: Readonly<Record<string, string>> = {},
): Outcome<never> {
  const texts = connector.texts;
  if (code === 'host_blocked') return failWith(400, 'HOST_BLOCKED', texts.errors.host_blocked);
  if (code === 'unavailable') {
    return failWith(502, 'CONNECTOR_UNAVAILABLE', texts.errors.unavailable);
  }
  if (code === 'tls_failed') return failWith(422, 'TLS_FAILED', texts.errors.tls_failed);
  if (code === 'auth_failed' || code === 'needs_check') {
    return failWith(422, 'CREDENTIALS_REJECTED', texts.api.credentialsRejected);
  }
  const shareWith = texts.api.cannotOpen?.(code, publicInfo);
  if (shareWith && publicInfo.serviceAccountEmail) {
    return failWith(422, 'NOT_SHARED', shareWith, {
      serviceAccountEmail: publicInfo.serviceAccountEmail,
    });
  }
  return failWith(422, 'CANNOT_OPEN', shareWith ?? texts.errors[code]);
}

export const notConnected = (connector: AnyConnector) =>
  failWith(409, 'NOT_CONNECTED', connector.texts.api.notConnected);

export const signalFor = (deps: Pick<ConnectorDeps, 'timeoutMs'>) =>
  AbortSignal.timeout(deps.timeoutMs ?? DEFAULT_TIMEOUT_MS);

async function connectionView(tx: CompanyTx, row: ConnectionRow): Promise<ConnectionView> {
  return {
    status: row.status,
    configured: true,
    publicInfo: row.publicInfo,
    checkedAt: row.checkedAt.toISOString(),
    ...(await connectionCounts(tx, row.id)),
  };
}

export function knownConnector(key: string): Outcome<AnyConnector> {
  const connector = connectorByKey(key);
  return connector ? ok(connector) : notFound;
}

export async function listConnectors(
  deps: ConnectorDeps,
  actor: Actor,
  connectors: readonly AnyConnector[],
): Promise<readonly ConnectorView[]> {
  return withCompany(deps.database, actor.companyId, async (tx) => {
    const views: ConnectorView[] = [];
    for (const connector of connectors) {
      const row = await connectionFor(tx, connector.key);
      views.push({
        key: connector.key,
        label: connector.label,
        connection: row ? await connectionView(tx, row) : null,
      });
    }
    return views;
  });
}

/** Parses pasted credentials: 400 naming the fields only. */
function parseCredentials(connector: AnyConnector, text: string): Outcome<unknown> {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return rejected(400, 'VALIDATION_ERROR', [{ path: 'credentials', message: 'not JSON' }]);
  }
  const parsed = connector.credentials.safeParse(json);
  if (parsed.success) return ok(parsed.data);
  const fields = credentialErrorFields(parsed.error.issues);
  return rejected(
    400,
    'VALIDATION_ERROR',
    fields.map((field) => ({ path: `credentials.${field}`, message: 'invalid' })),
  );
}

/**
 * Saves (or replaces) the company's connection: verify with the provider, bind the identity
 * to this company for good (409 when another company has it), seal, audit — design D2.
 */
export async function putConnection(
  deps: ConnectorDeps,
  actor: Actor,
  connector: AnyConnector,
  text: string,
): Promise<Outcome<ConnectorView>> {
  const credentials = parseCredentials(connector, text);
  if (!credentials.ok) return credentials;
  const creds = credentials.value;
  const checked = await connector.verify(deps.connect(connector, creds), signalFor(deps));
  if (!checked.ok) return providerFailure(connector, checked.code);

  return companyOutcome(deps.database, actor.companyId, async (tx) => {
    const identity = connector.identity(creds);
    if ((await claimConnectorIdentity(tx, connector.key, identity)) === 'taken') {
      return failWith(409, 'IDENTITY_TAKEN', connector.texts.api.identityTaken);
    }
    const saved = await saveConnection(tx, {
      connectorKey: connector.key,
      actorMemberId: actor.memberId,
      publicInfo: connector.publicInfo(creds),
      seal: (id) => deps.secrets.seal(JSON.stringify(creds), connectorAad(id)),
    });
    await recordAudit(tx, {
      actorMemberId: actor.memberId,
      action: saved.replaced ? 'connector.replaced' : 'connector.connected',
      targetType: 'connector',
      targetId: saved.id,
      fields: [connector.key],
    });
    const row = await connectionFor(tx, connector.key);
    if (!row) throw new Error('saved connection vanished');
    return ok({
      key: connector.key,
      label: connector.label,
      connection: await connectionView(tx, row),
    });
  });
}

/** "Kiểm tra lại": active again, or needs_check when the provider refuses the credentials. */
export async function verifyConnection(
  deps: ConnectorDeps,
  actor: Actor,
  connector: AnyConnector,
): Promise<Outcome<ConnectorView>> {
  const row = await withCompany(deps.database, actor.companyId, (tx) =>
    connectionFor(tx, connector.key),
  );
  if (!row) return notConnected(connector);
  const creds = openCredentials(connector, deps.secrets.open, row);
  const checked = creds
    ? await connector.verify(deps.connect(connector, creds), signalFor(deps))
    : ({ ok: false, code: 'auth_failed' } as const);
  if (!checked.ok && checked.code === 'unavailable') {
    return providerFailure(connector, 'unavailable');
  }
  return companyOutcome(deps.database, actor.companyId, async (tx) => {
    const current = await connectionFor(tx, connector.key, { lock: true });
    // Replaced or removed meanwhile: the result is about credentials that no longer exist.
    if (!current || current.credentialsSealed !== row.credentialsSealed) {
      return notConnected(connector);
    }
    await setConnectionStatus(tx, row.id, checked.ok ? 'active' : 'needs_check');
    await recordAudit(tx, {
      actorMemberId: actor.memberId,
      action: 'connector.checked',
      targetType: 'connector',
      targetId: row.id,
      fields: [checked.ok ? 'active' : 'needs_check'],
    });
    const fresh = await connectionFor(tx, connector.key);
    if (!fresh) throw new Error('checked connection vanished');
    return ok({
      key: connector.key,
      label: connector.label,
      connection: await connectionView(tx, fresh),
    });
  });
}

/** Removes the connection, its files and every grant on them (design D4). */
export async function removeConnection(
  deps: ConnectorDeps,
  actor: Actor,
  connector: AnyConnector,
): Promise<Outcome<null>> {
  return companyOutcome(deps.database, actor.companyId, async (tx) => {
    const removed = await deleteConnection(tx, connector.key);
    if (!removed) return notFound;
    await recordAudit(tx, {
      actorMemberId: actor.memberId,
      action: 'connector.disconnected',
      targetType: 'connector',
      targetId: removed.id,
      fields: [connector.key, `files:${removed.files}`, `grants:${removed.grants}`],
    });
    return ok(null);
  });
}
