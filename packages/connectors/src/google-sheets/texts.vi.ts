import type { GrantLevel } from '@dw/core/approvals';
import type { ConnectorErrorCode } from '@dw/core/connectors';
import type { ReviewKeywords } from '@dw/core/review';

/** Outside errors of Google Sheets, by kind (change 9 D3; same sentences as before). */
export const SHEETS_ERRORS: Readonly<Record<ConnectorErrorCode, string>> = {
  auth_failed: 'Kết nối Google Sheets cần kiểm tra lại',
  needs_check: 'Kết nối Google Sheets cần kiểm tra lại',
  not_shared: 'File không còn được chia sẻ cho tài khoản dịch vụ của công ty',
  not_found: 'Không tìm thấy file trên Google Sheets',
  bad_range: 'Không tìm thấy trang hoặc dải ô này trong file',
  unavailable: 'Google Sheets đang quá tải hoặc không trả lời, thử lại sau',
  host_blocked: 'Kết nối Google Sheets cần kiểm tra lại',
  tls_failed: 'Google Sheets đang quá tải hoặc không trả lời, thử lại sau',
  folder_missing: 'Không tìm thấy trang hoặc dải ô này trong file',
  message_not_found: 'Không tìm thấy file trên Google Sheets',
};

/** API errors of the Google Sheets connector page (change 9 D12; same sentences as before). */
export const SHEETS_API_TEXTS = {
  identityTaken:
    'Service account này đã được dùng ở nơi khác — hãy tạo service account riêng cho công ty',
  credentialsRejected: 'Google không chấp nhận khoá này',
  shareWith: (email: string) => `Hãy chia sẻ file cho ${email} rồi thử lại`,
  notConnected: 'Công ty chưa kết nối Google Sheets',
  wrongResource: 'Link này không phải link Google Sheets',
} as const;

/** Vietnamese texts of the Google Sheets tools (labels, summaries, results). */
export const SHEETS_TEXTS = {
  labels: {
    draft: 'ghi nháp vào Google Sheets',
    append: 'thêm dòng vào Google Sheets',
    update: 'sửa ô trên Google Sheets',
  },
  levels: { read: 'đọc', draft: 'soạn nháp', write: 'ghi' } satisfies Record<GrantLevel, string>,
  unknownFile: 'file Google Sheets',
  fileLine: (id: string, level: string) => `File ${id} — quyền: ${level}`,
  sheetsLine: (sheets: readonly string[]) => `Các trang: ${sheets.join(', ')}`,
  readHeader: (sheet: string, range: string) => `Trang: ${sheet} · Dải: ${range}`,
  moreRows: (n: number) => `… và ${n} dòng nữa`,
  draftTarget: (file: string) => `Ghi nháp vào ${file} · trang nháp của worker`,
  appendTarget: (file: string, sheet: string) => `Thêm dòng vào ${file} · trang ${sheet}`,
  updateTarget: (file: string, sheet: string, range: string) =>
    `Ghi vào ${file} · trang ${sheet} · ${range}`,
  draftDone: (rows: number, file: string) => `Đã ghi nháp ${rows} dòng vào ${file}.`,
  writeDone: (rows: number, file: string, sheet: string) =>
    `Đã thêm ${rows} dòng vào ${file} · trang ${sheet}.`,
  updateDone: (file: string, sheet: string, range: string) =>
    `Đã ghi vào ${file} · trang ${sheet} · ${range}.`,
  appended: (rows: number, sheet: string) => `Đã thêm ${rows} dòng vào trang ${sheet}.`,
  updated: (cells: number, sheet: string) => `Đã ghi ${cells} ô vào trang ${sheet}.`,
} as const;

/**
 * Words of the excess-grant check (change add-review-and-scanner D4): nouns that name this
 * connector's data, and verbs by the level a job needs.
 */
export const SHEETS_REVIEW_KEYWORDS: ReviewKeywords = {
  nouns: ['sheet', 'bảng tính', 'bảng', 'excel', 'file'],
  verbs: {
    write: ['cập nhật', 'ghi', 'nhập liệu', 'thêm dòng', 'điền', 'sửa'],
    draft: ['soạn', 'nháp', 'chuẩn bị'],
    read: ['đọc', 'xem', 'tra', 'tổng hợp', 'tóm tắt', 'báo cáo', 'đối chiếu', 'theo dõi'],
  },
};
