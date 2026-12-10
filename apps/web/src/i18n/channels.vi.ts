/**
 * Vietnamese strings of the chat channel screens (change add-channel-telegram-ui,
 * docs/design/screens/channel-connect.html). Merged into `vi`; components read them through
 * `t()` only.
 */
export const channelsVi = {
  'channels.telegram': 'Telegram',
  'channels.zalo': 'Zalo',
  'channels.loading': 'Đang tải kênh chat…',

  /* lifecycle and role notes */
  'channels.note.trial':
    'Bạn vẫn gắn bot trước được; ai nhắn tới sẽ nhận câu "{worker} chỉ nhận việc qua web chat" cho tới khi {worker} lên chính thức.',
  'channels.note.trial.title': '{worker} đang {status} nên chưa nhận việc trên Telegram / Zalo.',
  'channels.note.off.title': '{worker} đã nghỉ việc.',
  'channels.note.off.body': 'Bot đã rời mọi nhóm; ai nhắn riêng sẽ nhận câu báo đã nghỉ việc.',
  'channels.note.off.remove': 'Gỡ bot để xoá token và ngừng nhận tin.',
  'channels.note.viewer':
    'Chỉ Owner / Admin gắn bot và đăng ký nhóm. Muốn giao việc cho {worker} trên app chat, hãy',
  'channels.note.viewer.link': 'ghép tài khoản chat của bạn',
  'channels.note.viewer.end': 'một lần.',

  /* bot card */
  'channels.state.active': 'Đang chạy',
  'channels.state.pending': 'Đang kết nối',
  'channels.state.privacy': 'Cần chỉnh',
  'channels.state.error': 'Mất kết nối',
  'channels.state.unverified': 'Chưa nhận tin thử',
  'channels.state.none': 'Chưa gắn',
  'channels.state.offOnly': 'Chỉ báo nghỉ việc',
  'channels.zalo.sub':
    'Chỉ chat 1:1 (Zalo Bot không vào nhóm). Mỗi người ghép tài khoản Zalo riêng với từng bot.',
  'channels.bot.open': 'Mở bot',
  'channels.bot.connectedAt': 'Gắn từ',
  'channels.bot.token': 'Token',
  'channels.bot.tokenSet': 'Đã cấu hình',
  'channels.bot.groups': 'Nhóm',
  'channels.bot.groupCount': '{registered} nhóm đã đăng ký · {pending} nhóm chờ',
  'channels.bot.zaloHandle': 'Bot Zalo · {username}',
  'channels.bot.recheck': 'Kiểm tra lại',
  'channels.bot.rechecked': 'Đã kiểm tra lại.',
  'channels.bot.remove': 'Gỡ bot',
  'channels.privacy':
    'Privacy mode của bot còn bật. Trong nhóm, {worker} sẽ không thấy khi ai gọi @{username}. Trong @BotFather: /setprivacy → chọn bot → Disable, rồi bấm Kiểm tra lại. Chat riêng vẫn chạy bình thường.',
  'channels.error.state':
    '{app} từ chối token của bot (có thể token đã bị đổi). {worker} không nhận và không gửi được tin. Gỡ bot rồi gắn lại bằng token mới.',
  'channels.unverified':
    'Zalo đã lưu địa chỉ nhận tin nhưng chưa gửi thử tới được. Nhắn thử bot một câu từ điện thoại. Nếu bot không trả lời trong 1 phút, bấm Kiểm tra lại.',
  'channels.empty.viewer.title.telegram': 'Chưa có bot Telegram',
  'channels.empty.viewer.title.zalo': 'Chưa có bot Zalo',
  'channels.empty.viewer.body': 'Owner / Admin sẽ gắn khi {worker} cần làm việc trên kênh này.',
  'channels.empty.off.title.telegram': 'Không có bot Telegram',
  'channels.empty.off.title.zalo': 'Không có bot Zalo',
  'channels.empty.off.body': '{worker} đã nghỉ việc nên không gắn bot mới được.',

  /* setup */
  'channels.setup.telegram.intro':
    'Mỗi worker một bot riêng. Tạo bot trên tài khoản Telegram của công ty rồi dán token vào đây.',
  'channels.setup.telegram.step1':
    'Mở @BotFather trên Telegram, gửi /newbot, đặt tên như "{name}".',
  'channels.setup.telegram.step1.hint': 'Mỗi tài khoản Telegram tạo được tối đa 20 bot.',
  'channels.setup.telegram.step2': 'Gửi /setprivacy, chọn bot vừa tạo, chọn Disable.',
  'channels.setup.telegram.step2.hint': 'Để bot thấy khi ai đó gọi @tên bot trong nhóm.',
  'channels.setup.zalo.step1':
    'Tạo bot ở Zalo Bot Platform (bot.zaloplatforms.com) bằng tài khoản Zalo của công ty, đặt tên "{name}".',
  'channels.setup.token.telegram': 'Dán token BotFather gửi',
  'channels.setup.token.zalo': 'Dán token của bot',
  'channels.setup.token.hint': 'Token được mã hoá khi lưu và không hiện lại.',
  'channels.setup.submit': 'Kiểm tra và gắn',
  'channels.setup.submitting': 'Đang kiểm tra…',

  /* remove dialogs */
  'channels.remove.title': 'Gỡ bot {app} của {worker}?',
  'channels.remove.telegram.desc': '@{username} sẽ ngừng nhận tin ngay.',
  'channels.remove.zalo.desc': 'Bot Zalo "{name}" sẽ ngừng nhận tin ngay.',
  'channels.remove.telegram.token': 'Token bị xoá khỏi hệ thống, Telegram không gửi tin tới nữa.',
  'channels.remove.telegram.groups':
    'Bot rời mọi nhóm ({registered} đã đăng ký, {pending} đang chờ). Gắn lại sau thì phải thêm bot vào nhóm và đăng ký lại.',
  'channels.remove.telegram.links':
    'Tài khoản Telegram mọi người đã ghép vẫn giữ (dùng chung cho mọi bot).',
  'channels.remove.zalo.token': 'Token bị xoá khỏi hệ thống, Zalo không gửi tin tới nữa.',
  'channels.remove.zalo.links':
    'Tài khoản Zalo mọi người đã ghép với bot này vẫn giữ. Gắn lại đúng bot này thì dùng tiếp, không phải ghép lại.',
  'channels.remove.zalo.other': 'Gắn một bot Zalo khác thì mọi người phải ghép lại với bot mới.',
  'channels.remove.confirm': 'Gỡ bot',
  'channels.cancel': 'Huỷ',

  /* groups */
  'channels.groups.title': 'Nhóm Telegram',
  'channels.groups.hint':
    'Thêm bot vào nhóm trên Telegram, rồi đăng ký ở đây. Người trong nhóm vẫn phải ghép tài khoản mới giao việc được.',
  'channels.groups.pending': 'Chờ đăng ký · {n}',
  'channels.groups.registered': 'Đã đăng ký · {n}',
  'channels.groups.left': 'Đã rời · {n}',
  'channels.groups.empty': 'Chưa có nhóm nào. Thêm @{username} vào một nhóm Telegram để bắt đầu.',
  'channels.group.addedAt': 'Bot được thêm {when} · tự rời sau 7 ngày nếu chưa đăng ký',
  'channels.group.registeredAt': 'Đăng ký {when}',
  'channels.group.register': 'Đăng ký',
  'channels.group.reject': 'Từ chối',
  'channels.group.unregister': 'Huỷ đăng ký',
  'channels.group.left.rejected':
    'Đã từ chối · bot đã rời nhóm. Thêm lại bot vào nhóm này, bot sẽ rời ngay.',
  'channels.group.left.disconnected': 'Bot đã rời khi bị gỡ.',
  'channels.group.left.kicked': 'Bot bị mời ra khỏi nhóm.',
  'channels.group.left.offboarded': 'Bot đã rời khi worker nghỉ việc.',
  'channels.group.left.pending_expired': 'Bot tự rời vì chờ đăng ký quá 7 ngày.',
  'channels.group.left.pending_limit': 'Bot tự rời vì đã có 10 nhóm chờ.',
  'channels.group.left.other': 'Bot đã rời nhóm.',
  'channels.unregister.title': 'Huỷ đăng ký nhóm "{title}"?',
  'channels.unregister.desc':
    'Bot sẽ rời nhóm ngay. Muốn dùng lại, phải thêm bot vào nhóm trên Telegram rồi đăng ký lại ở đây.',
  'channels.unregister.confirm': 'Huỷ đăng ký',

  /* Tài khoản chat (design D5, D6) */
  'shell.nav.mine': 'Của tôi',
  'shell.nav.chatAccounts': 'Tài khoản chat',
  'links.eyebrow': 'Của tôi',
  'links.title': 'Tài khoản chat',
  'links.lead':
    'Ghép tài khoản Telegram / Zalo của bạn một lần để giao việc cho nhân viên số trên app chat. Worker chỉ làm việc bạn được phép giao.',
  'links.new.title': 'Ghép tài khoản mới',
  'links.step1': 'Trên điện thoại, nhắn riêng một câu bất kỳ cho bot của một nhân viên số.',
  'links.step1.hint':
    'Telegram: ghép một lần dùng cho mọi bot của công ty. Zalo: ghép riêng với từng bot.',
  'links.step2': 'Bot trả lại mã 8 ký tự, dùng được trong 10 phút.',
  'links.code': 'Nhập mã',
  'links.continue': 'Tiếp tục',
  'links.preview.question':
    'Đây có đúng là tài khoản {app} của bạn không? Sau khi ghép, ai dùng tài khoản này giao việc sẽ được tính là {name}.',
  'links.preview.zaloBot': 'bot của {worker}',
  'links.preview.expires': 'Mã hết hạn lúc {time}. Ghép xong, bot sẽ nhắn xác nhận về {app}.',
  'links.notMe': 'Không phải tôi',
  'links.link': 'Ghép tài khoản',
  'links.linked': 'Đã ghép {app} · {name}.',
  'links.list.title': 'Đã ghép',
  'links.list.allBots': 'dùng cho mọi bot',
  'links.list.botOf': 'bot của {worker}',
  'links.list.botGone': 'bot đã gỡ',
  'links.list.linkedAt': 'ghép {date}',
  'links.empty.title': 'Chưa ghép tài khoản nào',
  'links.empty.body': 'Bạn vẫn giao việc được qua web chat.',
  'links.remove': 'Gỡ',
  'links.remove.title': 'Gỡ tài khoản {app} {account}?',
  'links.remove.desc':
    'Tin từ tài khoản này sẽ không còn được tính là của bạn. Nhắn bot lại để lấy mã và ghép lại khi cần.',
  'links.member.action': 'Tài khoản chat',
  'links.member.title': 'Tài khoản chat của {name}',
  'links.member.hint':
    'Gỡ khi người này đổi số điện thoại, mất máy, hoặc nghỉ làm. Họ ghép lại được bằng mã mới.',
  'links.member.empty': '{name} chưa ghép tài khoản chat nào.',
  'links.member.remove.title': 'Gỡ tài khoản {app} {account} của {name}?',
  'links.member.remove.desc':
    'Tin từ tài khoản này sẽ không còn được tính là của {name}. {name} nhắn bot lại để lấy mã và ghép lại khi cần.',
  'links.close': 'Đóng',

  /* errors (design D4) */
  'channels.error.TOKEN_INVALID':
    'Telegram không nhận token này. Sao chép lại nguyên dòng token từ BotFather.',
  'channels.error.TOKEN_INVALID_ZALO':
    'Zalo không nhận token này. Sao chép lại nguyên token từ Zalo Bot Platform.',
  'channels.error.BOT_IN_USE':
    'Bot này đã gắn cho một worker khác. Hãy tạo bot mới cho worker này.',
  'channels.error.CHANNEL_EXISTS':
    'Worker này đã có bot trên kênh này. Gỡ bot cũ trước khi gắn bot khác.',
  'channels.error.WORKER_OFFBOARDED': 'Worker đã nghỉ việc nên không gắn bot mới được.',
  'channels.error.TELEGRAM_UNAVAILABLE': 'Telegram chưa trả lời. Thử lại sau ít phút.',
  'channels.error.ZALO_UNAVAILABLE': 'Zalo chưa trả lời. Thử lại sau ít phút.',
  'channels.error.PUBLIC_URL':
    'Máy chủ chưa sẵn sàng nhận tin từ app chat. Hãy báo quản trị platform.',
  'channels.error.CHANGED': 'Đã có thay đổi ở nơi khác. Trang vừa được nạp lại.',
  'channels.error.CODE_INVALID': 'Mã không đúng hoặc đã hết hạn. Nhắn bot lại để lấy mã mới.',
  'channels.error.ACCOUNT_TAKEN':
    'Tài khoản chat này đã ghép với người khác trong công ty. Nhờ Owner / Admin gỡ ở trang Người dùng nếu đó là tài khoản của bạn.',
  'channels.error.TOO_MANY_ATTEMPTS':
    'Bạn nhập sai quá nhiều lần. Thử lại sau ít phút (tối đa 1 giờ).',
  'channels.error.generic': 'Chưa làm được, hãy thử lại.',
} as const;
