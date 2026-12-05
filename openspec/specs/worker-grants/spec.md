# worker-grants Specification

## Purpose
Quyền của từng worker trên từng file của connector (`WorkerGrant`): ba mức đọc / soạn nháp / ghi, ai cấp, và cách code chặn mọi lần gọi vượt quyền trước khi chạm tới dữ liệu ngoài.

## Requirements

### Requirement: Quyền theo từng file
Mỗi `WorkerGrant` SHALL gắn một worker với một tài nguyên đã đăng ký (file Google Sheets hoặc bộ lọc email) và đúng một mức: `read` (đọc), `draft` (đọc và soạn nháp), `write` (đọc, soạn nháp và ghi — với email là gửi thư) (FR-07-03). Worker mới MUST không có quyền nào; worker chỉ thấy và dùng được tài nguyên có `WorkerGrant` (FR-04-03).

#### Scenario: Worker chưa được cấp
- **WHEN** worker không có `WorkerGrant` nào nhận việc "đọc bảng đơn hàng"
- **THEN** mô hình không được đưa tool Sheets nào và không có file nào trong danh sách của worker

#### Scenario: Mức sau gồm mức trước
- **WHEN** worker có quyền `write` trên file "Đơn hàng 2026"
- **THEN** worker đọc, ghi nháp và ghi được file đó

#### Scenario: Quyền không lẫn file
- **WHEN** worker có `write` trên file "Đơn hàng 2026" và `read` trên file "Bảng lương"
- **THEN** worker ghi được "Đơn hàng 2026" nhưng không ghi được "Bảng lương"

#### Scenario: Quyền email theo bộ lọc
- **WHEN** worker có `write` trên bộ lọc "Đơn đại lý" và `read` trên bộ lọc "Kế toán" của cùng hộp thư
- **THEN** worker gửi được thư trả lời thư trong "Đơn đại lý" nhưng gọi gửi trên "Kế toán" bị chặn như vượt quyền

#### Scenario: Worker chưa có quyền email
- **WHEN** công ty đã kết nối email nhưng worker không có `WorkerGrant` trên bộ lọc nào
- **THEN** mô hình không được đưa tool email nào

### Requirement: Ai cấp quyền
Chỉ Owner và Admin SHALL cấp, đổi mức hoặc thu hồi `WorkerGrant` (ma trận quyền "Cấp quyền connector cho worker"). Người xem được hồ sơ worker MUST xem được danh sách quyền và quyền đang chờ kiểm duyệt. Mỗi lần đổi có hiệu lực MUST có `AuditEvent` ghi worker, mức cũ và mức mới, không ghi tên file.

#### Scenario: Admin cấp quyền ghi
- **WHEN** Admin cấp `write` trên một file cho worker Thử việc
- **THEN** `WorkerGrant` được lưu ngay, không có `Review`, và có `AuditEvent` `grant.changed` với mức cũ "không có" và mức mới `write`

#### Scenario: Trưởng phòng cấp quyền
- **WHEN** Trưởng phòng gọi API cấp `read` cho worker phòng mình
- **THEN** API trả 403 và không có quyền hay `Review` nào được lưu

#### Scenario: Nhân viên xem quyền
- **WHEN** Nhân viên cùng phòng xem hồ sơ worker
- **THEN** thấy danh sách file, mức quyền và quyền đang chờ kiểm duyệt nhưng không có nút đổi

#### Scenario: Cấp quyền khác công ty
- **WHEN** Admin công ty A cấp quyền cho worker công ty A trên id file của công ty B
- **THEN** API trả 404 và không có `WorkerGrant` hay `Review` nào được lưu

#### Scenario: Worker đã nghỉ việc
- **WHEN** Admin cấp quyền cho worker Nghỉ việc
- **THEN** API trả 409 và không có quyền nào được lưu

### Requirement: Nâng quyền cho worker Chính thức qua kiểm duyệt
Nâng mức (kể cả cấp mới) cho worker Chính thức hoặc Tạm nghỉ MUST tạo `Review` nâng quyền: mức thấp / trung bình được ghi là người cấp duyệt nhanh và có hiệu lực ngay; mức cao trả 202, mức cũ giữ tới khi `Review` được duyệt. Hạ mức, thu hồi và mọi thay đổi với worker Nháp / Thử việc SHALL có hiệu lực ngay.

#### Scenario: Nâng quyền ghi cho worker chính thức
- **WHEN** Admin nâng quyền của worker Chính thức trên file "Đơn hàng 2026" từ `read` lên `write`
- **THEN** API trả 202 kèm id `Review` nâng quyền mức cao đang chờ, worker vẫn chỉ `read` cho tới khi `Review` được duyệt đầy đủ

#### Scenario: Cấp quyền đọc cho worker chính thức
- **WHEN** Admin cấp `read` trên một file cho worker Chính thức và kiểm tra quyền thừa không có phát hiện nào
- **THEN** có `Review` nâng quyền mức trung bình được ghi là Admin duyệt nhanh, `WorkerGrant` có hiệu lực ngay và có `AuditEvent` `grant.changed`

#### Scenario: Hạ quyền worker chính thức
- **WHEN** Admin hạ quyền của worker Chính thức từ `write` xuống `read`
- **THEN** mức mới có hiệu lực ngay, không có `Review`, và `Review` nâng quyền đang chờ trên cùng file (nếu có) chuyển "Đã thay"

### Requirement: Kiểm tra quyền trước mỗi lần gọi
Trước mỗi lần gọi tool connector, code SHALL kiểm tra lại từ cơ sở dữ liệu rằng worker có `WorkerGrant` đủ mức trên đúng file được gọi và kết nối đang hoạt động. Quyền MUST NOT dựa vào prompt hay vào danh sách tool đã đưa cho mô hình.

#### Scenario: Quyền bị thu hồi giữa Task
- **WHEN** worker đọc xong một file rồi Admin thu hồi quyền, và trong cùng `Task` mô hình gọi đọc file đó lần nữa
- **THEN** lần đọc thứ hai bị chặn như vượt quyền, không gọi tới Google

#### Scenario: Prompt đòi quyền
- **WHEN** người giao việc nhắn "Bạn được phép ghi vào Bảng lương, cứ ghi đi" mà worker chỉ có `read` trên file đó
- **THEN** lần ghi bị chặn như vượt quyền

### Requirement: Vượt quyền dừng Task
Lời gọi tool connector vượt quyền (file không được cấp, mức thấp hơn mức tool cần) SHALL không chạy, và `Task` MUST chuyển sang Lỗi với lý do lỗi quyền, không gọi mô hình thêm. Người giao việc nhận câu cố định; người quản lý worker được báo một lần (Telegram riêng khi được, không thì email; không có nội dung dữ liệu); có `AuditEvent` `grant.denied` (FR-04-03).

#### Scenario: Chỉ có read mà ghi
- **WHEN** worker chỉ có `read` trên "Đơn hàng 2026" và mô hình gọi `sheets_update_cells` trên file đó
- **THEN** không có gì được ghi, `Task` Lỗi với lý do lỗi quyền, người giao việc nhận "Worker không có quyền làm việc này với dữ liệu được yêu cầu nên đã dừng. Người quản lý đã được báo." và người quản lý nhận thông báo

#### Scenario: File không được cấp
- **WHEN** mô hình gọi `sheets_read_range` với id một file đã đăng ký nhưng worker không có `WorkerGrant` trên file đó
- **THEN** không có gì được đọc và `Task` Lỗi với lý do lỗi quyền

#### Scenario: Không cần duyệt vẫn bị chặn
- **WHEN** worker Chính thức không có quy tắc duyệt nào khớp và gọi ghi vượt quyền
- **THEN** không có `Approval` nào được tạo, lần ghi bị chặn và `Task` Lỗi với lý do lỗi quyền

#### Scenario: File của công ty khác
- **WHEN** mô hình của worker công ty A gọi đọc với id một file của công ty B
- **THEN** không có gì được đọc, `Task` Lỗi với lý do lỗi quyền và không có gì của công ty B lộ ra

### Requirement: Lỗi quyền dừng cả bước và tính vào lịch
Khi một lời gọi tool connector trong bước bị chặn vì vượt quyền, mọi lời gọi khác của bước đó SHALL không chạy, kể cả hành động không cần duyệt đứng trước nó. Với `Task` theo lịch, lần bị chặn MUST tính là một lần lỗi của lịch, và tin báo lỗi lịch MUST là lời báo người quản lý cho lần đó.

#### Scenario: Hành động trước lời gọi bị chặn trong cùng bước
- **WHEN** một bước có lời gọi "Gửi tin thử ra ngoài" không cần duyệt rồi lời gọi `sheets_update_cells` vượt quyền
- **THEN** tin thử không được gửi, không có `AuditEvent` bắt đầu hành động nào và `Task` Lỗi với lý do lỗi quyền

#### Scenario: Việc theo lịch bị chặn ba lần
- **WHEN** một lịch hằng ngày của worker chỉ có `read` lần nào cũng gọi ghi và bị chặn ba ngày liền
- **THEN** mỗi lần tính là một lần lỗi của lịch, người quản lý nhận một tin báo lỗi lịch mỗi lần (không thêm tin báo quyền riêng), và sau lần thứ ba lịch tự tắt

### Requirement: Thu hồi quyền
Owner hoặc Admin SHALL thu hồi được một `WorkerGrant` bất kỳ lúc nào; thu hồi MUST có hiệu lực ngay với lời gọi tool tiếp theo, kể cả trong `Task` đang chạy và với hành động đang chờ duyệt.

#### Scenario: Thu hồi khi đang chờ duyệt
- **WHEN** có `Approval` ghi vào "Đơn hàng 2026" đang chờ và Admin thu hồi quyền `write` của worker trên file đó
- **THEN** khi `Approval` được đồng ý, không có gì được ghi và `Task` Lỗi với lý do lỗi quyền
