## ADDED Requirements

### Requirement: Dữ liệu hiển thị của bảng lương
Dữ liệu bảng lương theo nhân viên số SHALL có màu ảnh đại diện của từng worker. Dữ liệu bảng lương theo phòng ban SHALL có trưởng phòng hiện tại của từng phòng (id và tên, hoặc không có) và số worker của phòng có dòng trong bảng lương tháng đó. Các trường này chỉ lấy từ công ty của người xem và không đổi ai được xem gì.

#### Scenario: Trưởng phòng và số worker của phòng
- **WHEN** Owner lấy bảng lương theo phòng ban của tháng mà Phòng Kinh doanh do Lan làm trưởng phòng và có 3 worker có dòng
- **THEN** dòng Phòng Kinh doanh có trưởng phòng Lan và số worker 3

#### Scenario: Phòng chưa có trưởng phòng
- **WHEN** Phòng Nhân sự chưa có trưởng phòng
- **THEN** dòng Phòng Nhân sự có trưởng phòng là không có

#### Scenario: Công ty khác
- **WHEN** công ty B có trưởng phòng tên Lan và Owner công ty A lấy bảng lương theo phòng ban
- **THEN** không có dòng nào mang tên hay trưởng phòng của công ty B
