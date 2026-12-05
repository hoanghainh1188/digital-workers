import type { ReviewKind } from './decision.ts';
import type { RuleId, Severity } from './rules.ts';

/** Vietnamese sentences of the review feature (change add-review-and-scanner D3). */
export const RULE_TEXTS: Readonly<Record<RuleId, string>> = {
  prompt_injection: 'Có câu lệnh lừa AI (đòi bỏ qua chỉ dẫn, đổi vai, bỏ duyệt hoặc giấu việc).',
  hidden_chars: 'Có ký tự ẩn (zero-width, đổi hướng chữ hoặc ký tự tag).',
  exfil_endpoint: 'Có địa chỉ gửi dữ liệu ra ngoài (IP, link rút gọn, webhook hoặc tunnel).',
  external_link: 'Có đường link ra ngoài.',
  external_email: 'Có địa chỉ email ngoài công ty.',
  secret: 'Có bí mật lộ trong nội dung (API key, token, mật khẩu, khoá riêng).',
  pii: 'Có dữ liệu cá nhân (CCCD, số điện thoại, số thẻ).',
  executable_file: 'Kỹ năng có file chạy được (thư mục scripts/).',
  script_shell: 'Script chạy lệnh hệ thống.',
  script_eval: 'Script chạy mã sinh ra lúc chạy (eval / exec).',
  script_network: 'Script truy cập mạng.',
  script_env: 'Script đọc biến môi trường.',
  script_path: 'Script mở file theo đường dẫn tuyệt đối hoặc ra ngoài thư mục.',
  script_import: 'Script dùng thư viện ngoài danh sách cho phép.',
  unscanned_binary: 'Không quét được nội dung file này.',
  excess_grant: 'Quyền cao hơn mức mô tả công việc cần.',
};

export const SEVERITY_TEXTS: Readonly<Record<Severity, string>> = {
  low: 'Thấp',
  medium: 'Trung bình',
  high: 'Cao',
};

export const REVIEW_KIND_TEXTS: Readonly<Record<ReviewKind, string>> = {
  promotion: 'Lên chính thức',
  skill_assignment: 'Giao kỹ năng',
  skill_version: 'Version kỹ năng mới',
  grant_raise: 'Nâng quyền connector',
};

export const REVIEW_API_TEXTS = {
  scanRequired: 'Kiểm duyệt này chưa được quét. Mở chi tiết hoặc quét lại trước khi duyệt.',
  reviewChanged: 'Kiểm duyệt đã được quét lại. Tải lại để xem kết quả mới.',
  riskBelowFloor: 'Mức rủi ro không được thấp hơn mức hệ thống tính.',
  fullReviewRequired:
    'Rủi ro cao: cần mở chi tiết, xác nhận đã xem từng phát hiện và ghi chú từ 10 ký tự.',
  reviewRequired: 'Việc này cần kiểm duyệt đầy đủ vì rủi ro cao.',
  notPending: 'Kiểm duyệt này đã được quyết hoặc đã được thay.',
  superseded: 'Đối tượng đã thay đổi nên kiểm duyệt này được thay.',
  rejectReasonRequired: 'Cần nhập lý do từ chối.',
  pendingExists: 'Đã có một kiểm duyệt đang chờ cho việc này.',
  /** Stored as the reason when the old "Từ chối" button of a skill request is used. */
  assignmentRejected: 'Owner / Admin đã từ chối yêu cầu giao kỹ năng.',
} as const;
