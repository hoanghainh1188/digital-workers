/**
 * Vietnamese strings for the Connector page and the worker's "Quyền dữ liệu" tab
 * (change add-connector-google-sheets D11). Merged into `vi`.
 */
export const connectorsVi = {
  'shell.nav.connectors': 'Connector',

  'connectors.eyebrow': 'Công ty',
  'connectors.title': 'Connector',
  'connectors.lead':
    'Nối nhân viên số với dữ liệu của công ty. Kết nối xong, cấp quyền cho từng nhân viên số trên từng file ở hồ sơ của họ.',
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
