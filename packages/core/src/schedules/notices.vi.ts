/** Vietnamese wording for schedules, shared by web, email and Telegram (0.2 #195). */
export const SCHEDULE_TEXT = {
  daily: 'Hằng ngày',
  weekday: ['Thứ 2', 'Thứ 3', 'Thứ 4', 'Thứ 5', 'Thứ 6', 'Thứ 7', 'Chủ nhật'] as const,
  range: (from: string, to: string) => `${from} – ${to}`,
  list: (days: readonly string[]) => days.join(', '),
  monthDay: (day: number) => `Ngày ${day} hằng tháng`,
  monthLast: 'Ngày cuối tháng',
  at: (repeat: string, time: string) => `${repeat} lúc ${time}`,
  label: (time: string, repeat: string) => `${time}, ${repeat}`,
  /** Prefix line of a scheduled task's reply on chat apps (design D5). */
  replyPrefix: (label: string) => `Việc theo lịch (${label})`,
} as const;

/** Why a run failed, as told to the worker's manager — never the instruction (design D6). */
export type ScheduleFailureCause =
  | 'destination_unavailable'
  | 'owner_no_access'
  | 'task_failed'
  | 'task_stopped'
  | 'permission_denied';

/** Notices to the worker's manager on Telegram (design D6, D7); email uses packages/mail. */
export const SCHEDULE_NOTICE = {
  cause: {
    destination_unavailable:
      'nơi nhận kết quả không dùng được (nhóm đã gỡ bot, bot ngừng hoạt động hoặc người đặt lịch bỏ ghép Telegram)',
    owner_no_access: 'người đặt lịch không còn quyền giao việc cho nhân viên số này',
    task_failed: 'việc bị lỗi',
    task_stopped: 'việc dừng giữa chừng',
    permission_denied: 'nhân viên số thiếu quyền với dữ liệu được yêu cầu',
  } satisfies Record<ScheduleFailureCause, string>,
  failed: (worker: string, sentence: string, due: string, cause: string, url: string) =>
    `Lịch "${sentence}" của ${worker} chạy không thành (lần ${due}): ${cause}.\nXem tab Lịch: ${url}`,
  disabledAfterFailures: (worker: string, sentence: string, url: string) =>
    `Đã tắt lịch "${sentence}" của ${worker} sau 3 lần lỗi liền. Sửa lịch rồi bật lại tại: ${url}`,
  disabledOwner: (worker: string, sentence: string, url: string) =>
    `Đã tắt lịch "${sentence}" của ${worker} — người đặt lịch không còn quyền, hãy đặt lại: ${url}`,
} as const;
