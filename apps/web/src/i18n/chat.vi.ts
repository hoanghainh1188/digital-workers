/**
 * Vietnamese strings for the web chat screens (change add-webchat-ui). Merged into `vi`,
 * so components still read them through `t()` only. Notice texts come from the server
 * (they are messages); only their colour is decided here, from `noticeKind`.
 */
export const chatVi = {
  'shell.nav.chat': 'Trò chuyện',

  'chat.title': 'Trò chuyện',
  'chat.search.label': 'Tìm nhân viên số',
  'chat.search.placeholder': 'Tìm nhân viên số…',
  'chat.roster.label': 'Nhân viên số bạn được trò chuyện',
  'chat.roster.noMessages': 'Chưa trò chuyện',
  'chat.roster.noMatch': 'Không có nhân viên số nào khớp với “{q}”.',
  'chat.roster.hint': '{name} đang thử việc. Chỉ người được giao thử nhắn được, kể cả Owner.',
  'chat.roster.hintLink': 'Thêm bạn vào danh sách',

  'chat.nobody.title': 'Bạn chưa được giao việc cho nhân viên số nào',
  'chat.nobody.body':
    'Trưởng phòng hoặc Owner thêm bạn vào danh sách người được giao việc (hoặc người được giao thử) ở hồ sơ nhân viên số. Sau đó nhân viên số hiện ở đây.',
  'chat.nobody.link': 'Xem sơ đồ nhân sự số',
  'chat.pick': 'Chọn một nhân viên số ở danh sách để bắt đầu trò chuyện.',

  'chat.back': 'Về danh sách',
  'chat.profile': 'Hồ sơ',
  'chat.profile.label': 'Hồ sơ nhân viên số',
  'chat.new': 'Cuộc trò chuyện mới',
  'chat.head.meta': 'Phòng {department} · Quản lý: {manager}',
  'chat.head.metaNoManager': 'Phòng {department}',
  'chat.loading': 'Đang tải cuộc trò chuyện…',
  'chat.loadFailed': 'Không tải được cuộc trò chuyện. Tải lại trang để thử lại.',

  'chat.strip.offline': 'Mất kết nối. Đang nối lại… Tin bạn gửi được giữ lại và gửi khi có mạng.',
  'chat.strip.probation.title': 'Đang thử việc',
  'chat.strip.probation.body':
    ' · chỉ những người được giao thử nhắn được. Nội dung trò chuyện chỉ bạn xem được.',

  'chat.log.label': 'Tin nhắn',
  'chat.day.today': 'Hôm nay',
  'chat.day.yesterday': 'Hôm qua',
  'chat.hello.title': 'Giao việc cho {name}',
  'chat.hello.body':
    'Viết như nhắn một đồng nghiệp: việc cần làm, cho ai, khi nào cần. {name} không nhớ cuộc trò chuyện trước.',
  'chat.working': '{name} đang làm…',
  'chat.newMessages': 'Có tin mới ↓',
  'chat.message.sending': 'Đang gửi…',
  'chat.message.queued': 'Đang chờ mạng…',
  'chat.message.failed': 'Chưa gửi được.',
  'chat.message.retry': 'Gửi lại',

  'chat.composer.label': 'Gửi tin',
  'chat.composer.input': 'Tin nhắn cho nhân viên số',
  'chat.composer.placeholder': 'Nhắn cho {name}…',
  'chat.composer.send': 'Gửi',
  'chat.composer.hintEnter': 'Enter',
  'chat.composer.hintSend': 'gửi',
  'chat.composer.hintShift': 'Shift',
  'chat.composer.hintNewline': 'xuống dòng',
  'chat.composer.count': '{count} / {max}',
  'chat.composer.tooLong': 'Tin dài hơn {max} ký tự cần chia nhỏ.',
  'chat.composer.rateLimited': 'Bạn gửi hơi nhanh. Chờ khoảng 30 giây rồi gửi tiếp.',
  'chat.composer.invalid': 'Tin trống hoặc dài hơn {max} ký tự cần chia nhỏ.',
  'chat.composer.forbidden': 'Bạn không còn quyền giao việc cho nhân viên số này.',
  'chat.composer.closed': 'Cuộc trò chuyện đã đóng ở nơi khác. Đã mở cuộc trò chuyện mới nhất.',

  'chat.newDialog.title': 'Bắt đầu cuộc trò chuyện mới?',
  'chat.newDialog.body':
    'Nhân viên số sẽ không còn thấy các tin trước khi làm việc mới. Tin cũ được đóng lại, bạn không mở lại được trong màn này.',
  'chat.newDialog.cancel': 'Huỷ',
  'chat.newDialog.confirm': 'Bắt đầu mới',
  'chat.newDialog.failed': 'Chưa mở được cuộc trò chuyện mới. Thử lại sau ít phút.',

  'worker.profile.chat': 'Trò chuyện',
} as const;
