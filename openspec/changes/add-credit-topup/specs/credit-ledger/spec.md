## ADDED Requirements

### Requirement: Sao kê tháng
Owner và Admin SHALL tải được sao kê credit của một tháng đã bắt đầu (theo giờ Việt Nam) dạng CSV mở được bằng Excel. Tháng chưa tới MUST bị từ chối. Trưởng phòng và Nhân viên MUST nhận 403.

#### Scenario: Tháng chưa tới
- **WHEN** Owner tải sao kê tháng sau tháng hiện tại
- **THEN** API trả 400

#### Scenario: Trưởng phòng tải sao kê
- **WHEN** Trưởng phòng tải sao kê
- **THEN** API trả 403 và có `AuditEvent` truy cập bị từ chối

#### Scenario: Sao kê theo công ty
- **WHEN** Owner công ty A tải sao kê tháng 11/2026
- **THEN** file chỉ có giao dịch và lần nạp của công ty A

### Requirement: Nội dung sao kê
Sao kê SHALL có tên công ty, tháng, số dư đầu kỳ, từng dòng cộng (nạp tiền kèm mã chuyển khoản và số hoá đơn, credit dùng thử, điều chỉnh kèm lý do), các dòng trừ theo việc gộp mỗi worker mỗi ngày, tổng cộng, tổng trừ và số dư cuối kỳ. Số dư đầu kỳ cộng tổng các dòng MUST bằng số dư cuối kỳ. Số tiền MUST là số đã nhân hệ số (0.2 #074).

#### Scenario: Tải sao kê tháng 11
- **WHEN** Owner tải sao kê tháng 11/2026 của công ty có một lần nạp, một điều chỉnh tay và các lần trừ trong tháng
- **THEN** file CSV có số dư đầu kỳ, dòng nạp tiền kèm mã và số hoá đơn, dòng điều chỉnh kèm lý do, mỗi worker mỗi ngày một dòng trừ, và số dư cuối kỳ khớp với "số dư sau" của giao dịch cuối tháng

#### Scenario: Tháng không có giao dịch
- **WHEN** Owner tải sao kê một tháng đã qua không có giao dịch nào
- **THEN** file chỉ có số dư đầu kỳ bằng số dư cuối kỳ và tổng bằng 0

### Requirement: Giữ sổ credit
Giao dịch credit, chi phí từng lần gọi (`CostEntry`) và lần nạp SHALL NOT bị xoá bởi việc dọn dữ liệu hằng đêm, để sao kê của mọi tháng cũ dựng lại được. Xoá nội dung tin nhắn theo hạn lưu MUST NOT làm đổi số tiền hay số dư trong sao kê.

#### Scenario: Sao kê tháng cũ sau khi dọn tin nhắn
- **WHEN** nội dung tin nhắn của tháng 8/2026 đã bị xoá theo hạn lưu 90 ngày và Owner tải sao kê tháng 8/2026
- **THEN** sao kê có đủ các dòng và số dư như trước khi xoá tin nhắn
