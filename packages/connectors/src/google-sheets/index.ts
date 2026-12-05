import type { ConnectorDefinition } from '../types.ts';
import { type ServiceAccountKey, serviceAccountKey } from './auth.ts';
import { createSheetsClient, type SheetsClient } from './client.ts';
import {
  SHEETS_API_TEXTS,
  SHEETS_ERRORS,
  SHEETS_REVIEW_KEYWORDS,
  SHEETS_TEXTS,
} from './texts.vi.ts';
import { SHEETS_TOOLS } from './tools.ts';

/** Spreadsheet id from a Google Sheets link (`/spreadsheets/d/<id>`), or null. */
export function parseSheetsLink(link: string): string | null {
  let url: URL;
  try {
    url = new URL(link.trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.hostname !== 'docs.google.com') return null;
  const match = /^\/spreadsheets\/d\/([A-Za-z0-9_-]{20,100})(\/|$)/.exec(url.pathname);
  return match?.[1] ?? null;
}

/** Google Sheets with the company's own service account (design D2, 0.2 #207). */
export const googleSheets: ConnectorDefinition<ServiceAccountKey, SheetsClient> = {
  key: 'google_sheets',
  label: 'Google Sheets',
  credentials: serviceAccountKey,
  identity: (creds) => creds.client_email.toLowerCase(),
  publicInfo: (creds) => ({
    serviceAccountEmail: creds.client_email,
    projectId: creds.project_id,
  }),
  connect: (creds, fetchFn) => createSheetsClient(creds, fetchFn ? { fetchFn } : {}),
  async verify(client, signal) {
    const result = await client.checkAuth(signal);
    return result.ok ? { ok: true } : { ok: false, code: result.code };
  },
  resource: {
    kind: 'link',
    parseLink: parseSheetsLink,
    async open(client, externalId, signal) {
      const result = await client.spreadsheet(externalId, signal);
      return result.ok ? { ok: true, title: result.value.title } : { ok: false, code: result.code };
    },
  },
  texts: {
    errors: SHEETS_ERRORS,
    levels: SHEETS_TEXTS.levels,
    reviewKeywords: SHEETS_REVIEW_KEYWORDS,
    resourceNoun: 'file',
    api: {
      identityTaken: SHEETS_API_TEXTS.identityTaken,
      credentialsRejected: SHEETS_API_TEXTS.credentialsRejected,
      notConnected: SHEETS_API_TEXTS.notConnected,
      wrongResource: SHEETS_API_TEXTS.wrongResource,
      // Not shared / not found: tell who to share the file with (spec "Thêm file chưa chia sẻ").
      cannotOpen: (code, info) =>
        (code === 'not_shared' || code === 'not_found') && info.serviceAccountEmail
          ? SHEETS_API_TEXTS.shareWith(info.serviceAccountEmail)
          : null,
    },
  },
  tools: SHEETS_TOOLS,
};

export * from './auth.ts';
export * from './client.ts';
export * from './texts.vi.ts';
export * from './tools.ts';
