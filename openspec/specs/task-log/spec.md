# task-log Specification

## Purpose
Tab "Việc đã làm" trong hồ sơ worker: ai được xem log việc, mỗi việc trả những trường nào (không có nội dung tin nhắn, file hay log), các lần chạy script và file vào / ra của mỗi việc, phân trang và cách màn hình hiển thị.

## Requirements

### Requirement: Ai xem log việc của worker
Hồ sơ worker SHALL có tab **Việc đã làm** cho Owner, Admin và Trưởng phòng của phòng có worker. Nhân viên MUST NOT thấy tab này; API log việc trả 403 kèm `AuditEvent` truy cập bị từ chối cho Nhân viên và cho Trưởng phòng phòng khác. Id worker của công ty khác MUST trả 404.

#### Scenario: Trưởng phòng xem worker phòng mình
- **WHEN** Trưởng phòng Kinh doanh mở tab Việc đã làm của worker phòng Kinh doanh
- **THEN** thấy danh sách việc của worker đó

#### Scenario: Nhân viên không có tab
- **WHEN** Nhân viên phòng Kinh doanh mở hồ sơ worker phòng Kinh doanh
- **THEN** hồ sơ không có tab Việc đã làm, và gọi thẳng API log việc nhận 403 kèm `AuditEvent` truy cập bị từ chối

#### Scenario: Trưởng phòng phòng khác
- **WHEN** Trưởng phòng Kinh doanh gọi API log việc của worker phòng Kế toán
- **THEN** API trả 403 và có `AuditEvent` truy cập bị từ chối

#### Scenario: Worker công ty khác
- **WHEN** Owner công ty A gọi API log việc với id worker công ty B
- **THEN** API trả 404 và không có dữ liệu nào của công ty B

### Requirement: Dữ liệu mỗi việc không có nội dung
Mỗi dòng của log việc SHALL có: lúc tạo, lúc bắt đầu, lúc kết thúc, nguồn (Web, Telegram, Zalo, Lịch), tên người giao (việc theo lịch thì ghi "Theo lịch"), trạng thái và lý do dừng / lỗi, số bước, tiền đã dùng (đồng) và tên kỹ năng chính. Dòng MUST NOT có nội dung tin nhắn, yêu cầu gửi vào script hay nội dung file. Danh sách sắp việc mới nhất trước, mỗi trang 20 việc, có trang sau.

#### Scenario: Việc xong từ Telegram
- **WHEN** Admin mở tab Việc đã làm của worker vừa trả lời xong một việc Telegram của chị Lan, tốn 1.850đ
- **THEN** dòng đầu có nguồn Telegram, người giao "Lan", trạng thái Xong, thời gian chạy và 1.850đ, không có chữ nào của tin nhắn

#### Scenario: Việc bị dừng
- **WHEN** một việc bị dừng vì chạm trần tiền của `Task`
- **THEN** dòng của việc có trạng thái Đã dừng và lý do bằng tiếng Việt

#### Scenario: Trang sau
- **WHEN** worker có 45 việc và Admin bấm Xem thêm hai lần
- **THEN** tab hiện đủ 45 việc theo thứ tự mới nhất trước, không trùng việc nào

### Requirement: Lần chạy script trong việc
Mở một việc trong log SHALL hiện các `SkillRun` của việc đó theo thứ tự chạy: script, kỹ năng, trạng thái (cùng cách gọi với kết quả chạy thử trên màn kiểm duyệt: Xong, Xong · script báo lỗi, Quá thời gian, Quá dung lượng ra, Đã dừng, Bị gián đoạn, Lỗi), thời gian chạy, tiền, file vào và file ra (tên, cỡ). File ra còn hạn MUST có link tải tới trang `/files/<run>/<file>`; file đã dọn sau 90 ngày ghi "Đã xoá sau 90 ngày", không có link. Việc không chạy script MUST NOT có phần này.

#### Scenario: Việc có chạy script
- **WHEN** Admin mở một việc trong đó worker chạy `scripts/tao_phieu.py` xong trong 18 giây, tốn 1.260đ và tạo `phieu-DH-1042.pdf`
- **THEN** phần lần chạy có `scripts/tao_phieu.py`, Xong, 18 giây, 1.260đ và link tải `phieu-DH-1042.pdf`

#### Scenario: Lần chạy quá thời gian
- **WHEN** Admin mở một việc có lần chạy script quá 120 giây
- **THEN** lần chạy ghi Quá thời gian, không có file ra, và tiền chỉ là phần đã dùng

#### Scenario: Script báo lỗi
- **WHEN** Admin mở một việc có lần chạy script xong nhưng script báo lỗi trong sandbox
- **THEN** lần chạy ghi "Xong · script báo lỗi"

#### Scenario: Việc bị dừng giữa lần chạy script
- **WHEN** Admin mở một việc bị dừng trong lúc script đang chạy
- **THEN** lần chạy ghi Đã dừng, không có file ra

#### Scenario: File đã dọn
- **WHEN** Trưởng phòng mở một việc 100 ngày trước có file ra
- **THEN** tên file vẫn hiện kèm "Đã xoá sau 90 ngày" và không có link tải

#### Scenario: Lần chạy của công ty khác
- **WHEN** công ty B có `SkillRun` và Admin công ty A mở tab Việc đã làm của worker công ty mình
- **THEN** không có lần chạy hay file nào của công ty B

### Requirement: Màn log việc
Tab Việc đã làm SHALL dùng được bằng bàn phím (mở / đóng một việc bằng Enter hoặc Space, có `aria-expanded`), không cuộn ngang ở bề rộng 320 px, và mọi chuỗi lấy từ file i18n. Worker chưa có việc MUST hiện "Chưa có việc nào". Tên file hiện nguyên văn dạng chữ.

#### Scenario: Chưa có việc
- **WHEN** Admin mở tab Việc đã làm của worker mới tuyển
- **THEN** tab hiện "Chưa có việc nào"

#### Scenario: Bàn phím
- **WHEN** Admin dùng Tab tới một việc rồi bấm Enter
- **THEN** việc mở ra, hiện các lần chạy script, và nút có `aria-expanded="true"`
