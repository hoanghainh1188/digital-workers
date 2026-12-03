## MODIFIED Requirements

### Requirement: Thời hạn thử việc
Thử việc SHALL kéo dài 14 ngày kể từ ngày bắt đầu. Người đổi được trạng thái worker gia hạn được thêm 7 hoặc 14 ngày, mỗi lần có `AuditEvent`. Hết hạn mà chưa ai quyết, worker MUST vẫn ở Thử việc và hồ sơ, sơ đồ báo "đã hết hạn thử việc" kèm việc cần làm. Lúc 08:00 giờ Việt Nam ngày sau ngày hết hạn, người quản lý worker MUST nhận một email nhắc (worker, ngày hết hạn, link hồ sơ) — một lần cho mỗi ngày hết hạn (#114).

#### Scenario: Hết hạn thử việc
- **WHEN** worker đã thử việc quá 14 ngày và chưa được duyệt
- **THEN** worker vẫn ở Thử việc, hồ sơ và thẻ trên sơ đồ hiện "Hết hạn thử việc" với nút đề nghị chính thức hoặc gia hạn cho người có quyền

#### Scenario: Gia hạn
- **WHEN** Trưởng phòng gia hạn thêm 7 ngày cho worker Thử việc phòng mình
- **THEN** ngày hết hạn lùi 7 ngày và có `AuditEvent` gia hạn thử việc

#### Scenario: Gia hạn số ngày khác
- **WHEN** Admin gọi API gia hạn 10 ngày
- **THEN** API trả 400 và ngày hết hạn giữ nguyên

#### Scenario: Email nhắc hết hạn
- **WHEN** đồng hồ tới 08:00 ngày sau ngày hết hạn thử việc và việc nhắc chạy hai lần
- **THEN** người quản lý worker nhận đúng một email nhắc, không có nội dung hội thoại

#### Scenario: Gia hạn rồi hết hạn lại
- **WHEN** worker đã được nhắc, được gia hạn 7 ngày rồi lại hết hạn
- **THEN** người quản lý nhận thêm một email cho ngày hết hạn mới

#### Scenario: Nhắc của công ty khác
- **WHEN** worker công ty A hết hạn thử việc
- **THEN** chỉ người quản lý của worker đó ở công ty A nhận email, không ai ở công ty B nhận
