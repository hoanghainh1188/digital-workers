# audit-log Specification

## Purpose
Ghi lại ai đã làm gì, khi nào, với hành động quản trị và truy cập bị từ chối, để chủ doanh nghiệp và platform truy vết được mà không lưu nội dung nhạy cảm.

## Requirements

### Requirement: Ghi nhật ký hành động
Hệ thống SHALL ghi một `AuditEvent` cho mỗi: tạo công ty, đổi thông tin công ty, đăng nhập thành công, truy cập bị từ chối (403), truy cập id không tìm thấy (404), tạo / sửa / lưu trữ phòng ban, tạo / gửi lại / huỷ / nhận lời mời, đổi vai trò, chuyển phòng ban, khoá / mở khoá tài khoản và đặt lại mật khẩu. Mỗi sự kiện MUST có công ty, người thực hiện, loại hành động, đối tượng và thời điểm.

#### Scenario: Ghi khi đổi tên công ty
- **WHEN** Admin đổi tên công ty
- **THEN** có một `AuditEvent` với công ty, người thực hiện là Admin đó, loại đổi thông tin công ty, và thời điểm

#### Scenario: Nhật ký thuộc công ty
- **WHEN** người dùng công ty A làm một hành động được ghi nhật ký
- **THEN** sự kiện thuộc công ty A và người công ty B không đọc được sự kiện đó

#### Scenario: Ghi khi khoá tài khoản
- **WHEN** Owner khoá một thành viên
- **THEN** có một `AuditEvent` với công ty, người thực hiện là Owner đó, loại khoá tài khoản, đối tượng là thành viên bị khoá, và thời điểm

#### Scenario: Lời mời không ghi email
- **WHEN** Admin gửi một lời mời
- **THEN** `AuditEvent` tạo lời mời có id lời mời nhưng không chứa địa chỉ email hay token của lời mời

### Requirement: Nhật ký chỉ thêm
`AuditEvent` SHALL chỉ được thêm mới. Kết nối của ứng dụng MUST NOT sửa hoặc xoá được sự kiện đã ghi. Chỉ việc dọn hạn lưu, qua một hàm của cơ sở dữ liệu, xoá được sự kiện quá 1 năm (#046).

#### Scenario: Ứng dụng cố sửa nhật ký
- **WHEN** ứng dụng chạy lệnh `UPDATE` hoặc `DELETE` trên bảng nhật ký
- **THEN** cơ sở dữ liệu từ chối lệnh

#### Scenario: Dọn theo hạn lưu
- **WHEN** việc dọn hằng đêm chạy khi có sự kiện 366 ngày trước và 10 ngày trước
- **THEN** chỉ sự kiện 366 ngày bị xoá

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
