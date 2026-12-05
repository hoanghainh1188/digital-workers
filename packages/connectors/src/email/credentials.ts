import { isIP } from 'node:net';
import { z } from 'zod';

/**
 * Email credentials (change add-connector-email D1, D2): an app password and the IMAP / SMTP
 * servers. Errors name fields only; the password never leaves the sealed column.
 */

export const EMAIL_PRESETS = {
  gmail: {
    label: 'Gmail / Google Workspace',
    imap: { host: 'imap.gmail.com', port: 993 },
    smtp: { host: 'smtp.gmail.com', port: 465 },
    /** The server files sent mail itself: no APPEND to \Sent (D7). */
    savesSent: true,
  },
  zoho: {
    label: 'Zoho Mail',
    imap: { host: 'imap.zoho.com', port: 993 },
    smtp: { host: 'smtp.zoho.com', port: 465 },
    savesSent: false,
  },
  other: { label: 'Khác', imap: null, smtp: null, savesSent: false },
} as const;

export type EmailPreset = keyof typeof EMAIL_PRESETS;

/** A host name, lower-case: never a raw IP or `localhost` (D2, D3). */
const hostName = z
  .string()
  .trim()
  .toLowerCase()
  .min(3)
  .max(253)
  .regex(/^(?=.{3,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/)
  .refine((host) => isIP(host) === 0 && host !== 'localhost' && !host.endsWith('.localhost'));

const address = z
  .string()
  .trim()
  .toLowerCase()
  .max(254)
  .regex(/^[^\s@<>"(),;:]+@[a-z0-9.-]+\.[a-z]{2,}$/);

export const emailCredentials = z.strictObject({
  preset: z.enum(['gmail', 'zoho', 'other']),
  address,
  /** Defaults to the address. */
  username: z.string().trim().min(1).max(254).optional(),
  password: z.string().min(1).max(256),
  imap: z.strictObject({ host: hostName, port: z.literal(993) }),
  smtp: z.strictObject({ host: hostName, port: z.union([z.literal(465), z.literal(587)]) }),
});

export type EmailCredentials = z.infer<typeof emailCredentials>;

export const emailUsername = (creds: EmailCredentials): string => creds.username ?? creds.address;

/** The mailbox address, lower-case: bound to one company for good (D2, 0.2 #217). */
export const emailIdentity = (creds: EmailCredentials): string => creds.address.toLowerCase();

/** What the API may show: "đã cấu hình" + this, never the password. */
export const emailPublicInfo = (creds: EmailCredentials): Readonly<Record<string, string>> => ({
  address: creds.address,
  imapHost: creds.imap.host,
  smtpHost: creds.smtp.host,
  preset: creds.preset,
});

/** The domain after `@`, lower-case. */
export const domainOf = (mail: string): string =>
  mail.slice(mail.lastIndexOf('@') + 1).toLowerCase();
