import type { ConnectorErrorCode } from '@dw/core/connectors';
import {
  composeMail,
  type EmailClient,
  type MailFolder,
  type MailResult,
  type MessageDetail,
  type OutgoingMail,
} from './client.ts';

/**
 * A fake mail server for tests (change add-connector-email tasks 4.3, 5.x): folders,
 * messages, flags; every send and append is recorded. Like a real IMAP server, the sender
 * search matches a substring, so the tools' own `From` check is exercised.
 */

export interface FakeMessage extends Omit<MessageDetail, 'seen' | 'hasAttachments'> {
  readonly seen?: boolean;
}

export interface FakeFolder {
  readonly path: string;
  readonly flags?: readonly string[];
  uidValidity: string;
  readonly messages: FakeMessage[];
}

export interface FakeMailbox {
  readonly address: string;
  readonly folders: FakeFolder[];
  readonly savesSent: boolean;
  /** Mails accepted by the fake SMTP server. */
  readonly sent: OutgoingMail[];
  /** Raw messages appended, by folder path. */
  readonly appended: { readonly folder: string; readonly raw: string; readonly flags: string[] }[];
  /** Every call, by name (to prove no call reached the server). */
  readonly calls: string[];
  /** Fails every call with this code (auth_failed, tls_failed, unavailable…). */
  failWith: ConnectorErrorCode | null;
  /** Fails only SMTP sends with this code. */
  failSendWith: ConnectorErrorCode | null;
}

export function createFakeMailbox(
  init: {
    readonly address?: string;
    readonly folders?: FakeFolder[];
    readonly savesSent?: boolean;
  } = {},
): FakeMailbox {
  return {
    address: init.address ?? 'banhang@congty.vn',
    folders: init.folders ?? [
      { path: 'INBOX', uidValidity: '1712345678', messages: [] },
      { path: 'Drafts', flags: ['\\Drafts'], uidValidity: '1712345679', messages: [] },
      { path: 'Sent', flags: ['\\Sent'], uidValidity: '1712345680', messages: [] },
    ],
    savesSent: init.savesSent ?? false,
    sent: [],
    appended: [],
    calls: [],
    failWith: null,
    failSendWith: null,
  };
}

/** A message for a fake folder, with defaults. */
export function fakeMessage(
  uid: number,
  input: Partial<FakeMessage> & { readonly from: string; readonly subject?: string },
): FakeMessage {
  return {
    uid,
    date: input.date ?? new Date('2026-12-04T08:00:00Z'),
    from: { address: input.from.toLowerCase(), name: '' },
    subject: input.subject ?? `Thư ${uid}`,
    seen: input.seen ?? false,
    to: input.to ?? [{ address: 'banhang@congty.vn', name: '' }],
    cc: input.cc ?? [],
    messageId: input.messageId ?? `<m${uid}@mail.test>`,
    references: input.references ?? [],
    autoSubmitted: input.autoSubmitted ?? null,
    text: input.text ?? `Nội dung thư ${uid}`,
    attachments: input.attachments ?? [],
  };
}

export function createFakeEmailClient(box: FakeMailbox): EmailClient {
  const fail = <T>(name: string): MailResult<T> | null => {
    box.calls.push(name);
    return box.failWith ? { ok: false, code: box.failWith } : null;
  };
  const folder = (path: string) => box.folders.find((entry) => entry.path === path) ?? null;
  const special = (flag: string) =>
    box.folders.find((entry) => entry.flags?.includes(flag)) ?? null;
  const detail = (message: FakeMessage): MessageDetail => ({
    ...message,
    seen: message.seen ?? false,
    hasAttachments: message.attachments.length > 0,
  });

  return {
    address: box.address,
    savesSent: box.savesSent,
    async verify() {
      return fail('verify') ?? { ok: true, value: null };
    },
    async listFolders() {
      const failed = fail<readonly MailFolder[]>('listFolders');
      if (failed) return failed;
      return {
        ok: true,
        value: box.folders.map((entry) => ({
          path: entry.path,
          name: entry.path.split('/').pop() ?? entry.path,
          flags: entry.flags ?? [],
        })),
      };
    },
    async folderExists(path) {
      return fail<boolean>('folderExists') ?? { ok: true, value: folder(path) !== null };
    },
    async search(query) {
      const failed = fail<never>('search');
      if (failed) return failed;
      const found = folder(query.folder);
      if (!found) return { ok: false, code: 'folder_missing' };
      const senders = query.senders.map((entry) =>
        entry.startsWith('@') ? entry.slice(1) : entry,
      );
      const text = query.text?.toLowerCase();
      const messages = found.messages
        .filter((message) => (message.date ?? new Date(0)) >= query.since)
        .filter((message) => !query.unreadOnly || !message.seen)
        .filter(
          (message) =>
            senders.length === 0 ||
            senders.some((sender) => message.from?.address.includes(sender)),
        )
        .filter(
          (message) =>
            !text ||
            message.subject.toLowerCase().includes(text) ||
            message.text.toLowerCase().includes(text),
        )
        .map(detail)
        .sort((a, b) => b.uid - a.uid);
      return { ok: true, value: { uidValidity: found.uidValidity, messages } };
    },
    async fetchMessage(path, uid) {
      const failed = fail<never>('fetchMessage');
      if (failed) return failed;
      const found = folder(path);
      if (!found) return { ok: false, code: 'folder_missing' };
      const message = found.messages.find((entry) => entry.uid === uid);
      // Read-only: the stored message (and its \Seen flag) is never changed.
      return {
        ok: true,
        value: { uidValidity: found.uidValidity, message: message ? detail(message) : null },
      };
    },
    async appendDraft(mail) {
      const failed = fail<null>('appendDraft');
      if (failed) return failed;
      const drafts = special('\\Drafts');
      if (!drafts) return { ok: false, code: 'folder_missing' };
      box.appended.push({
        folder: drafts.path,
        raw: (await composeMail(mail)).toString('utf8'),
        flags: ['\\Draft', '\\Seen'],
      });
      return { ok: true, value: null };
    },
    async send(mail) {
      const failed = fail<never>('send');
      if (failed) return failed;
      if (box.failSendWith) return { ok: false, code: box.failSendWith };
      box.sent.push(mail);
      return { ok: true, value: { raw: await composeMail(mail) } };
    },
    async appendSent(raw) {
      const failed = fail<null>('appendSent');
      if (failed) return failed;
      const sent = special('\\Sent');
      if (!sent) return { ok: false, code: 'folder_missing' };
      box.appended.push({ folder: sent.path, raw: raw.toString('utf8'), flags: ['\\Seen'] });
      return { ok: true, value: null };
    },
  };
}
