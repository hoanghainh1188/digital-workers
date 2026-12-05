import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query';
import { isMessageKey, t, tf } from '../i18n/t.ts';
import { ApiError, api } from './api.ts';
import { apiErrorMessage } from './form-errors.ts';

/**
 * Connectors and worker grants (change add-connector-google-sheets D11, D12). Shapes of
 * /api/connectors* and /api/workers/:id/grants (apps/api/src/routes/connectors.ts). The
 * credentials go out once, in the PUT body, and never come back: only "đã cấu hình".
 */

export const GOOGLE_SHEETS = 'google_sheets';
export const GRANT_LEVELS = ['read', 'draft', 'write'] as const;
export type GrantLevel = (typeof GRANT_LEVELS)[number];
export type ConnectionStatus = 'active' | 'needs_check';

export interface ConnectionView {
  readonly status: ConnectionStatus;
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

export interface ResourceView {
  readonly id: string;
  readonly externalId: string;
  readonly title: string;
  /** Form resources (email filter): `{ folder, senders }`; null for links. */
  readonly config?: unknown;
  readonly addedByName: string | null;
  readonly createdAt: string;
  readonly grantCount: number;
}

/** A choice of a form resource (email: a folder of the mailbox, with its special-use flags). */
export interface ResourceOption {
  readonly value: string;
  readonly label: string;
  readonly flags: readonly string[];
}

export interface GrantView {
  readonly resourceId: string;
  readonly connectorKey: string;
  readonly title: string;
  readonly config?: unknown;
  readonly level: GrantLevel;
  readonly grantedByName: string | null;
  readonly updatedAt: string;
}

export interface GrantList {
  readonly grants: readonly GrantView[];
  readonly canManage: boolean;
}

const connectorPath = (key: string) => `/api/connectors/${encodeURIComponent(key)}`;

export const connectorsQuery = queryOptions({
  queryKey: ['connectors'],
  queryFn: () => api<{ connectors: ConnectorView[] }>('/api/connectors'),
});

export const resourcesQuery = (key: string) =>
  queryOptions({
    queryKey: ['connectors', key, 'resources'],
    queryFn: () => api<{ resources: ResourceView[] }>(`${connectorPath(key)}/resources`),
  });

export const resourceOptionsQuery = (key: string) =>
  queryOptions({
    queryKey: ['connectors', key, 'resource-options'],
    queryFn: () => api<{ options: ResourceOption[] }>(`${connectorPath(key)}/resource-options`),
    // Folders of a mailbox: read on demand, fresh each time the dialog opens.
    staleTime: 0,
    retry: false,
  });

export const workerGrantsQuery = (workerId: string) =>
  queryOptions({
    queryKey: ['grants', workerId],
    queryFn: () => api<GrantList>(`/api/workers/${encodeURIComponent(workerId)}/grants`),
  });

/** Connect, replace the key, check again or disconnect: every view of it refreshes. */
export function useConnectionMutation(key: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (
      input:
        | { readonly kind: 'save'; readonly credentials: string }
        | { readonly kind: 'verify' }
        | { readonly kind: 'remove' },
    ) => {
      if (input.kind === 'save') {
        return api(connectorPath(key), {
          method: 'PUT',
          body: { credentials: input.credentials },
        });
      }
      if (input.kind === 'verify') return api(`${connectorPath(key)}/verify`, { method: 'POST' });
      return api(connectorPath(key), { method: 'DELETE' });
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['connectors'] }),
  });
}

export function useResourceMutation(key: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (
      input:
        | { readonly kind: 'add'; readonly link: string }
        | { readonly kind: 'addForm'; readonly name: string; readonly config: unknown }
        | { readonly kind: 'remove'; readonly id: string },
    ) =>
      input.kind === 'add' || input.kind === 'addForm'
        ? api<ResourceView>(`${connectorPath(key)}/resources`, {
            method: 'POST',
            body:
              input.kind === 'add'
                ? { link: input.link }
                : { name: input.name, config: input.config },
          })
        : api(`${connectorPath(key)}/resources/${encodeURIComponent(input.id)}`, {
            method: 'DELETE',
          }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['connectors'] });
      await queryClient.invalidateQueries({ queryKey: ['grants'] });
    },
  });
}

export function useGrantMutation(workerId: string) {
  const queryClient = useQueryClient();
  const base = `/api/workers/${encodeURIComponent(workerId)}/grants`;
  return useMutation({
    mutationFn: (
      input:
        | { readonly kind: 'set'; readonly resourceId: string; readonly level: GrantLevel }
        | { readonly kind: 'revoke'; readonly resourceId: string },
    ) => {
      const path = `${base}/${encodeURIComponent(input.resourceId)}`;
      return input.kind === 'set'
        ? api(path, { method: 'PUT', body: { level: input.level } })
        : api(path, { method: 'DELETE' });
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['grants', workerId] });
      await queryClient.invalidateQueries({ queryKey: ['connectors'] });
    },
  });
}

/* ---------- pure helpers (unit-tested) ---------- */

/** A level's name for this connector: email says "Gửi thư" where Sheets says "Ghi" (D11). */
export function levelLabel(level: GrantLevel, connectorKey: string): string {
  const own = `grants.level.${connectorKey}.${level}`;
  return isMessageKey(own) ? t(own) : t(`grants.level.${level}`);
}

/** The service account email the company shares its files with ("" when unknown). */
export function serviceAccountEmail(connection: ConnectionView | null): string {
  return connection?.publicInfo.serviceAccountEmail ?? '';
}

/** Files of the company the worker holds no grant on yet: what "Thêm quyền" offers. */
export function grantableResources(
  resources: readonly ResourceView[],
  grants: readonly GrantView[],
): readonly ResourceView[] {
  const held = new Set(grants.map((grant) => grant.resourceId));
  return resources.filter((resource) => !held.has(resource.id));
}

/**
 * One sentence for a failed connector call. The API's own sentences are not sent back to the
 * page (`ApiError` keeps the code); the not-shared one is rebuilt with the email it names.
 */
export function connectorErrorMessage(error: unknown, connectorKey = GOOGLE_SHEETS): string {
  // A connector's own sentence first (email: "Máy chủ thư …"), then the shared ones.
  if (error instanceof ApiError) {
    const own = `connectors.${connectorKey}.error.${error.code}`;
    if (isMessageKey(own)) return t(own);
  }
  if (error instanceof ApiError && error.code === 'NOT_SHARED') {
    const email = sharedWith(error.info);
    if (email) return tf('connectors.error.notShared', { email });
  }
  if (
    connectorKey === GOOGLE_SHEETS &&
    error instanceof ApiError &&
    error.code === 'VALIDATION_ERROR' &&
    error.details.length
  ) {
    const fields = keyFields(error.details.map((issue) => issue.path));
    return fields.length
      ? tf('connectors.error.badKey', { fields: fields.join(', ') })
      : t('connectors.error.notJson');
  }
  return apiErrorMessage(error);
}

/** Key fields named by a 400 (`credentials.private_key` → `private_key`); none = not JSON. */
export function keyFields(paths: readonly string[]): readonly string[] {
  return [
    ...new Set(
      paths
        .filter((path) => path.startsWith('credentials.'))
        .map((path) => path.slice('credentials.'.length)),
    ),
  ];
}

/** The email of a NOT_SHARED error (`details.serviceAccountEmail`), or null. */
export function sharedWith(info: unknown): string | null {
  if (typeof info !== 'object' || info === null || !('serviceAccountEmail' in info)) return null;
  const { serviceAccountEmail: email } = info as { serviceAccountEmail: unknown };
  return typeof email === 'string' && email.includes('@') ? email : null;
}
