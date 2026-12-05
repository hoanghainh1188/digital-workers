/**
 * Fixed Vietnamese texts of connectors (change add-connector-google-sheets D3, D8, 0.2 #212):
 * the model and people only ever see these, never a raw error from the outside system.
 */

/** Outside errors, by kind (design D3). */
export type ConnectorErrorCode =
  | 'auth_failed'
  | 'not_shared'
  | 'not_found'
  | 'bad_range'
  | 'unavailable'
  | 'needs_check';

export const CONNECTOR_ERROR_TEXTS: Readonly<Record<ConnectorErrorCode, string>> = {
  auth_failed: 'Kết nối Google Sheets cần kiểm tra lại',
  needs_check: 'Kết nối Google Sheets cần kiểm tra lại',
  not_shared: 'File không còn được chia sẻ cho tài khoản dịch vụ của công ty',
  not_found: 'Không tìm thấy file trên Google Sheets',
  bad_range: 'Không tìm thấy trang hoặc dải ô này trong file',
  unavailable: 'Google Sheets đang quá tải hoặc không trả lời, thử lại sau',
};

export const CONNECTOR_TEXTS = {
  /** To the model: a connector tool that could not run this time. */
  toolUnavailable: 'Công cụ này tạm thời không dùng được.',
  /** Given to the model when the sheet named does not exist; the sheet list follows as data. */
  sheetMissing: (sheet: string) => `Không có trang "${sheet}" trong file. Các trang có trong file:`,
  /** After a cut read, outside the data block (design D10). */
  readCut: (next: string) => `Đã cắt vì quá dài. Đọc tiếp từ ô ${next}.`,
  fileUnopenable: '(không mở được)',
  noFiles: 'Chưa có file nào được cấp quyền.',
  noContext: 'Không chạy được hành động connector khi chưa kiểm tra quyền.',
} as const;

/** API errors of the connector pages (design D12). */
export const CONNECTOR_API_TEXTS = {
  identityTaken:
    'Service account này đã được dùng ở nơi khác — hãy tạo service account riêng cho công ty',
  rejectedByGoogle: 'Google không chấp nhận khoá này',
  shareWith: (email: string) => `Hãy chia sẻ file cho ${email} rồi thử lại`,
  notConnected: 'Công ty chưa kết nối Google Sheets',
  notSheetsLink: 'Link này không phải link Google Sheets',
} as const;

/** Grant levels in sentences (D8 notices). */
export const GRANT_LEVEL_TEXTS = { read: 'đọc', draft: 'soạn nháp', write: 'ghi' } as const;

/** The manager's notice of a Task stopped for lack of a grant (D8): no file, no value. */
export const GRANT_NOTICE = {
  denied: (worker: string, connector: string, need: string) =>
    `${worker} vừa định ${need} dữ liệu ${connector} mà không có quyền nên việc đã dừng.`,
  linkLabel: 'Xem quyền dữ liệu của worker',
  telegram: (lead: string, url: string) => `${lead}\nXem quyền dữ liệu: ${url}`,
} as const;
