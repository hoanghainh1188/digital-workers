import type { AnyConnector } from './types.ts';

/** The AAD a connection's credentials are sealed with (design D2): bound to its row. */
export const connectorAad = (connectionId: string): string => `connector:${connectionId}`;

/** Credentials of a connection: opened with its AAD, checked again by the connector's schema. */
export function openCredentials(
  connector: AnyConnector,
  open: (sealed: string, aad: string) => string,
  connection: { readonly id: string; readonly credentialsSealed: string },
): unknown | null {
  let json: unknown;
  try {
    json = JSON.parse(open(connection.credentialsSealed, connectorAad(connection.id)));
  } catch {
    return null;
  }
  const parsed = connector.credentials.safeParse(json);
  return parsed.success ? parsed.data : null;
}

/** Field paths of invalid credentials, never their values (spec "Lưu khoá sai định dạng"). */
export function credentialErrorFields(
  issues: readonly { readonly path: readonly PropertyKey[] }[],
): readonly string[] {
  return [...new Set(issues.map((issue) => issue.path.map(String).join('.') || '(root)'))];
}
