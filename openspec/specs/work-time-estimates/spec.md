# work-time-estimates Specification

## Purpose
Định mức số phút một người thật cần cho một việc của worker, theo từng kỹ năng và một mức mặc định, để tính "giờ công tiết kiệm" (ước tính) trên bảng lương và báo cáo sáng.

## Requirements

### Requirement: Định mức theo kỹ năng và mặc định
Mỗi worker SHALL có tối đa một định mức cho mỗi kỹ năng đang giao cho nó và một định mức mặc định "việc khác". Định mức là số nguyên phút từ 1 đến 480; giá trị khác MUST trả 400. Xoá định mức (gửi rỗng) MUST được phép. Định mức của kỹ năng đã gỡ khỏi worker được giữ nhưng không hiện trong danh sách sửa.

#### Scenario: Lưu định mức
- **WHEN** Trưởng phòng đặt "Lập báo giá cho đại lý" 15 phút và mặc định 10 phút cho worker phòng mình
- **THEN** worker có hai định mức đó và có `AuditEvent` ghi worker, kỹ năng, giá trị cũ và mới

#### Scenario: Giá trị sai
- **WHEN** API nhận định mức 0 phút hoặc 481 phút hoặc 12,5 phút
- **THEN** API trả 400 và không định mức nào đổi

#### Scenario: Kỹ năng không giao cho worker
- **WHEN** API nhận định mức cho một kỹ năng không giao cho worker đó
- **THEN** API trả 400

### Requirement: Ai sửa định mức
Owner và Admin SHALL sửa định mức của mọi worker trong công ty. Trưởng phòng SHALL chỉ sửa worker phòng mình. Nhân viên và Trưởng phòng với worker phòng khác MUST nhận 403. Worker công ty khác MUST trả 404. Người xem được bảng lương SHALL đọc được định mức của worker trong phạm vi của mình.

#### Scenario: Trưởng phòng sửa worker phòng khác
- **WHEN** Trưởng phòng Kinh doanh sửa định mức worker phòng Kế toán
- **THEN** API trả 403 và định mức không đổi

#### Scenario: Nhân viên sửa định mức
- **WHEN** Nhân viên sửa định mức worker phòng mình
- **THEN** API trả 403

#### Scenario: Worker công ty khác
- **WHEN** Admin công ty A sửa định mức worker của công ty B
- **THEN** API trả 404 và định mức của công ty B không đổi

### Requirement: Tính giờ công tiết kiệm
Giờ công tiết kiệm của một worker trong một kỳ SHALL là tổng, trên mọi `Task` Xong trong kỳ, của định mức theo kỹ năng của `Task`; `Task` không có kỹ năng hoặc kỹ năng chưa có định mức dùng định mức mặc định; không có cả hai thì `Task` đó tính 0 phút. Kết quả MUST luôn gắn nhãn ước tính và đổi định mức áp dụng lại ngay cho mọi tháng; chi phí và `CostEntry` MUST NOT đổi.

#### Scenario: Theo kỹ năng và mặc định
- **WHEN** worker có 62 việc Xong dùng "Lập báo giá" (15 phút), 24 việc dùng "Tra cứu tồn kho" chưa có định mức và 10 việc không có kỹ năng, mặc định 10 phút
- **THEN** giờ tiết kiệm là 62 × 15 + 34 × 10 = 1.270 phút, gắn nhãn ước tính

#### Scenario: Chưa nhập định mức
- **WHEN** worker không có định mức nào
- **THEN** giờ tiết kiệm của worker là 0 và bảng lương báo "chưa nhập định mức" cho worker đó

#### Scenario: Đổi định mức
- **WHEN** Owner đổi mặc định của worker từ 10 lên 12 phút
- **THEN** giờ tiết kiệm mọi tháng của worker tính lại theo 12 phút, chi phí không đổi
