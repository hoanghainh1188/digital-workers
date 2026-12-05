/**
 * Fixed Vietnamese texts of connectors (change add-connector-google-sheets D3, D8, 0.2 #212):
 * the model and people only ever see these, never a raw error from the outside system.
 */

/**
 * Outside errors, by kind (design D3). Each connector has its own sentence for every code
 * (change add-connector-email D5, `ConnectorDefinition.texts.errors`).
 */
export type ConnectorErrorCode =
  | 'auth_failed'
  | 'not_shared'
  | 'not_found'
  | 'bad_range'
  | 'unavailable'
  | 'needs_check'
  | 'host_blocked'
  | 'tls_failed'
  | 'folder_missing'
  | 'message_not_found';

export const CONNECTOR_ERROR_CODES: readonly ConnectorErrorCode[] = [
  'auth_failed',
  'not_shared',
  'not_found',
  'bad_range',
  'unavailable',
  'needs_check',
  'host_blocked',
  'tls_failed',
  'folder_missing',
  'message_not_found',
];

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

/** API errors of the connector pages that do not depend on the connector (design D12). */
export const CONNECTOR_API_TEXTS = {
  /** A form resource whose fields do not pass the connector's schema. */
  badForm: 'Thông tin chưa hợp lệ',
} as const;

/** The manager's notice of a Task stopped for lack of a grant (D8): no file, no value. */
export const GRANT_NOTICE = {
  denied: (worker: string, connector: string, need: string) =>
    `${worker} vừa định ${need} dữ liệu ${connector} mà không có quyền nên việc đã dừng.`,
  linkLabel: 'Xem quyền dữ liệu của worker',
  telegram: (lead: string, url: string) => `${lead}\nXem quyền dữ liệu: ${url}`,
} as const;
