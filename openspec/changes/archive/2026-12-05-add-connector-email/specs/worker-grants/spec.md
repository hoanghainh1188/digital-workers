## MODIFIED Requirements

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
