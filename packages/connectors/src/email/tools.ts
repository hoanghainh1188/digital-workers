import { clip } from '@dw/core/approvals';
import type { ConnectorErrorCode } from '@dw/core/connectors';
import { wrapData } from '@dw/core/runtime';
import { z } from 'zod';
import type { CodeFilled, ConnectorTool, ToolContext, ToolResult } from '../types.ts';
import type { EmailClient, MailAddress, MessageDetail, OutgoingMail } from './client.ts';
import { domainOf } from './credentials.ts';
import { type EmailFilter, filterOf, senderMatches } from './filter.ts';
import { cutText, formatSize } from './mime.ts';
import { EMAIL_ERRORS, EMAIL_TEXTS } from './texts.vi.ts';

/**
 * The email tools (change add-connector-email D6, D7, D9, 0.2 #219 – #223). Read tools run at
 * once; drafting and sending are actions of the approval engine, and sending always needs an
 * approval. Everything taken from a mail reaches the model wrapped as data.
 */

export const MAX_RECIPIENTS = 20;
export const MAX_SUBJECT = 255;
export const MAX_BODY = 20_000;
export const MAX_SEARCH = 20;
export const MAX_DAYS = 90;
/** Body preview on the approval summary (D8). */
const PREVIEW_CHARS = 200;

type Ctx = ToolContext<EmailClient>;

const mailboxParam = z.uuid();
/** `"<UIDVALIDITY>-<UID>"`: a UID only means something with its UIDVALIDITY (D6). */
const messageIdParam = z.string().regex(/^\d{1,10}-\d{1,10}$/);
const recipient = z
  .string()
  .trim()
  .toLowerCase()
  .max(254)
  .regex(/^[^\s@<>"(),;:]+@[a-z0-9.-]+\.[a-z]{2,}$/);
const subject = z
  .string()
  .trim()
  .min(1)
  .max(MAX_SUBJECT)
  .refine((value) => !/[\r\n]/.test(value));
const body = z.string().min(1).max(MAX_BODY);

const mailboxSchema = {
  type: 'string',
  description: 'Id bộ lọc thư (lấy từ email_list_mailboxes)',
} as const;
const messageIdSchema = {
  type: 'string',
  description: 'Mã thư lấy từ email_search, dạng "1712345678-4821"',
} as const;
const outgoingProperties = {
  mailbox: mailboxSchema,
  to: {
    type: 'array',
    description: `Người nhận (địa chỉ email), tổng To + Cc tối đa ${MAX_RECIPIENTS}`,
    items: { type: 'string' },
  },
  cc: { type: 'array', description: 'Người nhận Cc (tuỳ chọn)', items: { type: 'string' } },
  subject: { type: 'string', description: `Tiêu đề, tối đa ${MAX_SUBJECT} ký tự, một dòng` },
  body: { type: 'string', description: `Nội dung chữ thuần, tối đa ${MAX_BODY} ký tự` },
  reply_to_message_id: {
    type: 'string',
    description: 'Mã thư đang trả lời (tuỳ chọn), lấy từ email_search',
  },
} as const;

const failure = (code: ConnectorErrorCode, error = EMAIL_ERRORS[code]): ToolResult => ({
  ok: false,
  error,
  code,
});

const source = (resourceId: string) => `email:${resourceId.toLowerCase()}`;

/** The checked filter of a filter tool (the runtime always sets it for these tools). */
function checked(ctx: Ctx): { readonly id: string; readonly filter: EmailFilter } | null {
  if (!ctx.resource) throw new Error('email tool called without a checked filter');
  const filter = filterOf(ctx.resource.config);
  return filter ? { id: ctx.resource.id, filter } : null;
}

const showAddress = (entry: MailAddress | null) =>
  entry ? (entry.name ? `${entry.name} <${entry.address}>` : entry.address) : '(không rõ)';

const day = (date: Date | null) => (date ? date.toISOString().slice(0, 16).replace('T', ' ') : '');

function parseMessageId(id: string): { readonly uidValidity: string; readonly uid: number } {
  const [uidValidity = '', uid = '0'] = id.split('-');
  return { uidValidity, uid: Number(uid) };
}

/**
 * A message of the filter, or `message_not_found` (D6): another UIDVALIDITY, a UID not in the
 * folder, or a sender outside the filter all read as "not found" — never a permission error,
 * and never a hint that the message exists.
 */
async function messageOfFilter(
  ctx: Ctx,
  filter: EmailFilter,
  id: string,
): Promise<
  | { readonly ok: true; readonly message: MessageDetail }
  | { readonly ok: false; readonly code: ConnectorErrorCode }
> {
  const { uidValidity, uid } = parseMessageId(id);
  const fetched = await ctx.client.fetchMessage(filter.folder, uid, ctx.signal);
  if (!fetched.ok) return fetched;
  const message = fetched.value.message;
  if (
    fetched.value.uidValidity !== uidValidity ||
    !message ||
    !senderMatches(filter, message.from?.address ?? null)
  ) {
    return { ok: false, code: 'message_not_found' };
  }
  return { ok: true, message };
}

const listParams = z.strictObject({});
export const emailListMailboxes: ConnectorTool<z.infer<typeof listParams>, EmailClient> = {
  name: 'email_list_mailboxes',
  description:
    'Liệt kê các bộ lọc thư bạn được cấp quyền: id, mức quyền (đọc / soạn nháp / gửi thư) và tên bộ lọc.',
  inputSchema: { type: 'object', properties: {}, required: [], additionalProperties: false },
  params: listParams,
  level: 'read',
  visibility: 'private',
  async run(ctx) {
    if (ctx.files.length === 0) return { ok: true, text: EMAIL_TEXTS.noFilters };
    const blocks = ctx.files.map(
      ({ resource, level }) =>
        `${EMAIL_TEXTS.filterLine(resource.id, EMAIL_TEXTS.levels[level])}\n${wrapData(source(resource.id), resource.title)}`,
    );
    return { ok: true, text: blocks.join('\n\n') };
  },
};

const searchParams = z.strictObject({
  mailbox: mailboxParam,
  text: z.string().trim().min(1).max(200).optional(),
  from: z.string().trim().toLowerCase().min(1).max(254).optional(),
  unread_only: z.boolean().optional(),
  since_days: z.number().int().min(1).max(MAX_DAYS).optional(),
  limit: z.number().int().min(1).max(MAX_SEARCH).optional(),
});
export const emailSearch: ConnectorTool<z.infer<typeof searchParams>, EmailClient> = {
  name: 'email_search',
  description:
    'Tìm thư trong một bộ lọc, mới nhất trước: theo chữ, người gửi, chưa đọc; trong tối đa 90 ngày, tối đa 20 thư. Không đánh dấu thư là đã đọc.',
  inputSchema: {
    type: 'object',
    properties: {
      mailbox: mailboxSchema,
      text: { type: 'string', description: 'Chữ cần tìm trong tiêu đề / nội dung (tuỳ chọn)' },
      from: { type: 'string', description: 'Một phần địa chỉ người gửi (tuỳ chọn)' },
      unread_only: { type: 'boolean', description: 'Chỉ thư chưa đọc' },
      since_days: {
        type: 'integer',
        description: 'Trong bao nhiêu ngày gần đây (1–90, mặc định 14)',
      },
      limit: { type: 'integer', description: 'Số thư tối đa (1–20, mặc định 10)' },
    },
    required: ['mailbox'],
    additionalProperties: false,
  },
  params: searchParams,
  level: 'read',
  visibility: 'private',
  resourceParam: 'mailbox',
  async run(ctx, params) {
    const target = checked(ctx);
    if (!target) return failure('folder_missing');
    const days = params.since_days ?? 14;
    const limit = params.limit ?? 10;
    const result = await ctx.client.search(
      {
        folder: target.filter.folder,
        senders: target.filter.senders,
        ...(params.text ? { text: params.text } : {}),
        unreadOnly: params.unread_only ?? false,
        since: new Date(Date.now() - days * 86_400_000),
        limit,
      },
      ctx.signal,
    );
    if (!result.ok) return failure(result.code);
    const messages = result.value.messages
      .filter((message) => senderMatches(target.filter, message.from?.address ?? null))
      .filter((message) => !params.from || (message.from?.address ?? '').includes(params.from))
      .slice(0, limit);
    if (messages.length === 0) return { ok: true, text: EMAIL_TEXTS.noMessages };
    const lines = messages.map((message) =>
      [
        `Mã: ${result.value.uidValidity}-${message.uid}`,
        day(message.date),
        `Từ: ${showAddress(message.from)}`,
        `Tiêu đề: ${message.subject}`,
        message.seen ? EMAIL_TEXTS.read : EMAIL_TEXTS.unread,
        ...(message.hasAttachments ? [EMAIL_TEXTS.hasAttachments] : []),
      ].join(' · '),
    );
    return {
      ok: true,
      text: `${EMAIL_TEXTS.searchHeader(messages.length)}\n${wrapData(source(target.id), lines.join('\n'))}`,
    };
  },
};

const readParams = z.strictObject({ mailbox: mailboxParam, message_id: messageIdParam });
export const emailRead: ConnectorTool<z.infer<typeof readParams>, EmailClient> = {
  name: 'email_read',
  description:
    'Đọc một thư trong bộ lọc: người gửi, người nhận, tiêu đề, nội dung chữ và tên tệp đính kèm. Không đánh dấu thư là đã đọc.',
  inputSchema: {
    type: 'object',
    properties: { mailbox: mailboxSchema, message_id: messageIdSchema },
    required: ['mailbox', 'message_id'],
    additionalProperties: false,
  },
  params: readParams,
  level: 'read',
  visibility: 'private',
  resourceParam: 'mailbox',
  async run(ctx, params) {
    const target = checked(ctx);
    if (!target) return failure('folder_missing');
    const found = await messageOfFilter(ctx, target.filter, params.message_id);
    if (!found.ok) return failure(found.code);
    const { message } = found;
    const content = cutText(message.text);
    const lines = [
      `Từ: ${showAddress(message.from)}`,
      `Tới: ${message.to.map(showAddress).join(', ')}`,
      ...(message.cc.length ? [`Cc: ${message.cc.map(showAddress).join(', ')}`] : []),
      `Ngày: ${day(message.date)}`,
      `Tiêu đề: ${message.subject}`,
      '',
      content.text,
      ...(message.attachments.length ? [''] : []),
      ...message.attachments.map((file) =>
        EMAIL_TEXTS.attachment(file.name, file.type, formatSize(file.size)),
      ),
    ];
    const data = wrapData(source(target.id), lines.join('\n'));
    return { ok: true, text: content.cut ? `${data}\n${EMAIL_TEXTS.readCut}` : data };
  },
};

const outgoingParams = z
  .strictObject({
    mailbox: mailboxParam,
    to: z.array(recipient).min(1).max(MAX_RECIPIENTS),
    cc: z
      .array(recipient)
      .max(MAX_RECIPIENTS - 1)
      .optional(),
    subject,
    body,
    reply_to_message_id: messageIdParam.optional(),
  })
  .refine((value) => value.to.length + (value.cc?.length ?? 0) <= MAX_RECIPIENTS, {
    path: ['cc'],
  });
type OutgoingParams = z.infer<typeof outgoingParams>;
/** Code-filled payload fields (never the model's): filter name, mailbox address. */
type Shown = OutgoingParams & CodeFilled;

/** "a@x.vn, b@y.vn (ngoài congty.vn)" — recipients outside the mailbox's domain marked (D8). */
export function markRecipients(list: readonly string[], account: string | undefined): string {
  const home = account ? domainOf(account) : null;
  return list
    .map((entry) =>
      home && domainOf(entry) !== home ? `${entry} (${EMAIL_TEXTS.outside(home)})` : entry,
    )
    .join(', ');
}

function summarizeOutgoing(lead: string, params: Shown): string {
  const preview =
    params.body.length > PREVIEW_CHARS
      ? `${params.body.slice(0, PREVIEW_CHARS)}… ${EMAIL_TEXTS.seeAll}`
      : params.body;
  return clip(
    [
      lead,
      `${EMAIL_TEXTS.to}: ${markRecipients(params.to, params.account)}`,
      ...(params.cc?.length
        ? [`${EMAIL_TEXTS.cc}: ${markRecipients(params.cc, params.account)}`]
        : []),
      `${EMAIL_TEXTS.subject}: ${params.subject}`,
      ...(params.reply_to_message_id
        ? [params.replyTo ? EMAIL_TEXTS.replyTo(params.replyTo) : EMAIL_TEXTS.replyUnknown]
        : []),
      preview,
    ].join('\n'),
  );
}

/**
 * The mail to send or file (D7): `From` is always the mailbox; a reply is checked against the
 * filter again now (UIDVALIDITY included) and threads with In-Reply-To / References.
 */
async function buildMail(
  ctx: Ctx,
  params: OutgoingParams,
): Promise<
  | { readonly ok: true; readonly mail: OutgoingMail }
  | { readonly ok: false; readonly result: ToolResult }
> {
  const target = checked(ctx);
  if (!target) return { ok: false, result: failure('folder_missing') };
  const base = {
    from: ctx.client.address,
    to: params.to,
    cc: params.cc ?? [],
    subject: params.subject,
    text: params.body,
    autoReplied: false,
  };
  if (!params.reply_to_message_id) return { ok: true, mail: base };
  const found = await messageOfFilter(ctx, target.filter, params.reply_to_message_id);
  if (!found.ok) {
    return {
      ok: false,
      result:
        found.code === 'message_not_found'
          ? failure('message_not_found', EMAIL_TEXTS.replyMissing)
          : failure(found.code),
    };
  }
  const original = found.message;
  const auto = original.autoSubmitted;
  return {
    ok: true,
    mail: {
      ...base,
      subject: /^re:/i.test(params.subject) ? params.subject : `Re: ${params.subject}`,
      ...(original.messageId
        ? {
            inReplyTo: original.messageId,
            references: [...original.references, original.messageId].slice(-20),
          }
        : {}),
      // RFC 3834: mark only replies to automatic mail; a person approved every mail (D7).
      autoReplied: auto !== null && auto !== 'no',
    },
  };
}

/** One line, bounded: a subject is outside data and may hold anything. */
const oneLine = (text: string, max: number) => {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
};

/**
 * The mail a reply answers, for the approval card (D8): read from the filter like `run` does,
 * so a mail outside the filter is never described. Nothing on any error.
 */
async function describeReply(
  ctx: Ctx,
  params: OutgoingParams,
): Promise<Pick<CodeFilled, 'replyTo'>> {
  if (!params.reply_to_message_id) return {};
  const target = checked(ctx);
  if (!target) return {};
  const found = await messageOfFilter(ctx, target.filter, params.reply_to_message_id);
  if (!found.ok) return {};
  const { from, subject } = found.message;
  return {
    replyTo: EMAIL_TEXTS.replyLine(oneLine(showAddress(from), 160), oneLine(subject, 200)),
  };
}

export const emailCreateDraft: ConnectorTool<OutgoingParams, EmailClient> = {
  name: 'email_create_draft',
  description:
    'Tạo thư nháp (thư mới hoặc trả lời một thư trong bộ lọc) trong thư mục Nháp của hộp thư. Thư nháp không được gửi đi.',
  inputSchema: {
    type: 'object',
    properties: outgoingProperties,
    required: ['mailbox', 'to', 'subject', 'body'],
    additionalProperties: false,
  },
  params: outgoingParams,
  level: 'draft',
  visibility: 'private',
  resourceParam: 'mailbox',
  action: {
    label: EMAIL_TEXTS.labels.draft,
    risk: 'normal',
    conditions: ['always'],
    mandatoryConditions: [],
    editable: ['to', 'cc', 'subject', 'body'],
    facts: (params) => ({ recipients: [...params.to, ...(params.cc ?? [])] }),
    summarize: (params) => summarizeOutgoing(EMAIL_TEXTS.draftTarget(params.account ?? ''), params),
    doneText: (params) => EMAIL_TEXTS.drafted(params.subject),
  },
  describe: describeReply,
  async run(ctx, params) {
    const built = await buildMail(ctx, params);
    if (!built.ok) return built.result;
    const result = await ctx.client.appendDraft(built.mail, ctx.signal);
    if (!result.ok) {
      return result.code === 'folder_missing'
        ? failure('folder_missing', EMAIL_TEXTS.draftsMissing)
        : failure(result.code);
    }
    return { ok: true, text: EMAIL_TEXTS.drafted(built.mail.subject) };
  },
};

export const emailSend: ConnectorTool<OutgoingParams, EmailClient> = {
  name: 'email_send',
  description:
    'Gửi một thư (thư mới hoặc trả lời một thư trong bộ lọc) từ hộp thư của công ty. Mỗi lần gửi luôn cần người duyệt trước. Không gửi kèm tệp, không có BCC.',
  inputSchema: {
    type: 'object',
    properties: outgoingProperties,
    required: ['mailbox', 'to', 'subject', 'body'],
    additionalProperties: false,
  },
  params: outgoingParams,
  level: 'write',
  visibility: 'private',
  resourceParam: 'mailbox',
  action: {
    label: EMAIL_TEXTS.labels.send,
    risk: 'high',
    // Always, and the mandatory rule cannot be narrowed (0.2 #221, #225).
    conditions: ['always'],
    mandatoryConditions: ['always'],
    editable: ['to', 'cc', 'subject', 'body'],
    facts: (params) => ({ recipients: [...params.to, ...(params.cc ?? [])] }),
    summarize: (params) => summarizeOutgoing(EMAIL_TEXTS.sendTarget(params.account ?? ''), params),
    doneText: (params) => EMAIL_TEXTS.sent(params.subject),
  },
  describe: describeReply,
  async run(ctx, params) {
    const built = await buildMail(ctx, params);
    if (!built.ok) return built.result;
    // Once: a failed send is never retried (a double send is worse than none, D7).
    const sent = await ctx.client.send(built.mail, ctx.signal);
    // A timeout or a dropped connection during / after DATA may still have delivered the mail:
    // say so, so the approver checks "Đã gửi" instead of sending it again.
    if (!sent.ok) {
      return sent.code === 'unavailable'
        ? failure('unavailable', EMAIL_TEXTS.sendUncertain)
        : failure(sent.code);
    }
    let note = '';
    if (!ctx.client.savesSent) {
      const filed = await ctx.client.appendSent(sent.value.raw, ctx.signal);
      if (!filed.ok) note = EMAIL_TEXTS.sentNotSaved;
    }
    return { ok: true, text: `${EMAIL_TEXTS.sent(built.mail.subject)}${note}` };
  },
};

export const EMAIL_TOOLS = [
  emailListMailboxes,
  emailSearch,
  emailRead,
  emailCreateDraft,
  emailSend,
] as const;
