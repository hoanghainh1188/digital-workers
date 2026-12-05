import { htmlToText } from './html-to-text.ts';

/**
 * The parts of a mail the model may see (change add-connector-email D6, D9): the text, and
 * for attachments only their name, type and size. Built from IMAP BODYSTRUCTURE; attachment
 * content is never downloaded.
 */

/** Per mail, in UTF-8 bytes (0.2 #222). */
export const MAX_MAIL_BYTES = 32 * 1024;

/** The fields of an IMAP BODYSTRUCTURE node this module uses (imapflow shape). */
export interface StructureNode {
  readonly part?: string;
  readonly type: string;
  readonly parameters?: Readonly<Record<string, string>>;
  readonly disposition?: string;
  readonly dispositionParameters?: Readonly<Record<string, string>>;
  readonly size?: number;
  readonly childNodes?: readonly StructureNode[];
}

export interface AttachmentInfo {
  readonly name: string;
  readonly type: string;
  readonly size: number;
}

export interface TextPart {
  readonly part: string;
  readonly html: boolean;
  readonly charset: string;
}

const isAttachment = (node: StructureNode) =>
  node.disposition?.toLowerCase() === 'attachment' ||
  (!node.type.toLowerCase().startsWith('text/') &&
    !node.type.toLowerCase().startsWith('multipart/'));

/** The part to show: text/plain first, else text/html; null when there is none. */
export function pickTextPart(root: StructureNode): TextPart | null {
  let plain: TextPart | null = null;
  let html: TextPart | null = null;
  const visit = (node: StructureNode) => {
    const type = node.type.toLowerCase();
    if (node.childNodes?.length) {
      for (const child of node.childNodes) visit(child);
      return;
    }
    if (isAttachment(node)) return;
    const charset = node.parameters?.charset ?? 'utf-8';
    const part = node.part ?? '1';
    if (type === 'text/plain' && !plain) plain = { part, html: false, charset };
    if (type === 'text/html' && !html) html = { part, html: true, charset };
  };
  visit(root);
  return plain ?? html;
}

/** Name, type and size of every attachment (never its content, D9). */
export function listAttachments(root: StructureNode): readonly AttachmentInfo[] {
  const found: AttachmentInfo[] = [];
  const visit = (node: StructureNode) => {
    if (node.childNodes?.length) {
      for (const child of node.childNodes) visit(child);
      return;
    }
    if (!isAttachment(node)) return;
    const name = node.dispositionParameters?.filename ?? node.parameters?.name ?? '(không tên)';
    found.push({ name: name.slice(0, 200), type: node.type.toLowerCase(), size: node.size ?? 0 });
  };
  visit(root);
  return found;
}

/** Bytes of a part in its charset as text; an unknown charset reads as UTF-8 (D6). */
export function decodeCharset(bytes: Uint8Array, charset: string): string {
  try {
    return new TextDecoder(charset.trim().toLowerCase() || 'utf-8').decode(bytes);
  } catch {
    return new TextDecoder('utf-8').decode(bytes);
  }
}

/** The shown text of a part: HTML becomes text. */
export function partText(bytes: Uint8Array, part: TextPart): string {
  const text = decodeCharset(bytes, part.charset).replace(/\r\n?/g, '\n');
  return part.html ? htmlToText(text) : text.trim();
}

/** Cuts to `max` UTF-8 bytes on a character boundary. */
export function cutText(
  text: string,
  max = MAX_MAIL_BYTES,
): { readonly text: string; readonly cut: boolean } {
  if (Buffer.byteLength(text, 'utf8') <= max) return { text, cut: false };
  let bytes = 0;
  let end = 0;
  for (const char of text) {
    const size = Buffer.byteLength(char, 'utf8');
    if (bytes + size > max) break;
    bytes += size;
    end += char.length;
  }
  return { text: text.slice(0, end), cut: true };
}

/** "240 KB" style size. */
export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
