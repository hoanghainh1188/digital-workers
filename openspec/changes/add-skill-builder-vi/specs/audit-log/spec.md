## MODIFIED Requirements

### Requirement: Không ghi nội dung nhạy cảm
`AuditEvent` MUST NOT chứa mật khẩu, token, cookie, nội dung tin nhắn hay giá trị bí mật. Chỉ ghi định danh và tên trường đã đổi; ngoài ra một sự kiện MAY kèm `details` chỉ gồm con số và mã cố định (ví dụ số tiền, số lần chạy thử, lý do kết thúc), không bao giờ có chữ người dùng gõ.

#### Scenario: Đổi thông tin công ty
- **WHEN** Owner đổi số điện thoại liên hệ của công ty
- **THEN** sự kiện ghi tên trường đã đổi, không ghi số điện thoại cũ hay mới

#### Scenario: Đăng nhập
- **WHEN** người dùng đăng nhập thành công
- **THEN** sự kiện không chứa mật khẩu, token phiên hay cookie

#### Scenario: Sự kiện có số liệu
- **WHEN** người dùng bỏ một phiên trình tạo kỹ năng đã tốn 4.100đ và chạy thử 2 lần
- **THEN** `details` của sự kiện chỉ có `reason`, `spentVnd`, `trials`, `mode`, không có đoạn kể, câu trả lời hay bản nháp
