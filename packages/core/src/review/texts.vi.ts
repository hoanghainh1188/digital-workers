import { formatVnd } from '../approvals/money.ts';
import type { ReviewKind } from './decision.ts';
import { type AlertMetrics, MONITOR_THRESHOLDS, type WorkerAlertKind } from './monitor.ts';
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
  script_import: 'Script dùng thư viện không có sẵn trong sandbox.',
  unscanned_binary: 'Không quét được nội dung file này.',
  excess_grant: 'Quyền cao hơn mức mô tả công việc cần.',
};

/** Scanner sentence for a library the sandbox does not have (add-skill-scripts D10). */
export function missingLibraryText(module: string): string {
  return `Thư viện không có sẵn trong sandbox: ${module}. Sandbox không có mạng nên không cài thêm được.`;
}

/** The sentence of one finding, with its parameters when the rule has any. */
export function findingText(
  ruleId: RuleId,
  params?: Readonly<Record<string, string>> | null,
): string {
  if (ruleId === 'script_import' && params?.module) return missingLibraryText(params.module);
  return RULE_TEXTS[ruleId];
}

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

// ── Post-official monitor (D12) ─────────────────────────────────────────────

export const ALERT_KIND_TEXTS: Readonly<Record<WorkerAlertKind, string>> = {
  cost_spike: 'Chi phí ngày tăng vọt',
  repeated_failures: 'Lỗi lặp lại',
  connector_denials: 'Gọi connector bất thường: bị chặn vì vượt quyền',
  connector_volume: 'Gọi connector bất thường: số lần gọi',
  stranger_messages: 'Người lạ nhắn bot',
};

/**
 * Short names of a Task's stop reason, shared by the alert card and the task log (0.2 #305);
 * an unknown code shows as is.
 */
export const STOP_REASON_LABELS: Readonly<Record<string, string>> = {
  error: 'lỗi',
  runner_lost: 'mất tiến trình chạy',
  max_steps: 'quá số bước',
  max_seconds: 'quá thời gian',
  max_charge: 'quá chi phí một việc',
  credit_exhausted: 'hết credit',
  budget_exhausted: 'hết ngân sách tháng',
  permission_denied: 'thiếu quyền dữ liệu',
  script_timeout: 'script chạy quá thời gian',
  no_access: 'không có quyền dùng worker',
  worker_unavailable: 'worker không sẵn sàng',
  worker_suspended: 'worker tạm nghỉ',
  worker_offboarded: 'worker đã nghỉ việc',
  approval_rejected: 'bị từ chối duyệt',
  approval_expired: 'quá hạn duyệt',
};

/** The stop reason as a sentence on its own (task log): first letter upper case. */
export function stopReasonText(code: string): string {
  const label = STOP_REASON_LABELS[code] ?? code;
  return label.charAt(0).toUpperCase() + label.slice(1);
}

const num = (value: unknown) => (typeof value === 'number' ? value : 0);
const vnd = (value: unknown) => formatVnd(num(value));

/** One sentence of an alert, from its numbers only (spec worker-monitoring). */
export function alertSentence(kind: WorkerAlertKind, metrics: AlertMetrics): string {
  switch (kind) {
    case 'cost_spike':
      return metrics.basis === 'budget'
        ? `Hôm nay đã tiêu ${vnd(metrics.todayVnd)}, từ ${MONITOR_THRESHOLDS.costBudgetPercent}% ngân sách tháng ${vnd(metrics.budgetVnd)} trở lên.`
        : `Hôm nay đã tiêu ${vnd(metrics.todayVnd)}, trung bình 7 ngày trước ${vnd(metrics.averageVnd)} mỗi ngày.`;
    case 'repeated_failures': {
      const reasons = Array.isArray(metrics.reasons)
        ? metrics.reasons.map((code) => STOP_REASON_LABELS[code] ?? code).join(', ')
        : '';
      return `${num(metrics.tasks)} việc kết thúc Lỗi hoặc Dừng trong ${MONITOR_THRESHOLDS.failureWindowMinutes} phút${reasons ? ` (${reasons})` : ''}.`;
    }
    case 'connector_denials':
      return `${num(metrics.denials)} lần bị chặn vì vượt quyền connector hôm nay.`;
    case 'connector_volume':
      return `${num(metrics.calls)} lần gọi connector hôm nay, trung bình 7 ngày trước ${num(metrics.averageCalls)} lần mỗi ngày.`;
    case 'stranger_messages':
      return `${num(metrics.messages)} tin từ tài khoản chưa ghép hôm nay.`;
  }
}
