/**
 * The email connector on the web (change add-connector-email D11): presets, the credentials
 * the form sends once, and filter helpers. Pure functions, unit-tested. The server checks
 * everything again (Zod, host check); these only help the person fill the form.
 */

export const EMAIL = 'email';

export const EMAIL_PRESET_KEYS = ['gmail', 'zoho', 'other'] as const;
export type EmailPreset = (typeof EMAIL_PRESET_KEYS)[number];
export type SmtpPort = 465 | 587;

/** Must match `EMAIL_PRESETS` in packages/connectors/src/email/credentials.ts. */
export const EMAIL_PRESETS: Readonly<
  Record<EmailPreset, { readonly imapHost: string; readonly smtpHost: string }>
> = {
  gmail: { imapHost: 'imap.gmail.com', smtpHost: 'smtp.gmail.com' },
  zoho: { imapHost: 'imap.zoho.com', smtpHost: 'smtp.zoho.com' },
  other: { imapHost: '', smtpHost: '' },
};

export interface EmailForm {
  readonly preset: EmailPreset;
  readonly address: string;
  readonly username: string;
  readonly password: string;
  readonly imapHost: string;
  readonly smtpHost: string;
  readonly smtpPort: SmtpPort;
}

export function emptyEmailForm(preset: EmailPreset = 'gmail'): EmailForm {
  return {
    preset,
    address: '',
    username: '',
    password: '',
    ...EMAIL_PRESETS[preset],
    smtpPort: 465,
  };
}

/** The form for "Đổi mật khẩu": what the API shows back, never the password. */
export function emailFormFrom(publicInfo: Readonly<Record<string, string>>): EmailForm {
  const preset = EMAIL_PRESET_KEYS.find((key) => key === publicInfo.preset) ?? 'other';
  return {
    ...emptyEmailForm(preset),
    address: publicInfo.address ?? '',
    imapHost: publicInfo.imapHost ?? EMAIL_PRESETS[preset].imapHost,
    smtpHost: publicInfo.smtpHost ?? EMAIL_PRESETS[preset].smtpHost,
  };
}

/** Switching preset fills its servers; "Khác" keeps what was typed. */
export function withPreset(form: EmailForm, preset: EmailPreset): EmailForm {
  if (preset === 'other') return { ...form, preset };
  return { ...form, preset, ...EMAIL_PRESETS[preset], smtpPort: 465 };
}

/** The `credentials` text of `PUT /api/connectors/email` (JSON, sent once). */
export function emailCredentialsText(form: EmailForm): string {
  const username = form.username.trim();
  return JSON.stringify({
    preset: form.preset,
    address: form.address.trim(),
    ...(username ? { username } : {}),
    password: form.password,
    imap: { host: form.imapHost.trim(), port: 993 },
    smtp: { host: form.smtpHost.trim(), port: form.smtpPort },
  });
}

export function emailFormReady(form: EmailForm): boolean {
  return (
    form.address.trim() !== '' &&
    form.password !== '' &&
    form.imapHost.trim() !== '' &&
    form.smtpHost.trim() !== ''
  );
}

/** Form fields a 400 names (`credentials.imap.host` → `imap.host`). */
export function credentialFields(paths: readonly string[]): readonly string[] {
  return [
    ...new Set(
      paths
        .filter((path) => path.startsWith('credentials.'))
        .map((path) => path.slice('credentials.'.length)),
    ),
  ];
}

/* ---------- filters ---------- */

export interface EmailFilter {
  readonly folder: string;
  readonly senders: readonly string[];
}

const SENDER = /^(?:[^\s@<>"(),;:]+)?@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}$/;

/**
 * The "Chỉ thư từ" box: one sender per line, comma or semicolon; `a@b.vn` or `@b.vn`.
 * Lower-case, duplicates dropped; anything else comes back in `invalid`.
 */
export function parseSenders(text: string): {
  readonly senders: readonly string[];
  readonly invalid: readonly string[];
} {
  const entries = text
    .split(/[\n,;]+/)
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean);
  return {
    senders: [...new Set(entries.filter((entry) => SENDER.test(entry)))],
    invalid: entries.filter((entry) => !SENDER.test(entry)),
  };
}

/** A stored filter, or null when the config is not one (never trusted blindly). */
export function filterOf(config: unknown): EmailFilter | null {
  if (typeof config !== 'object' || config === null) return null;
  const { folder, senders } = config as { folder?: unknown; senders?: unknown };
  if (typeof folder !== 'string' || !Array.isArray(senders)) return null;
  return { folder, senders: senders.filter((entry): entry is string => typeof entry === 'string') };
}

/** A folder with every mail (`\All`) and no sender: the worker sees the whole mailbox (D4). */
export function wholeMailbox(flags: readonly string[], senders: readonly string[]): boolean {
  return senders.length === 0 && flags.includes('\\All');
}

/* ---------- approvals ---------- */

/** The domain after `@`, lower-case ("" when none). */
export function domainOf(address: string): string {
  const at = address.lastIndexOf('@');
  return at < 0
    ? ''
    : address
        .slice(at + 1)
        .trim()
        .toLowerCase();
}

/** Recipients outside the mailbox's own domain, for the approval card's "ngoài …" label (D8). */
export function isOutside(recipient: string, account: string): boolean {
  const home = domainOf(account);
  return home !== '' && domainOf(recipient) !== home;
}

/** "a@x.vn, b@y.vn" → ["a@x.vn", "b@y.vn"] for the editable To / Cc of an email approval. */
export function parseRecipients(text: string): readonly string[] {
  return text
    .split(/[\s,;]+/)
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean);
}
