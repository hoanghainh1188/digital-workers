/**
 * Vietnamese strings of the "Việc đã làm" tab (change add-skill-scripts-ui D6). Merged into
 * `vi`; components read them through `t()` only. Stop reasons come from @dw/core
 * (`stopReasonText`, 0.2 #305); a run's status from the review screen's keys (D3).
 */
export const tasksVi = {
  'tasks.title': 'Việc đã làm',
  'tasks.hint': 'Mới nhất trước · không hiện nội dung tin nhắn hay file',
  'tasks.empty.title': 'Chưa có việc nào',
  'tasks.empty.body':
    'Khi {worker} nhận việc qua web chat, Telegram, Zalo hoặc lịch, mỗi việc hiện ở đây kèm trạng thái, thời gian và tiền đã dùng.',
  'tasks.more': 'Xem thêm',
  'tasks.loadingMore': 'Đang tải thêm…',

  'tasks.today': 'Hôm nay',
  'tasks.source.web': 'Web',
  'tasks.source.telegram': 'Telegram',
  'tasks.source.zalo': 'Zalo',
  'tasks.source.schedule': 'Lịch',
  'tasks.by': '{name} giao',
  'tasks.byUnknown': 'Không rõ người giao',
  'tasks.bySchedule': 'Theo lịch',
  'tasks.skill': 'Kỹ năng {name}',
  'tasks.steps': '{n} bước',
  'tasks.scriptRuns': '{n} lần chạy script',

  'tasks.status.queued': 'Đang chờ',
  'tasks.status.running': 'Đang chạy',
  'tasks.status.waiting_approval': 'Chờ duyệt',
  'tasks.status.succeeded': 'Xong',
  'tasks.status.failed': 'Lỗi',
  'tasks.status.stopped': 'Đã dừng',
  'tasks.status.cancelled': 'Đã huỷ',

  'tasks.duration.s': '{s} giây',
  'tasks.duration.ms': '{m} phút {s} giây',
  'tasks.duration.hm': '{h} giờ {m} phút',

  'tasks.fact.created': 'Tạo',
  'tasks.fact.started': 'Bắt đầu',
  'tasks.fact.finished': 'Kết thúc',
  'tasks.fact.reason': 'Lý do',

  'tasks.runs.label': 'Các lần chạy script',
  'tasks.file.in': 'Vào',
  'tasks.file.out': 'Ra',
  'tasks.file.noOutput': 'Không có file ra',
  'tasks.file.purged': 'Đã xoá sau 90 ngày',
  'tasks.file.download': 'Tải {name}',
} as const;
