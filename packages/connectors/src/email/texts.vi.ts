import type { GrantLevel } from '@dw/core/approvals';
import type { ConnectorErrorCode } from '@dw/core/connectors';
import type { ReviewKeywords } from '@dw/core/review';

/**
 * Fixed Vietnamese texts of the email connector (change add-connector-email D3, D6, D8,
 * 0.2 #222): the model and people only ever see these, never a raw error of a mail server.
 */

export const EMAIL_ERRORS: Readonly<Record<ConnectorErrorCode, string>> = {
  auth_failed: 'Kết nối email cần kiểm tra lại',
  needs_check: 'Kết nối email cần kiểm tra lại',
  not_shared: 'Kết nối email cần kiểm tra lại',
  not_found: 'Không tìm thấy thư này',
  bad_range: 'Tham số tìm thư không hợp lệ',
  unavailable: 'Máy chủ thư không trả lời, thử lại sau',
  host_blocked: 'Máy chủ thư không hợp lệ',
  tls_failed: 'Máy chủ thư không có chứng chỉ bảo mật hợp lệ',
  folder_missing: 'Không tìm thấy thư mục này trong hộp thư',
  message_not_found: 'Không tìm thấy thư này',
};

export const EMAIL_API_TEXTS = {
  identityTaken: 'Hộp thư này đã được dùng ở nơi khác',
  credentialsRejected: 'Máy chủ thư không chấp nhận email hoặc mật khẩu này',
  notConnected: 'Công ty chưa kết nối email',
  wrongResource: 'Email dùng bộ lọc thư, không dùng link',
} as const;

export const EMAIL_TEXTS = {
  levels: { read: 'đọc', draft: 'soạn nháp', write: 'gửi thư' } satisfies Record<
    GrantLevel,
    string
  >,
  labels: { draft: 'soạn nháp email', send: 'gửi email' },
  noFilters: 'Chưa có bộ lọc thư nào được cấp quyền.',
  filterLine: (id: string, level: string) => `Bộ lọc ${id} — quyền: ${level}`,
  noMessages: 'Không có thư nào khớp.',
  searchHeader: (count: number) => `Tìm thấy ${count} thư (mới nhất trước):`,
  readCut: 'Đã cắt nội dung thư vì quá dài.',
  draftsMissing: 'Không tìm thấy thư mục Nháp của hộp thư',
  replyMissing: 'Không tìm thấy thư cần trả lời',
  /** A send that timed out or dropped may have gone out: never invite a blind resend. */
  sendUncertain:
    'Không chắc thư đã được gửi. Kiểm tra thư mục Đã gửi của hộp thư trước khi gửi lại.',
  attachment: (name: string, type: string, size: string) =>
    `Tệp đính kèm: ${name} (${type}, ${size})`,
  outside: (domain: string) => `ngoài ${domain}`,
  sendTarget: (account: string) => `Gửi email từ ${account}`,
  draftTarget: (account: string) => `Soạn nháp email trong ${account}`,
  to: 'Tới',
  cc: 'Cc',
  subject: 'Tiêu đề',
  /** D8: the mail a reply answers, as code read it ("<người gửi> — <tiêu đề>"). */
  replyTo: (line: string) => `Trả lời thư của ${line}`,
  /** The lookup found nothing (or failed): the send checks the mail again anyway. */
  replyUnknown: 'Trả lời một thư trong bộ lọc',
  replyLine: (sender: string, subject: string) => `${sender} — ${subject || '(không tiêu đề)'}`,
  seeAll: 'Xem đủ nội dung trên hộp duyệt',
  sent: (subject: string) => `Đã gửi email "${subject}".`,
  sentNotSaved: ' (chưa lưu được vào thư mục Đã gửi)',
  drafted: (subject: string) => `Đã tạo thư nháp "${subject}" trong thư mục Nháp.`,
  unread: 'chưa đọc',
  read: 'đã đọc',
  hasAttachments: 'có tệp đính kèm',
  /** UI warning for a filter on the whole mailbox (D4). */
  wholeMailbox: 'Bộ lọc này cho worker thấy mọi thư trong hộp thư',
  /** UI note: Microsoft mailboxes are not supported in the MVP (0.2 #217). */
  microsoftUnsupported: 'Chưa hỗ trợ hộp thư Microsoft (Outlook.com, Microsoft 365)',
} as const;

/**
 * Words of the excess-grant check (change add-review-and-scanner D4): nouns that name this
 * connector's data, and verbs by the level a job needs.
 */
export const EMAIL_REVIEW_KEYWORDS: ReviewKeywords = {
  nouns: ['email', 'mail', 'thư', 'hộp thư'],
  verbs: {
    write: ['gửi', 'trả lời', 'phản hồi'],
    draft: ['soạn', 'nháp', 'chuẩn bị'],
    read: ['đọc', 'xem', 'tra', 'tổng hợp', 'tóm tắt', 'báo cáo', 'đối chiếu', 'theo dõi'],
  },
};
