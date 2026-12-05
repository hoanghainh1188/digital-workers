## MODIFIED Requirements

### Requirement: Nghỉ việc không quay lại
Worker ở Nháp, Thử việc, Chính thức hoặc Tạm nghỉ SHALL chuyển được sang Nghỉ việc với lý do bắt buộc và gõ lại đúng tên worker để xác nhận. Nghỉ việc là trạng thái cuối: mọi chuyển trạng thái, sửa hồ sơ và đổi phòng sau đó MUST bị từ chối. Hồ sơ và lịch sử giữ để tra cứu. Chuyển sang Nghỉ việc MUST thu hồi mọi `WorkerGrant` của worker trong cùng lần chuyển (FR-02-06).

#### Scenario: Cho nghỉ việc
- **WHEN** Owner cho worker Tạm nghỉ nghỉ việc với lý do "Đổi sang dùng Zalo OA" và gõ đúng tên
- **THEN** worker sang Nghỉ việc, lịch sử ghi Owner, thời điểm, lý do, và có `AuditEvent` chuyển trạng thái

#### Scenario: Thiếu lý do hoặc sai tên
- **WHEN** Trưởng phòng cho nghỉ việc mà để trống lý do hoặc gõ sai tên worker
- **THEN** API trả 400 và trạng thái giữ nguyên

#### Scenario: Quay lại từ Nghỉ việc
- **WHEN** Owner gọi API chuyển worker Nghỉ việc sang Chính thức, Tạm nghỉ, Thử việc hay Nháp
- **THEN** API trả 409 với lỗi worker đã nghỉ việc và worker vẫn Nghỉ việc

#### Scenario: Bỏ bản nháp
- **WHEN** Trưởng phòng cho worker Nháp nghỉ việc với lý do "Tạo nhầm"
- **THEN** worker sang Nghỉ việc, tên được giải phóng và worker hiện trong nhóm "Đã nghỉ việc" của sơ đồ

#### Scenario: Nghỉ việc thu hồi quyền connector
- **WHEN** worker có `write` trên "Đơn hàng 2026" và `read` trên "Bảng giá" được cho nghỉ việc
- **THEN** worker không còn `WorkerGrant` nào, có `AuditEvent` thu hồi quyền, và tab Quyền dữ liệu của worker trống
