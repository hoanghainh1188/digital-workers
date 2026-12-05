/**
 * Vietnamese strings for the Connector page and the worker's "Quyền dữ liệu" tab
 * (change add-connector-google-sheets D11). Merged into `vi`.
 */
export const connectorsVi = {
  'shell.nav.connectors': 'Connector',

  'connectors.eyebrow': 'Công ty',
  'connectors.title': 'Connector',
  'connectors.lead':
    'Nối nhân viên số với dữ liệu của công ty. Kết nối xong, cấp quyền cho từng nhân viên số trên từng file hoặc bộ lọc thư ở hồ sơ của họ.',
  'connectors.forbidden': 'Chỉ Owner và Admin quản lý được connector.',

  'connectors.sheets.title': 'Google Sheets',
  'connectors.sheets.body': 'Đọc, soạn nháp và ghi vào bảng tính Google Sheets của công ty.',
  'connectors.configured': 'Đã cấu hình',
  'connectors.notConnected': 'Chưa kết nối',
  'connectors.status': 'Trạng thái',
  'connectors.status.active': 'Hoạt động',
  'connectors.status.needs_check': 'Cần kiểm tra lại',
  'connectors.status.needs_check.body':
    'Google không chấp nhận khoá đang lưu. Nhân viên số không dùng được file nào cho tới khi kiểm tra lại thành công hoặc thay khoá.',
  'connectors.checkedAt': 'Kiểm tra lần cuối {time}',
  'connectors.email': 'Email service account',
  'connectors.copy': 'Sao chép',
  'connectors.copied': 'Đã sao chép',
  'connectors.verify': 'Kiểm tra lại',
  'connectors.verified': 'Kết nối hoạt động.',
  'connectors.replace': 'Thay khoá',
  'connectors.remove': 'Gỡ kết nối',

  'connectors.steps.label': 'Ba bước kết nối',
  'connectors.step1.title': 'Tạo service account',
  'connectors.step1.body':
    'Trong Google Cloud Console, bật Google Sheets API rồi tạo một service account riêng cho công ty.',
  'connectors.step2.title': 'Tải khoá JSON',
  'connectors.step2.body':
    'Ở service account đó, chọn Keys → Add key → JSON. Một file .json được tải về.',
  'connectors.step3.title': 'Dán khoá vào đây',
  'connectors.step3.body':
    'Mở file bằng trình soạn thảo, chép toàn bộ nội dung và dán vào ô bên dưới. Khoá được mã hoá và không hiện lại.',
  'connectors.key': 'Khoá JSON của service account',
  'connectors.key.hint': 'Khoá không hiện lại sau khi lưu. Muốn đổi thì dán khoá mới.',
  'connectors.connect': 'Kết nối',

  'connectors.replace.title': 'Thay khoá Google Sheets',
  'connectors.replace.body':
    'File đã thêm và quyền của nhân viên số giữ nguyên. Khoá cũ không dùng nữa sau khi lưu.',
  'connectors.replace.save': 'Lưu khoá mới',
  'connectors.replace.emailChanged':
    'Email service account đã đổi sang {email}. Hãy chia sẻ lại các file cho email này, nếu không nhân viên số sẽ không mở được.',

  'connectors.remove.title': 'Gỡ kết nối Google Sheets?',
  'connectors.remove.body':
    'Khoá, {files} file đã thêm và {grants} quyền của nhân viên số trên các file đó sẽ bị xoá. Không hoàn tác được.',
  'connectors.remove.identity':
    'Service account này vẫn gắn với công ty bạn. Nếu không dùng nữa, hãy gỡ chia sẻ các file và xoá service account trong Google Cloud.',
  'connectors.remove.confirm': 'Gỡ kết nối',
  'connectors.cancel': 'Huỷ',

  'connectors.files.title': 'File được dùng',
  'connectors.files.lead': 'Chỉ những file ở đây mới cấp quyền được cho nhân viên số.',
  'connectors.files.add': 'Thêm file',
  'connectors.files.empty': 'Chưa có file nào.',
  'connectors.files.empty.body':
    'Chia sẻ file cho email service account (quyền Người chỉnh sửa nếu nhân viên số cần ghi), rồi thêm file bằng link.',
  'connectors.files.name': 'File',
  'connectors.files.addedBy': 'Người thêm',
  'connectors.files.workers': 'Nhân viên số có quyền',
  'connectors.files.remove': 'Gỡ',
  'connectors.files.remove.label': 'Gỡ file {title}',
  'connectors.files.remove.title': 'Gỡ file {title}?',
  'connectors.files.remove.body':
    '{count} nhân viên số đang có quyền trên file này sẽ mất quyền. File trên Google Sheets không bị xoá.',
  'connectors.files.link': 'Link Google Sheets',
  'connectors.files.link.hint': 'Dạng https://docs.google.com/spreadsheets/d/…',
  'connectors.files.add.title': 'Thêm file Google Sheets',
  'connectors.files.add.body': 'File phải được chia sẻ cho {email} trước.',
  'connectors.files.add.save': 'Thêm file',

  'connectors.error.notShared': 'Hãy chia sẻ file cho {email} rồi thử lại.',
  'connectors.error.badKey': 'Khoá thiếu hoặc sai các trường: {fields}.',
  'connectors.error.notJson': 'Nội dung dán vào không phải file khoá JSON.',
  'error.NOT_A_LINK': 'Link này không phải link Google Sheets.',
  'error.NOT_CONNECTED': 'Công ty chưa kết nối Google Sheets.',
  'error.CREDENTIALS_REJECTED': 'Google không chấp nhận khoá này.',
  'error.CONNECTOR_UNAVAILABLE': 'Google Sheets đang không phản hồi. Thử lại sau ít phút.',
  'error.CANNOT_OPEN': 'Không mở được file này bằng service account của công ty.',
  'error.IDENTITY_TAKEN':
    'Service account này đã được dùng ở nơi khác — hãy tạo service account riêng cho công ty.',

  // ---- Email (change add-connector-email D11) ----
  'connectors.email.title': 'Email',
  'connectors.email.body':
    'Đọc thư theo bộ lọc, soạn thư nháp và gửi thư (luôn cần người duyệt) từ hộp thư của công ty.',
  'connectors.email.preset': 'Nhà cung cấp',
  'connectors.email.preset.gmail': 'Gmail / Google Workspace',
  'connectors.email.preset.zoho': 'Zoho Mail',
  'connectors.email.preset.other': 'Khác (IMAP / SMTP)',
  'connectors.email.microsoft': 'Chưa hỗ trợ hộp thư Microsoft (Outlook.com, Microsoft 365).',
  'connectors.email.address': 'Địa chỉ hộp thư',
  'connectors.email.username': 'Tên đăng nhập',
  'connectors.email.username.hint': 'Để trống nếu giống địa chỉ hộp thư.',
  'connectors.email.password': 'Mật khẩu ứng dụng',
  'connectors.email.password.hint': 'Mật khẩu được mã hoá và không hiện lại sau khi lưu.',
  'connectors.email.imapHost': 'Máy chủ IMAP (cổng 993)',
  'connectors.email.smtpHost': 'Máy chủ SMTP',
  'connectors.email.smtpPort': 'Cổng SMTP',
  'connectors.email.smtpPort.465': '465 (SSL)',
  'connectors.email.smtpPort.587': '587 (STARTTLS)',
  'connectors.email.servers': 'Máy chủ',
  'connectors.email.guide.title': 'Dùng mật khẩu ứng dụng, không dùng mật khẩu đăng nhập',
  'connectors.email.guide.gmail':
    'Gmail: bật Xác minh 2 bước trong tài khoản Google, rồi vào Bảo mật → Mật khẩu ứng dụng để tạo một mật khẩu 16 ký tự.',
  'connectors.email.guide.zoho':
    'Zoho: vào Tài khoản → Bảo mật → Mật khẩu dành riêng cho ứng dụng để tạo mật khẩu mới.',
  'connectors.email.guide.other':
    'Hỏi nhà cung cấp hộp thư cách tạo mật khẩu ứng dụng và địa chỉ máy chủ IMAP / SMTP.',
  'connectors.email.guide.mailbox':
    'Nên dùng một hộp thư riêng cho nhân viên số: mật khẩu ứng dụng mở được toàn bộ hộp thư, bộ lọc chỉ giới hạn phần nhân viên số thấy.',
  'connectors.email.connect': 'Kết nối',
  'connectors.email.changePassword': 'Đổi mật khẩu',
  'connectors.email.changePassword.title': 'Đổi mật khẩu hộp thư',
  'connectors.email.changePassword.body':
    'Bộ lọc và quyền của nhân viên số giữ nguyên. Nhập mật khẩu ứng dụng mới.',
  'connectors.email.changePassword.save': 'Lưu mật khẩu mới',
  'connectors.email.status.needs_check.body':
    'Máy chủ thư không chấp nhận mật khẩu đang lưu. Nhân viên số không dùng được hộp thư cho tới khi kiểm tra lại thành công hoặc đổi mật khẩu.',
  'connectors.email.remove.title': 'Gỡ kết nối email?',
  'connectors.email.remove.body':
    'Mật khẩu, {files} bộ lọc và {grants} quyền của nhân viên số trên các bộ lọc đó sẽ bị xoá. Không hoàn tác được.',
  'connectors.email.remove.identity':
    'Hộp thư này vẫn gắn với công ty bạn. Nếu không dùng nữa, hãy xoá mật khẩu ứng dụng ở nhà cung cấp hộp thư.',
  'connectors.email.badFields': 'Kiểm tra lại: {fields}.',
  'connectors.email.field.address': 'địa chỉ hộp thư',
  'connectors.email.field.username': 'tên đăng nhập',
  'connectors.email.field.password': 'mật khẩu',
  'connectors.email.field.imap': 'máy chủ IMAP',
  'connectors.email.field.smtp': 'máy chủ SMTP',
  'connectors.email.error.CREDENTIALS_REJECTED':
    'Máy chủ thư không chấp nhận email hoặc mật khẩu này.',
  'connectors.email.error.IDENTITY_TAKEN': 'Hộp thư này đã được dùng ở nơi khác.',
  'connectors.email.error.NOT_CONNECTED': 'Công ty chưa kết nối email.',
  'connectors.email.error.CONNECTOR_UNAVAILABLE': 'Máy chủ thư không trả lời, thử lại sau.',
  'connectors.email.error.HOST_BLOCKED': 'Máy chủ thư không hợp lệ.',
  'connectors.email.error.TLS_FAILED': 'Máy chủ thư không có chứng chỉ bảo mật hợp lệ.',
  'connectors.email.error.CANNOT_OPEN': 'Không tìm thấy thư mục này trong hộp thư.',
  'connectors.email.error.WRONG_RESOURCE': 'Email dùng bộ lọc thư, không dùng link.',

  'connectors.filters.title': 'Hộp thư được dùng',
  'connectors.filters.lead':
    'Nhân viên số chỉ thấy thư khớp một bộ lọc được cấp: một thư mục, và nếu có, chỉ thư từ những người gửi đã nêu.',
  'connectors.filters.add': 'Thêm bộ lọc',
  'connectors.filters.empty': 'Chưa có bộ lọc nào.',
  'connectors.filters.empty.body': 'Thêm bộ lọc để cấp quyền đọc thư cho nhân viên số.',
  'connectors.filters.name': 'Bộ lọc',
  'connectors.filters.folder': 'Thư mục',
  'connectors.filters.senders': 'Người gửi',
  'connectors.filters.senders.all': 'Mọi người gửi',
  'connectors.filters.senders.count': '{count} người gửi',
  'connectors.filters.workers': 'Nhân viên số có quyền',
  'connectors.filters.remove.label': 'Gỡ bộ lọc {title}',
  'connectors.filters.remove.title': 'Gỡ bộ lọc {title}?',
  'connectors.filters.remove.body':
    '{count} nhân viên số đang có quyền trên bộ lọc này sẽ mất quyền. Thư trong hộp thư không bị xoá.',
  'connectors.filters.add.title': 'Thêm bộ lọc thư',
  'connectors.filters.add.name': 'Tên bộ lọc',
  'connectors.filters.add.name.hint': 'Ví dụ: Thư khách Minh Phát.',
  'connectors.filters.add.folder': 'Thư mục',
  'connectors.filters.add.senders': 'Chỉ thư từ',
  'connectors.filters.add.senders.hint':
    'Mỗi dòng một địa chỉ (an@minhphat.vn) hoặc một tên miền (@minhphat.vn). Để trống = mọi người gửi.',
  'connectors.filters.add.spoof':
    'Người gửi giả mạo được; bộ lọc chỉ giới hạn phạm vi nhân viên số đọc, không thay cho quyền và duyệt.',
  'connectors.filters.add.invalid': 'Không phải địa chỉ hay tên miền email: {entries}.',
  'connectors.filters.add.whole': 'Bộ lọc này cho nhân viên số thấy mọi thư trong hộp thư.',
  'connectors.filters.add.whole.confirm': 'Tôi hiểu và vẫn muốn cho xem mọi thư',
  'connectors.filters.add.loadingFolders': 'Đang đọc danh sách thư mục…',
  'connectors.filters.add.save': 'Thêm bộ lọc',

  'grants.group.google_sheets': 'Google Sheets',
  'grants.group.email': 'Email',
  'grants.resource.google_sheets': 'File',
  'grants.resource.email': 'Bộ lọc thư',
  'grants.level.email.read': 'Đọc',
  'grants.level.email.draft': 'Soạn nháp',
  'grants.level.email.write': 'Gửi thư',
  'grants.note.email.read': 'Chỉ đọc thư trong bộ lọc; thư vẫn chưa đọc trong hộp thư.',
  'grants.note.email.draft': 'Chỉ tạo thư nháp trong hộp thư, không gửi.',
  'grants.note.email.write': 'Rủi ro cao — mỗi thư gửi đi luôn cần người duyệt.',
  'grants.dialog.resource': 'Dữ liệu',

  'grants.title': 'Quyền dữ liệu',
  'grants.lead':
    'Nhân viên số chỉ dùng được file được cấp ở đây, đúng mức được cấp. Vượt quyền thì việc dừng và người quản lý được báo.',
  'grants.add': 'Thêm quyền',
  'grants.readOnly': 'Chỉ Owner và Admin đổi được quyền',
  'grants.empty': 'Chưa có quyền nào.',
  'grants.empty.body': '{worker} chưa dùng được dữ liệu nào của công ty.',
  'grants.file': 'File',
  'grants.level': 'Mức',
  'grants.grantedBy': 'Người cấp',
  'grants.updatedAt': 'Ngày',
  'grants.level.label': 'Mức quyền trên {title}',
  'grants.level.read': 'Đọc',
  'grants.level.draft': 'Soạn nháp',
  'grants.level.write': 'Ghi',
  'grants.note.read': 'Chỉ đọc, không thay đổi gì trong file.',
  'grants.note.draft': 'Chỉ ghi vào trang "{sheet}" trong file.',
  'grants.note.write': 'Rủi ro cao — mỗi lần ghi luôn cần người duyệt.',
  'grants.revoke': 'Thu hồi',
  'grants.revoke.label': 'Thu hồi quyền trên {title}',
  'grants.offboarded':
    '{worker} đã nghỉ việc: mọi quyền dữ liệu đã được thu hồi và không cấp lại được.',
  'grants.dialog.title': 'Thêm quyền dữ liệu',
  'grants.dialog.file': 'File',
  'grants.dialog.level': 'Mức quyền',
  'grants.dialog.save': 'Cấp quyền',
  'grants.dialog.none': 'Mọi file đã thêm đều đã được cấp cho {worker}.',
  'grants.noFiles': 'Công ty chưa thêm file nào.',
  'grants.noFiles.link': 'Thêm file ở trang Connector',
} as const;
