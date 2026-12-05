## MODIFIED Requirements

### Requirement: Hành động của connector trong danh mục
Tool mức `draft` và `write` của connector SHALL vào danh mục hành động. Ghi vào file thật và gửi email MUST có mức rủi ro cao (#010); ghi vào trang nháp riêng của worker và tạo thư nháp email MUST có mức rủi ro thường (#210, #220). Tool mức `read` MUST NOT là hành động.

#### Scenario: Ghi Google Sheets
- **WHEN** hệ thống đọc danh mục cho hành động "Ghi vào Google Sheets" (sửa ô hoặc thêm dòng)
- **THEN** hành động có mức rủi ro cao và chỉ có điều kiện "luôn luôn"

#### Scenario: Ghi nháp Google Sheets
- **WHEN** hệ thống đọc danh mục cho hành động "Ghi nháp vào Google Sheets"
- **THEN** hành động có mức rủi ro thường, không có quy tắc Bắt buộc và có điều kiện "luôn luôn"

#### Scenario: Đọc Google Sheets
- **WHEN** worker gọi `sheets_read_range`
- **THEN** đó không phải hành động, không bị đánh giá quy tắc duyệt

#### Scenario: Quy tắc cho hành động worker không có quyền
- **WHEN** Trưởng phòng thêm quy tắc cho "Ghi vào Google Sheets" ở worker chưa có quyền `write` trên file nào
- **THEN** quy tắc được lưu nhưng worker vẫn không có tool ghi cho tới khi được cấp quyền

#### Scenario: Gửi email
- **WHEN** hệ thống đọc danh mục cho hành động "Gửi email"
- **THEN** hành động có mức rủi ro cao và chỉ có điều kiện "luôn luôn"

#### Scenario: Soạn nháp email
- **WHEN** hệ thống đọc danh mục cho hành động "Soạn nháp email"
- **THEN** hành động có mức rủi ro thường, không có quy tắc Bắt buộc và có điều kiện "luôn luôn"

#### Scenario: Đọc email
- **WHEN** worker gọi `email_search` hoặc `email_read`
- **THEN** đó không phải hành động, không bị đánh giá quy tắc duyệt

### Requirement: Quy tắc bắt buộc cho hành động rủi ro cao
Mỗi hành động rủi ro cao mà worker có SHALL luôn có đúng một quy tắc **Bắt buộc**, mặc định "luôn luôn → người quản lý". Quy tắc Bắt buộc MUST NOT xoá được; đổi được người duyệt; điều kiện chỉ đổi được sang các điều kiện mà danh mục cho phép thu hẹp (gửi tin thử ra ngoài: "người nhận ngoài công ty"; ghi dữ liệu và gửi email: chỉ "luôn luôn" — #221).

#### Scenario: Xoá quy tắc bắt buộc
- **WHEN** Owner xoá quy tắc Bắt buộc của hành động gửi ra ngoài
- **THEN** API trả 409 và quy tắc vẫn còn

#### Scenario: Thu hẹp quy tắc bắt buộc
- **WHEN** Trưởng phòng đổi điều kiện quy tắc Bắt buộc của hành động gửi ra ngoài sang "người nhận ngoài công ty"
- **THEN** quy tắc được lưu với điều kiện mới, vẫn là Bắt buộc

#### Scenario: Chưa ai sửa quy tắc
- **WHEN** worker Chính thức có hành động rủi ro cao mà chưa ai thêm hay sửa quy tắc nào
- **THEN** hành động đó vẫn cần người quản lý duyệt theo quy tắc Bắt buộc mặc định

#### Scenario: Thu hẹp quy tắc bắt buộc của gửi email
- **WHEN** Owner đổi điều kiện quy tắc Bắt buộc của "Gửi email" sang "người nhận ngoài công ty"
- **THEN** API trả 400, quy tắc giữ điều kiện "luôn luôn" và mọi lần gửi email vẫn cần duyệt

#### Scenario: Đổi người duyệt gửi email
- **WHEN** Owner đổi người duyệt quy tắc Bắt buộc của "Gửi email" sang "Owner hoặc Admin"
- **THEN** quy tắc được lưu, vẫn là Bắt buộc "luôn luôn", và có `AuditEvent` sửa quy tắc
