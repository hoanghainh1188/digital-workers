# Spec Delta

## ADDED Requirements

### Requirement: Thẻ duyệt trong web chat
Khi việc giao qua web chat cần duyệt và người giao việc thuộc nhóm người duyệt, cuộc trò chuyện đó SHALL có thêm một tin loại **thẻ duyệt** (mã việc, tóm tắt hành động, nút Từ chối, Sửa, Đồng ý). Nút MUST chỉ hiện khi người xem có quyền duyệt và `Approval` còn chờ; Sửa mở hộp duyệt web. Người giao việc không có quyền duyệt chỉ nhận câu báo "Việc này cần … duyệt", không có thẻ. Người khác công ty MUST NOT đọc được thẻ.

#### Scenario: Người duyệt chính là người giao việc
- **WHEN** người quản lý giao việc cho worker Thử việc qua web chat và việc cần duyệt
- **THEN** cuộc trò chuyện có thẻ duyệt với nút Đồng ý; bấm Đồng ý cho kết quả như trên hộp duyệt web

#### Scenario: Người giao việc không có quyền duyệt
- **WHEN** Nhân viên được giao thử giao việc cần người quản lý duyệt
- **THEN** cuộc trò chuyện chỉ có câu báo chờ duyệt, không có thẻ duyệt

#### Scenario: Đã quyết ở nơi khác
- **WHEN** thẻ duyệt đang hiện thì việc được duyệt trên hộp duyệt web
- **THEN** thẻ bỏ nút và ghi kết quả qua WebSocket, không cần tải lại trang
