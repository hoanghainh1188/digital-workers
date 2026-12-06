import { clip } from './actions.ts';

/**
 * Vietnamese texts of approvals (change add-approval-inbox, spec approvals / approval-inbox).
 * Fixed sentences: never written by a model, never cost credit (CLAUDE.md: strings in i18n).
 */

/** Pieces of a rule sentence and of approver names. */
export const RULE_TEXT = {
  when: 'Khi',
  needs: 'thì cần',
  approve: 'duyệt.',
  always: '(luôn luôn)',
  externalRecipient: 'cho người ngoài công ty',
  table: (table: string) => `vào bảng "${table}"`,
  amountGt: (amount: string) => `với số tiền lớn hơn ${amount}`,
  manager: 'người quản lý',
  departmentHead: 'trưởng phòng',
  ownerAdmin: 'Owner hoặc Admin',
  named: (role: string, name: string) => `${role} (${name})`,
  and: ' và ',
} as const;

export const APPROVAL_TEXTS = {
  /** To the assigner when the Task stops (spec approvals "Hành động có quy tắc"). */
  waiting: (approvers: string, workerName: string) =>
    `Việc này cần ${approvers} duyệt. ${workerName} làm tiếp khi được duyệt.`,
  approved: (approverName: string, doneText: string) => `${approverName} đã đồng ý. ${doneText}`,
  rejected: (approverName: string, reason: string | null) =>
    reason ? `${approverName} từ chối: "${reason}".` : `${approverName} từ chối.`,
  expired: 'Quá 72 giờ không ai duyệt, việc đã hủy.',
  cancelledSuspended: (workerName: string) =>
    `${workerName} đang tạm nghỉ nên việc chờ duyệt đã hủy.`,
  cancelledOffboarded: (workerName: string) =>
    `${workerName} đã nghỉ việc nên việc chờ duyệt đã hủy.`,
  executeFailed: (approverName: string) =>
    `${approverName} đã đồng ý nhưng có lỗi khi làm việc này. Việc không được làm lại tự động.`,
  /** Tool result for a call identical to one still waiting (0.2 #194). */
  duplicate: (code: string) =>
    `Việc này đã có yêu cầu duyệt ${code} đang chờ. Không tạo yêu cầu mới, không gửi lại.`,
  /** Tool result when an action needing no approval failed or ran out of time. */
  actionFailed: 'Có lỗi khi làm việc này, không chắc việc đã được làm. Không tự làm lại.',
  /** Tool result for a parameter error: the model may fix it and call again. */
  badParams: 'Tham số của hành động không hợp lệ: ',
  waitingData: 'Các việc của cuộc trò chuyện này đang chờ duyệt (mã việc · nội dung):',
  remindedCard: 'Việc này đã chờ hơn 24 giờ.',
  noRight: 'Bạn không có quyền duyệt việc này.',
  alreadyDecided: 'Việc này đã được xử lý.',
} as const;

/** Telegram request messages and buttons (design D8, D11, 0.2 #192). */
export const TELEGRAM_APPROVAL_TEXTS = {
  request: (code: string, workerName: string, label: string, summary: string, deadline: string) =>
    [
      `🔔 Cần duyệt · ${code}`,
      `${workerName} định ${label}:`,
      clip(summary),
      `Hạn duyệt: ${deadline}. Quá hạn việc tự hủy.`,
    ].join('\n'),
  reminder: (code: string) => `⏰ Nhắc: việc ${code} đã chờ hơn 24 giờ.`,
  confirm: 'Chắc chắn đồng ý? Việc này không lấy lại được.',
  approveButton: '✅ Đồng ý',
  rejectButton: '❌ Từ chối',
  webButton: '✏️ Xem đủ / sửa trên web',
  sendButton: 'Gửi',
  backButton: 'Thôi',
  decided: {
    approved: (code: string) => `Đã đồng ý · ${code}`,
    /** One group approved, another still has to (0.2 #176). */
    partial: (code: string) => `Bạn đã đồng ý · ${code}. Đang chờ người duyệt khác.`,
    rejected: (code: string) => `Đã từ chối · ${code}`,
    expired: (code: string) => `Quá hạn · việc đã hủy · ${code}`,
    cancelled: (code: string) => `Đã hủy · ${code}`,
    done: (code: string) => `Đã đồng ý · ${code} · đã làm xong`,
    failed: (code: string) => `Đã đồng ý · ${code} · có lỗi khi làm`,
  },
} as const;

/**
 * Zalo request and command replies (change add-channel-zalo-dm D7): plain text, the person
 * answers with the short code. The result names code and summary so a mistyped code shows.
 */
export const ZALO_APPROVAL_TEXTS = {
  request: (input: {
    code: string;
    workerName: string;
    label: string;
    summary: string;
    deadline: string;
    url: string | null;
    reminder: boolean;
  }) =>
    [
      `${input.reminder ? 'Nhắc lại: c' : 'C'}ần anh/chị duyệt · ${input.code}`,
      `${input.workerName} muốn ${input.label}: ${clip(input.summary)}`,
      `Hạn: ${input.deadline}. Quá hạn việc tự hủy.`,
      `Trả lời "1 ${input.code}" để đồng ý, "2 ${input.code}" để từ chối.`,
      ...(input.url ? [`Xem đủ / sửa: ${input.url}`] : []),
    ].join('\n'),
  confirm: (code: string, confirm: string) =>
    `Chắc chắn đồng ý ${code}? Việc này không lấy lại được. Trả lời "1 ${code} ${confirm}" trong 5 phút để gửi.`,
  approved: (code: string, what: string) => `Đã đồng ý · ${code} — ${what}`,
  partial: (code: string, what: string) =>
    `Bạn đã đồng ý · ${code} — ${what}. Đang chờ người duyệt khác.`,
  rejected: (code: string, what: string) => `Đã từ chối · ${code} — ${what}`,
  /** "<worker> muốn <loại hành động>: <tóm tắt>" — the line of the request. */
  what: (workerName: string, label: string, summary: string) =>
    `${workerName} muốn ${label}: ${clip(summary)}`,
  notFound: 'Không tìm thấy việc chờ duyệt với mã này.',
  wrongConfirm: (code: string) =>
    `Mã xác nhận không đúng hoặc đã hết hạn. Trả lời "1 ${code}" để lấy mã mới.`,
  tooManyWrong: 'Bạn đã nhập sai quá nhiều lần, thử lại sau một giờ.',
} as const;

/** "16:02, 01/12" in Vietnam time (UTC+7, no daylight saving). */
export function formatDeadline(at: Date): string {
  const local = new Date(at.getTime() + 7 * 60 * 60 * 1000);
  const two = (value: number) => String(value).padStart(2, '0');
  return `${two(local.getUTCHours())}:${two(local.getUTCMinutes())}, ${two(local.getUTCDate())}/${two(local.getUTCMonth() + 1)}`;
}

/** The private Telegram request of an Approval (design D8): code, worker, what, deadline. */
export function approvalRequestMessage(input: {
  readonly code: string;
  readonly workerName: string;
  readonly actionLabel: string;
  readonly summary: string;
  readonly expiresAt: Date;
}): string {
  return TELEGRAM_APPROVAL_TEXTS.request(
    input.code,
    input.workerName,
    input.actionLabel,
    input.summary,
    formatDeadline(input.expiresAt),
  );
}
