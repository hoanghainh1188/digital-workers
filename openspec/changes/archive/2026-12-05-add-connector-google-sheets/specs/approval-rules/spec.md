## MODIFIED Requirements

### Requirement: Danh mục hành động do code định nghĩa
Hệ thống SHALL có một danh mục hành động trong code. Mỗi hành động là một tool có ảnh hưởng (ghi dữ liệu hoặc gửi ra ngoài), có tên tiếng Việt, mức rủi ro và danh sách điều kiện khai báo được. Tool chỉ đọc (đọc kỹ năng, đọc dữ liệu) MUST NOT là hành động. Chạy script của kỹ năng MUST NOT là hành động cần duyệt từng lần: script được duyệt một lần khi giao kỹ năng (#015, #191). Ghi dữ liệu và gửi ra ngoài MUST có mức rủi ro cao (#010); ghi vào trang nháp riêng của worker là rủi ro thường (#210). Tool mức `draft` và `write` của connector MUST vào danh mục.

#### Scenario: Tool đọc kỹ năng
- **WHEN** worker gọi `load_skill`
- **THEN** đó không phải hành động, không bị đánh giá quy tắc duyệt

#### Scenario: Hành động gửi ra ngoài
- **WHEN** hệ thống đọc danh mục cho hành động "Gửi tin thử ra ngoài"
- **THEN** hành động có mức rủi ro cao và các điều kiện: luôn luôn, người nhận ngoài công ty, số tiền lớn hơn một ngưỡng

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
