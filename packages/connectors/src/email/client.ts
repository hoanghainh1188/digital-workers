import { promises as dns } from 'node:dns';
import type { Readable } from 'node:stream';
import type { ConnectorErrorCode } from '@dw/core/connectors';
import { ImapFlow, type MessageAddressObject, type SearchObject } from 'imapflow';
import nodemailer, { type Transporter } from 'nodemailer';
import MailComposer from 'nodemailer/lib/mail-composer';
import { EMAIL_PRESETS, type EmailCredentials, emailUsername } from './credentials.ts';
import { type LookupFn, resolveMailHost } from './host.ts';
import {
  type AttachmentInfo,
  listAttachments,
  partText,
  pickTextPart,
  type StructureNode,
} from './mime.ts';

/**
 * The mail client the email tools run against (change add-connector-email D3, D6, D7). The
 * real one speaks IMAP (`imapflow`, folders opened read-only: EXAMINE, BODY.PEEK) and SMTP
 * (`nodemailer`, TLS only); tests use `createFakeEmailClient`. Errors become a code — never
 * the raw server text, which may echo the login.
 */

export type MailResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly code: ConnectorErrorCode };

export interface MailAddress {
  readonly address: string;
  readonly name: string;
}

export interface MailFolder {
  readonly path: string;
  readonly name: string;
  /** Special-use flags (`\All`, `\Sent`, `\Drafts`…). */
  readonly flags: readonly string[];
}

export interface MessageSummary {
  readonly uid: number;
  readonly date: Date | null;
  readonly from: MailAddress | null;
  readonly subject: string;
  readonly seen: boolean;
  readonly hasAttachments: boolean;
}

export interface MessageDetail extends MessageSummary {
  readonly to: readonly MailAddress[];
  readonly cc: readonly MailAddress[];
  readonly messageId: string | null;
  readonly references: readonly string[];
  /** The `Auto-Submitted` header, lower-case, or null (RFC 3834, D7). */
  readonly autoSubmitted: string | null;
  readonly text: string;
  readonly attachments: readonly AttachmentInfo[];
}

export interface SearchQuery {
  readonly folder: string;
  /** The filter's senders, searched on the server; the caller filters `From` again (D4). */
  readonly senders: readonly string[];
  readonly text?: string;
  readonly unreadOnly: boolean;
  readonly since: Date;
  /** How many of the newest matches to return. */
  readonly limit: number;
}

export interface OutgoingMail {
  readonly from: string;
  readonly to: readonly string[];
  readonly cc: readonly string[];
  readonly subject: string;
  readonly text: string;
  readonly inReplyTo?: string;
  readonly references?: readonly string[];
  /** Replying to an automatic mail: `Auto-Submitted: auto-replied` (D7). */
  readonly autoReplied: boolean;
}

export interface EmailClient {
  /** The mailbox address: `From` of every mail (never the model's, D7). */
  readonly address: string;
  /** True when the server files sent mail itself (Gmail): no APPEND to \Sent (D7). */
  readonly savesSent: boolean;
  /** Logs in with IMAP and SMTP (D2). */
  verify(signal: AbortSignal): Promise<MailResult<null>>;
  listFolders(signal: AbortSignal): Promise<MailResult<readonly MailFolder[]>>;
  folderExists(folder: string, signal: AbortSignal): Promise<MailResult<boolean>>;
  /** Newest first; `uidValidity` of the folder at the time of the search. */
  search(
    query: SearchQuery,
    signal: AbortSignal,
  ): Promise<
    MailResult<{ readonly uidValidity: string; readonly messages: readonly MessageSummary[] }>
  >;
  /** `message` null when the UID is not in the folder. Never sets `\Seen`. */
  fetchMessage(
    folder: string,
    uid: number,
    signal: AbortSignal,
  ): Promise<MailResult<{ readonly uidValidity: string; readonly message: MessageDetail | null }>>;
  /** Into the `\Drafts` folder with `\Draft`; `folder_missing` when there is none. */
  appendDraft(mail: OutgoingMail, signal: AbortSignal): Promise<MailResult<null>>;
  /** Sends once; the raw message is returned for \Sent. */
  send(mail: OutgoingMail, signal: AbortSignal): Promise<MailResult<{ readonly raw: Buffer }>>;
  appendSent(raw: Buffer, signal: AbortSignal): Promise<MailResult<null>>;
}

const CONNECT_TIMEOUT_MS = 10_000;
const COMMAND_TIMEOUT_MS = 20_000;
/** At most this many newest UIDs are looked at per search (filtering `From` in code). */
const SEARCH_SCAN = 500;
/** A text part larger than this is not downloaded whole (the shown text is cut at 32 KB). */
const MAX_PART_DOWNLOAD = 256 * 1024;

const TLS_CODES = new Set([
  'CERT_HAS_EXPIRED',
  'CERT_NOT_YET_VALID',
  'DEPTH_ZERO_SELF_SIGNED_CERT',
  'SELF_SIGNED_CERT_IN_CHAIN',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
  'ERR_TLS_CERT_ALTNAME_INVALID',
  'ESOCKET_TLS',
]);

/** An IMAP / SMTP / TLS error as a code (D3, spec "Lỗi từ máy chủ thư"). */
export function mailErrorCode(error: unknown): ConnectorErrorCode {
  const err = (error ?? {}) as {
    code?: unknown;
    authenticationFailed?: unknown;
    serverResponseCode?: unknown;
    responseCode?: unknown;
  };
  const code = typeof err.code === 'string' ? err.code : '';
  if (err.authenticationFailed === true || code === 'EAUTH') return 'auth_failed';
  if (err.serverResponseCode === 'AUTHENTICATIONFAILED') return 'auth_failed';
  if (TLS_CODES.has(code) || code.startsWith('ERR_SSL') || code.startsWith('ERR_TLS')) {
    return 'tls_failed';
  }
  if (err.serverResponseCode === 'NONEXISTENT') return 'folder_missing';
  return 'unavailable';
}

const asAddress = (entry: MessageAddressObject | undefined): MailAddress | null =>
  entry?.address ? { address: entry.address.toLowerCase(), name: entry.name ?? '' } : null;

const addresses = (list: readonly MessageAddressObject[] | undefined): MailAddress[] =>
  (list ?? []).flatMap((entry) => {
    const one = asAddress(entry);
    return one ? [one] : [];
  });

/** A header's value from a raw header block (unfolded), or null. */
export function headerValue(raw: string, name: string): string | null {
  const unfolded = raw.replace(/\r?\n[ \t]+/g, ' ');
  const match = new RegExp(`^${name}:[ \\t]*(.*)$`, 'im').exec(unfolded);
  return match?.[1]?.trim() ?? null;
}

const messageIds = (value: string | null): string[] => value?.match(/<[^<>\s]+>/g) ?? [];

/** Builds the raw message once: sent, filed as draft and filed in \Sent alike. */
export async function composeMail(mail: OutgoingMail): Promise<Buffer> {
  return new MailComposer({
    from: mail.from,
    to: [...mail.to],
    cc: mail.cc.length ? [...mail.cc] : undefined,
    subject: mail.subject,
    text: mail.text,
    ...(mail.inReplyTo ? { inReplyTo: mail.inReplyTo } : {}),
    ...(mail.references?.length ? { references: [...mail.references] } : {}),
    ...(mail.autoReplied ? { headers: { 'Auto-Submitted': 'auto-replied' } } : {}),
  })
    .compile()
    .build();
}

async function readStream(stream: Readable, max: number): Promise<Uint8Array> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of stream) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as string);
    chunks.push(buffer);
    size += buffer.length;
    if (size >= max) break;
  }
  return Buffer.concat(chunks).subarray(0, max);
}

export interface EmailClientOptions {
  /** DNS lookup of the mail hosts; tests pass a fake. */
  readonly lookup?: LookupFn;
}

const defaultLookup: LookupFn = (host) => dns.lookup(host, { all: true, verbatim: true });

export function createEmailClient(
  creds: EmailCredentials,
  options: EmailClientOptions = {},
): EmailClient {
  const lookup = options.lookup ?? defaultLookup;
  const auth = { user: emailUsername(creds), pass: creds.password };

  /** Runs `work` with a logged-in IMAP session to the checked address (D3), then logs out. */
  async function withImap<T>(
    signal: AbortSignal,
    work: (imap: ImapFlow) => Promise<MailResult<T>>,
  ): Promise<MailResult<T>> {
    const host = await resolveMailHost(creds.imap.host, lookup);
    if (!host.ok) return host;
    if (signal.aborted) return { ok: false, code: 'unavailable' };
    const imap = new ImapFlow({
      host: host.ip,
      port: creds.imap.port,
      secure: true,
      servername: host.servername,
      tls: { servername: host.servername, rejectUnauthorized: true, minVersion: 'TLSv1.2' },
      auth,
      logger: false,
      emitLogs: false,
      disableAutoIdle: true,
      connectionTimeout: CONNECT_TIMEOUT_MS,
      greetingTimeout: CONNECT_TIMEOUT_MS,
      socketTimeout: COMMAND_TIMEOUT_MS,
    });
    imap.on('error', () => {});
    const stop = () => imap.close();
    signal.addEventListener('abort', stop, { once: true });
    try {
      await imap.connect();
      return await work(imap);
    } catch (error) {
      return { ok: false, code: mailErrorCode(error) };
    } finally {
      signal.removeEventListener('abort', stop);
      await imap.logout().catch(() => imap.close());
    }
  }

  /** Runs `work` in a folder opened read-only (EXAMINE): no flag can change (D6). */
  const inFolder = <T>(
    signal: AbortSignal,
    folder: string,
    work: (imap: ImapFlow, uidValidity: string) => Promise<MailResult<T>>,
  ) =>
    withImap(signal, async (imap) => {
      const lock = await imap.getMailboxLock(folder, { readOnly: true });
      try {
        const mailbox = imap.mailbox;
        if (!mailbox) return { ok: false, code: 'folder_missing' } as const;
        return await work(imap, mailbox.uidValidity.toString());
      } finally {
        lock.release();
      }
    });

  async function specialFolder(imap: ImapFlow, flag: string): Promise<string | null> {
    const folders = await imap.list();
    return folders.find((entry) => entry.specialUse === flag)?.path ?? null;
  }

  async function smtp<T>(
    signal: AbortSignal,
    work: (transport: Transporter) => Promise<T>,
  ): Promise<MailResult<T>> {
    const host = await resolveMailHost(creds.smtp.host, lookup);
    if (!host.ok) return host;
    const transport = nodemailer.createTransport({
      host: host.ip,
      port: creds.smtp.port,
      secure: creds.smtp.port === 465,
      requireTLS: creds.smtp.port === 587,
      tls: { servername: host.servername, rejectUnauthorized: true, minVersion: 'TLSv1.2' },
      auth,
      logger: false,
      debug: false,
      connectionTimeout: CONNECT_TIMEOUT_MS,
      greetingTimeout: CONNECT_TIMEOUT_MS,
      socketTimeout: COMMAND_TIMEOUT_MS,
    });
    const stop = () => transport.close();
    signal.addEventListener('abort', stop, { once: true });
    try {
      return { ok: true, value: await work(transport) };
    } catch (error) {
      return { ok: false, code: mailErrorCode(error) };
    } finally {
      signal.removeEventListener('abort', stop);
      transport.close();
    }
  }

  return {
    address: creds.address,
    savesSent: EMAIL_PRESETS[creds.preset].savesSent,

    async verify(signal) {
      const imap = await withImap(signal, async () => ({ ok: true, value: null }));
      if (!imap.ok) return imap;
      const sent = await smtp(signal, (transport) => transport.verify());
      return sent.ok ? { ok: true, value: null } : sent;
    },

    listFolders: (signal) =>
      withImap(signal, async (imap) => {
        const folders = await imap.list();
        return {
          ok: true,
          value: folders
            .filter((entry) => !entry.flags.has('\\Noselect') && !entry.flags.has('\\NonExistent'))
            .slice(0, 500)
            .map((entry) => ({
              path: entry.path,
              name: entry.name,
              flags: [
                ...new Set([...(entry.specialUse ? [entry.specialUse] : []), ...entry.flags]),
              ],
            })),
        };
      }),

    folderExists: (folder, signal) =>
      withImap(signal, async (imap) => {
        const status = await imap.status(folder, { uidValidity: true }).catch(() => false as const);
        return { ok: true, value: status !== false };
      }),

    search: (query, signal) =>
      inFolder(signal, query.folder, async (imap, uidValidity) => {
        const criteria: SearchObject = {
          since: query.since,
          ...(query.unreadOnly ? { seen: false } : {}),
          ...(query.text ? { text: query.text } : {}),
        };
        const senders = query.senders.map((entry) =>
          entry.startsWith('@') ? entry.slice(1) : entry,
        );
        if (senders.length === 1) criteria.from = senders[0];
        if (senders.length > 1) criteria.or = senders.map((from) => ({ from }));
        const found = await imap.search(criteria, { uid: true });
        const uids = (found || []).sort((a, b) => b - a).slice(0, SEARCH_SCAN);
        if (uids.length === 0) return { ok: true, value: { uidValidity, messages: [] } };
        const messages: MessageSummary[] = [];
        for await (const message of imap.fetch(
          uids.join(','),
          { uid: true, envelope: true, flags: true, bodyStructure: true },
          { uid: true },
        )) {
          messages.push({
            uid: message.uid,
            date: message.envelope?.date ? new Date(message.envelope.date) : null,
            from: asAddress(message.envelope?.from?.[0]),
            subject: message.envelope?.subject ?? '',
            seen: message.flags?.has('\\Seen') ?? false,
            hasAttachments: message.bodyStructure
              ? listAttachments(message.bodyStructure as StructureNode).length > 0
              : false,
          });
        }
        messages.sort((a, b) => b.uid - a.uid);
        return { ok: true, value: { uidValidity, messages } };
      }),

    fetchMessage: (folder, uid, signal) =>
      inFolder<{ readonly uidValidity: string; readonly message: MessageDetail | null }>(
        signal,
        folder,
        async (imap, uidValidity) => {
          const message = await imap.fetchOne(
            String(uid),
            {
              uid: true,
              envelope: true,
              flags: true,
              bodyStructure: true,
              headers: ['references', 'auto-submitted'],
            },
            { uid: true },
          );
          if (!message || message.uid !== uid)
            return { ok: true, value: { uidValidity, message: null } };
          const structure = message.bodyStructure as StructureNode | undefined;
          const textPart = structure ? pickTextPart(structure) : null;
          let text = '';
          if (textPart) {
            const download = await imap.download(String(uid), textPart.part, {
              uid: true,
              decodeText: false,
              maxBytes: MAX_PART_DOWNLOAD,
            });
            if (download.content) {
              text = partText(await readStream(download.content, MAX_PART_DOWNLOAD), textPart);
            }
          }
          const headers = message.headers?.toString('utf8') ?? '';
          const envelope = message.envelope;
          return {
            ok: true,
            value: {
              uidValidity,
              message: {
                uid,
                date: envelope?.date ? new Date(envelope.date) : null,
                from: asAddress(envelope?.from?.[0]),
                subject: envelope?.subject ?? '',
                seen: message.flags?.has('\\Seen') ?? false,
                hasAttachments: structure ? listAttachments(structure).length > 0 : false,
                to: addresses(envelope?.to),
                cc: addresses(envelope?.cc),
                messageId: envelope?.messageId ?? null,
                references: messageIds(headerValue(headers, 'references')),
                autoSubmitted: headerValue(headers, 'auto-submitted')?.toLowerCase() ?? null,
                text,
                attachments: structure ? listAttachments(structure) : [],
              },
            },
          };
        },
      ),

    appendDraft: (mail, signal) =>
      withImap(signal, async (imap) => {
        const drafts = await specialFolder(imap, '\\Drafts');
        if (!drafts) return { ok: false, code: 'folder_missing' };
        await imap.append(drafts, await composeMail(mail), ['\\Draft', '\\Seen']);
        return { ok: true, value: null };
      }),

    async send(mail, signal) {
      const raw = await composeMail(mail);
      const sent = await smtp(signal, (transport) =>
        transport.sendMail({ raw, envelope: { from: mail.from, to: [...mail.to, ...mail.cc] } }),
      );
      return sent.ok ? { ok: true, value: { raw } } : sent;
    },

    appendSent: (raw, signal) =>
      withImap(signal, async (imap) => {
        const sentFolder = await specialFolder(imap, '\\Sent');
        if (!sentFolder) return { ok: false, code: 'folder_missing' };
        await imap.append(sentFolder, raw, ['\\Seen']);
        return { ok: true, value: null };
      }),
  };
}
