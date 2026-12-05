## ADDED Requirements

### Requirement: Cảnh báo trên hồ sơ worker
Hồ sơ worker SHALL có tab **Kiểm duyệt & cảnh báo** cho người xem được hồ sơ, gồm cảnh báo của worker (tiêu đề, câu con số, ngày; với cảnh báo đã xử lý thêm người xử lý, thời điểm và ghi chú) và danh sách `Review` của worker. Tab MUST có chấm đếm số cảnh báo chưa xử lý khi lớn hơn 0. Thẻ cảnh báo MUST NOT có nút cho worker tạm nghỉ.

#### Scenario: Trưởng phòng mở tab
- **WHEN** Trưởng phòng mở hồ sơ worker phòng mình có 2 cảnh báo chưa xử lý và 1 đã xử lý
- **THEN** tab có chấm số 2, cảnh báo đã xử lý có tên người xử lý và ghi chú

#### Scenario: Công ty khác
- **WHEN** Admin công ty A mở hồ sơ worker của công ty mình
- **THEN** tab không có cảnh báo hay `Review` nào của công ty B

### Requirement: Đánh dấu đã xử lý trên web
Owner / Admin và Trưởng phòng của phòng worker SHALL có nút **Đánh dấu đã xử lý** trên cảnh báo chưa xử lý, mở hộp thoại có ghi chú tuỳ chọn tối đa 500 ký tự. Nhân viên MUST chỉ xem, không có nút. Cảnh báo đã được người khác xử lý (409) MUST hiện trạng thái đã xử lý thay vì lỗi chung.

#### Scenario: Trưởng phòng đánh dấu
- **WHEN** Trưởng phòng đánh dấu cảnh báo chi phí đã xử lý với ghi chú
- **THEN** thẻ chuyển sang đã xử lý với tên Trưởng phòng và ghi chú, chấm đếm giảm 1

#### Scenario: Nhân viên xem
- **WHEN** Nhân viên cùng phòng mở tab
- **THEN** thấy cảnh báo nhưng không có nút Đánh dấu đã xử lý

#### Scenario: Người khác xử lý trước
- **WHEN** Trưởng phòng bấm xác nhận sau khi Admin vừa đánh dấu cùng cảnh báo
- **THEN** thẻ hiện đã xử lý bởi Admin, không có thông báo lỗi chung

### Requirement: Người xử lý trong dữ liệu cảnh báo
Danh sách cảnh báo và phản hồi đánh dấu đã xử lý SHALL có tên người xử lý, chỉ lấy từ thành viên của công ty người gọi.

#### Scenario: Tên người xử lý
- **WHEN** Admin "Trần Minh Đức" đánh dấu cảnh báo đã xử lý
- **THEN** phản hồi và danh sách cảnh báo có tên người xử lý "Trần Minh Đức"

#### Scenario: Cảnh báo công ty khác
- **WHEN** Admin công ty A gọi danh sách cảnh báo của worker công ty B
- **THEN** API trả 404
