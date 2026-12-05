import type { ConnectorDefinition } from '../types.ts';
import { createEmailClient, type EmailClient } from './client.ts';
import {
  type EmailCredentials,
  emailCredentials,
  emailIdentity,
  emailPublicInfo,
} from './credentials.ts';
import { emailFilter, filterExternalId, normalizeFilter } from './filter.ts';
import { EMAIL_API_TEXTS, EMAIL_ERRORS, EMAIL_REVIEW_KEYWORDS, EMAIL_TEXTS } from './texts.vi.ts';
import { EMAIL_TOOLS } from './tools.ts';

/**
 * Email over IMAP / SMTP with an app password (change add-connector-email D1, 0.2 #217): one
 * mailbox per company, bound to it for good; resources are filters (folder + senders).
 */
export const email: ConnectorDefinition<EmailCredentials, EmailClient> = {
  key: 'email',
  label: 'Email',
  credentials: emailCredentials,
  identity: emailIdentity,
  publicInfo: emailPublicInfo,
  accountLabel: (info) => info.address ?? null,
  // `fetchFn` is for HTTP connectors; mail goes over IMAP / SMTP.
  connect: (creds) => createEmailClient(creds),
  async verify(client, signal) {
    const result = await client.verify(signal);
    return result.ok ? { ok: true } : { ok: false, code: result.code };
  },
  resource: {
    kind: 'form',
    config: emailFilter,
    normalize: normalizeFilter,
    externalId: filterExternalId,
    async options(client, signal) {
      const result = await client.listFolders(signal);
      if (!result.ok) return result;
      return {
        ok: true,
        options: result.value.map((folder) => ({
          value: folder.path,
          label: folder.path,
          flags: folder.flags,
        })),
      };
    },
    async open(client, config, signal) {
      const result = await client.folderExists(config.folder, signal);
      if (!result.ok) return result;
      return result.value
        ? { ok: true, title: config.folder }
        : { ok: false, code: 'folder_missing' };
    },
  },
  texts: {
    errors: EMAIL_ERRORS,
    levels: EMAIL_TEXTS.levels,
    reviewKeywords: EMAIL_REVIEW_KEYWORDS,
    resourceNoun: 'bộ lọc',
    api: {
      identityTaken: EMAIL_API_TEXTS.identityTaken,
      credentialsRejected: EMAIL_API_TEXTS.credentialsRejected,
      notConnected: EMAIL_API_TEXTS.notConnected,
      wrongResource: EMAIL_API_TEXTS.wrongResource,
    },
  },
  tools: EMAIL_TOOLS,
};

export * from './client.ts';
export * from './credentials.ts';
export * from './filter.ts';
export * from './host.ts';
export * from './html-to-text.ts';
export * from './mime.ts';
export * from './texts.vi.ts';
export * from './tools.ts';
