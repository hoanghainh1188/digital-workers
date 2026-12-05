## MODIFIED Requirements

### Requirement: Ai được chuyển trạng thái
Owner / Admin SHALL chuyển được mọi đường hợp lệ với mọi worker; đường Thử việc → Chính thức đi qua `Review` (xem "Duyệt hoặc trả lại đề nghị"). Trưởng phòng chuyển được với worker phòng mình mọi đường trừ Thử việc → Chính thức (chỉ đề nghị). Nhân viên, kể cả khi là người quản lý worker, MUST NOT chuyển trạng thái.

#### Scenario: Trưởng phòng tự cho chính thức
- **WHEN** Trưởng phòng gọi API chuyển worker Thử việc phòng mình sang Chính thức
- **THEN** API trả 403 và worker vẫn ở Thử việc

#### Scenario: Trưởng phòng thao tác worker phòng khác
- **WHEN** Trưởng phòng Kinh doanh gọi API cho tạm nghỉ, cho nghỉ việc hoặc cho thử việc một worker phòng Kế toán
- **THEN** API trả 403, trạng thái giữ nguyên và có `AuditEvent` truy cập bị từ chối

#### Scenario: Nhân viên là người quản lý
- **WHEN** Nhân viên đang là người quản lý của worker Chính thức gọi API cho worker tạm nghỉ
- **THEN** API trả 403 và worker vẫn Chính thức

#### Scenario: Owner cho chính thức không cần đề nghị
- **WHEN** Owner bấm "Duyệt chính thức" với worker Thử việc chưa có đề nghị nào và `Review` tạo ra có mức rủi ro thấp hoặc trung bình
- **THEN** worker sang Chính thức, `Review` được ghi là Owner duyệt nhanh và lịch sử ghi Owner là người duyệt

#### Scenario: Owner cho chính thức worker rủi ro cao
- **WHEN** Owner bấm "Duyệt chính thức" với worker Thử việc có quyền `write` trên một file
- **THEN** API trả 409 `review_required` kèm id `Review` đang chờ, worker vẫn ở Thử việc

#### Scenario: Worker công ty khác
- **WHEN** Admin công ty A gọi API chuyển trạng thái worker công ty B
- **THEN** API trả 404 và worker công ty B giữ nguyên

### Requirement: Đề nghị chính thức
Trưởng phòng SHALL đề nghị được cho worker Thử việc phòng mình lên Chính thức, kèm ghi chú tuỳ chọn tối đa 500 ký tự. Đề nghị MUST tạo một `Review` lên chính thức đang chờ (FR-02-04); mỗi worker có tối đa một `Review` lên chính thức đang chờ. Worker vẫn ở Thử việc cho tới khi Owner / Admin duyệt `Review`.

#### Scenario: Trưởng phòng đề nghị
- **WHEN** Trưởng phòng bấm "Đề nghị chính thức" cho worker Thử việc phòng mình
- **THEN** có một `Review` lên chính thức đang chờ kèm kết quả quét, worker vẫn ở Thử việc, Owner / Admin thấy `Review` trên hồ sơ và trong danh sách kiểm duyệt, và có `AuditEvent` đề nghị chính thức

#### Scenario: Đề nghị lần hai khi đang chờ
- **WHEN** Trưởng phòng gửi đề nghị chính thức cho worker đã có `Review` lên chính thức đang chờ
- **THEN** API trả 409 và vẫn chỉ có một `Review` đang chờ

#### Scenario: Nhân viên đề nghị
- **WHEN** Nhân viên gọi API đề nghị chính thức
- **THEN** API trả 403 và không có `Review` nào được tạo

### Requirement: Duyệt hoặc trả lại đề nghị
Owner / Admin SHALL duyệt `Review` lên chính thức (worker sang Chính thức) theo luật duyệt nhanh / duyệt đầy đủ của `Review`, hoặc trả lại bằng cách từ chối `Review` kèm lý do bắt buộc (worker ở lại Thử việc). Lịch sử MUST ghi người đề nghị, người quyết, ghi chú và lý do trả lại. Worker rời Thử việc bằng đường khác thì `Review` đang chờ chuyển "Đã thay".

#### Scenario: Duyệt đề nghị
- **WHEN** Owner duyệt `Review` lên chính thức mức trung bình do Nguyễn Thị Lan đề nghị
- **THEN** worker sang Chính thức, `Review` được duyệt và lịch sử ghi "Owner duyệt đề nghị của Nguyễn Thị Lan"

#### Scenario: Duyệt đề nghị rủi ro cao không đủ xác nhận
- **WHEN** Admin bấm "Duyệt chính thức" cho worker có `Review` mức cao mà không gửi xác nhận các phát hiện
- **THEN** API trả 400 (gọi duyệt `Review`) hoặc 409 `review_required` (gọi chuyển trạng thái) và worker vẫn ở Thử việc

#### Scenario: Trả lại không có lý do
- **WHEN** Admin bấm "Trả lại" một đề nghị mà để trống lý do
- **THEN** API trả 400 và `Review` vẫn đang chờ

#### Scenario: Trả lại có lý do
- **WHEN** Admin trả lại đề nghị với lý do "Còn sai giá ở 2 báo giá"
- **THEN** worker vẫn ở Thử việc, `Review` bị từ chối, người đề nghị thấy lý do trên hồ sơ và Trưởng phòng đề nghị lại được

#### Scenario: Trưởng phòng duyệt
- **WHEN** Trưởng phòng gọi API duyệt hoặc trả lại một đề nghị
- **THEN** API trả 403 và `Review` vẫn đang chờ

#### Scenario: Worker nghỉ việc khi đang chờ
- **WHEN** worker có `Review` lên chính thức đang chờ bị cho nghỉ việc
- **THEN** `Review` chuyển "Đã thay" và không duyệt được nữa
