## MODIFIED Requirements

### Requirement: Ai cấp quyền
Chỉ Owner và Admin SHALL cấp, đổi mức hoặc thu hồi `WorkerGrant` (ma trận quyền "Cấp quyền connector cho worker"). Nâng mức (kể cả cấp mới) cho worker Chính thức hoặc Tạm nghỉ MUST tạo `Review` nâng quyền: mức thấp / trung bình được ghi là người cấp duyệt nhanh và có hiệu lực ngay; mức cao trả 202, mức cũ giữ tới khi `Review` được duyệt. Hạ mức, thu hồi và mọi thay đổi với worker Nháp / Thử việc có hiệu lực ngay. Người xem được hồ sơ worker MUST xem được danh sách quyền và quyền đang chờ kiểm duyệt. Mỗi lần đổi có hiệu lực MUST có `AuditEvent` ghi worker, mức cũ và mức mới, không ghi tên file.

#### Scenario: Admin cấp quyền ghi
- **WHEN** Admin cấp `write` trên một file cho worker Thử việc
- **THEN** `WorkerGrant` được lưu ngay, không có `Review`, và có `AuditEvent` `grant.changed` với mức cũ "không có" và mức mới `write`

#### Scenario: Nâng quyền ghi cho worker chính thức
- **WHEN** Admin nâng quyền của worker Chính thức trên file "Đơn hàng 2026" từ `read` lên `write`
- **THEN** API trả 202 kèm id `Review` nâng quyền mức cao đang chờ, worker vẫn chỉ `read` cho tới khi `Review` được duyệt đầy đủ

#### Scenario: Cấp quyền đọc cho worker chính thức
- **WHEN** Admin cấp `read` trên một file cho worker Chính thức và kiểm tra quyền thừa không có phát hiện nào
- **THEN** có `Review` nâng quyền mức trung bình được ghi là Admin duyệt nhanh, `WorkerGrant` có hiệu lực ngay và có `AuditEvent` `grant.changed`

#### Scenario: Hạ quyền worker chính thức
- **WHEN** Admin hạ quyền của worker Chính thức từ `write` xuống `read`
- **THEN** mức mới có hiệu lực ngay, không có `Review`, và `Review` nâng quyền đang chờ trên cùng file (nếu có) chuyển "Đã thay"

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
