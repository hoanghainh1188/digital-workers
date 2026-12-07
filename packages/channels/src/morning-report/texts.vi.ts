/**
 * Every user-facing string of the morning report (change add-payroll-and-morning-report D6).
 * Telegram is plain text (no parse_mode); the email uses the same lines.
 */

const two = (value: number) => String(value).padStart(2, '0');

/** `2026-12-07` → `07/12`. */
export const shortDay = (day: string): string => `${day.slice(8, 10)}/${day.slice(5, 7)}`;
/** `2026-12-07` → `07/12/2026`. */
export const longDay = (day: string): string => `${shortDay(day)}/${day.slice(0, 4)}`;

/** 141200 → `141.200đ`. */
export const vnd = (amount: number): string =>
  `${Math.trunc(amount)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, '.')}đ`;

/** 456 minutes → `7,6` (one decimal, Vietnamese comma). */
export const hours = (minutes: number): string =>
  (Math.round(minutes / 6) / 10).toFixed(1).replace('.', ',');

/** An instant as `14:30 07/12`, Vietnam time. */
export const deadline = (at: Date): string => {
  const local = new Date(at.getTime() + 7 * 60 * 60 * 1000);
  return `${two(local.getUTCHours())}:${two(local.getUTCMinutes())} ${two(local.getUTCDate())}/${two(local.getUTCMonth() + 1)}`;
};

export const WORKER_ALERT_LABELS: Readonly<Record<string, string>> = {
  cost_spike: 'chi phí tăng bất thường',
  repeated_failures: 'lỗi lặp lại',
  connector_denials: 'bị từ chối quyền dữ liệu',
  connector_volume: 'dùng dữ liệu nhiều bất thường',
  stranger_messages: 'tin nhắn từ người lạ',
};

export const MORNING_REPORT_TEXTS = {
  title: (date: string, place: string, test: boolean) =>
    `☀️ Báo cáo sáng · ${longDay(date)} — ${place}${test ? ' (gửi thử)' : ''}`,
  place: (company: string, department: string | null) =>
    department ? `${company} — Phòng ${department}` : company,
  period: (first: string, last: string) =>
    first === last ? `Hôm qua (${shortDay(last)})` : `Từ ${shortDay(first)} đến ${shortDay(last)}`,
  totals: (tasks: number, chargeVnd: number, minutes: number) =>
    `Tổng: ${tasks} việc · Chi phí ${vnd(chargeVnd)} · Tiết kiệm ~${hours(minutes)} giờ (ước tính)`,
  overhead: (chargeVnd: number) => `Trong đó chi phí chung: ${vnd(chargeVnd)}`,
  worker: (name: string, tasks: number, chargeVnd: number) =>
    `• ${name}: ${tasks} việc · ${vnd(chargeVnd)}`,
  moreWorkers: (count: number) => `và ${count} nhân viên số khác`,
  alertsHeading: 'Cảnh báo',
  budgetExhausted: (name: string, month: string, budgetVnd: number) =>
    `🔴 ${name} đã dùng hết ngân sách T${month} (${vnd(budgetVnd)}) — đã ngừng nhận việc mới.`,
  budgetWarning: (
    name: string,
    percent: number,
    month: string,
    spendVnd: number,
    budgetVnd: number,
  ) =>
    `⚠️ ${name} đã dùng ${percent}% ngân sách T${month} (${vnd(spendVnd).slice(0, -1)} / ${vnd(budgetVnd)}).`,
  workerAlert: (name: string, count: number, label: string) =>
    `⚠️ ${name}: ${count} cảnh báo ${label} chưa xử lý.`,
  moreWarnings: (count: number) => `và ${count} cảnh báo khác — xem trên web`,
  creditLow: (balanceVnd: number) => `⚠️ Credit công ty sắp hết (còn ${vnd(balanceVnd)}).`,
  creditExhausted: '🔴 Công ty đã hết credit — nhân viên số không gọi được mô hình AI.',
  approvalsHeading: (count: number) => `Việc chờ bạn duyệt (${count})`,
  approval: (code: string, worker: string, action: string, summary: string, due: Date) =>
    `#${code} · ${worker} muốn ${action}: ${summary} · hạn ${deadline(due)}`,
  /** The email lists only worker, action and code (approval-inbox email policy). */
  approvalEmail: (code: string, worker: string, action: string) =>
    `#${code} · ${worker} · ${action}`,
  moreApprovals: (count: number) => `và ${count} việc khác — xem trong hộp duyệt`,
  link: (url: string) => `Mở hộp duyệt & bảng lương: ${url}`,
  approveButton: (code: string) => `✅ Đồng ý ${code}`,
  rejectButton: (code: string) => `❌ Từ chối ${code}`,
  sendButton: (code: string) => `Gửi ${code}`,
  backButton: 'Thôi',
  approvedButton: (code: string) => `Đã đồng ý · ${code}`,
  rejectedButton: (code: string) => `Đã từ chối · ${code}`,
  closedButton: (code: string) => `Đã xử lý · ${code}`,
  emailSubject: (date: string, place: string, test: boolean) =>
    `Báo cáo sáng ${longDay(date)} — ${place}${test ? ' (gửi thử)' : ''}`,
  emailGreeting: (name: string) => `Chào ${name},`,
  emailButton: 'Mở hộp duyệt & bảng lương',
} as const;
