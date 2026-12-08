# payroll Specification

## Purpose
Bảng lương tháng của nhân viên số: chi phí, ngân sách, số việc, tỉ lệ phải duyệt và giờ công tiết kiệm (ước tính) theo worker và phòng ban, tính từ `CostEntry`, `Task`, `Approval`, trong phạm vi vai trò của người xem.

## Requirements

### Requirement: Ai xem bảng lương
Owner và Admin SHALL xem bảng lương cả công ty. Trưởng phòng SHALL chỉ xem worker thuộc phòng mình. Nhân viên MUST nhận 403. Dữ liệu công ty khác MUST NOT xuất hiện; id worker hay phòng ban của công ty khác được xử lý như không tồn tại.

#### Scenario: Owner xem cả công ty
- **WHEN** Owner mở bảng lương tháng 12/2026 của công ty có worker ở phòng Kinh doanh và phòng Kế toán
- **THEN** API trả worker của cả hai phòng và dòng tổng cả công ty

#### Scenario: Trưởng phòng chỉ thấy phòng mình
- **WHEN** Trưởng phòng Kinh doanh mở bảng lương, hoặc gửi bộ lọc phòng Kế toán
- **THEN** API chỉ trả worker phòng Kinh doanh và dòng tổng của phòng Kinh doanh, không có số liệu phòng Kế toán

#### Scenario: Nhân viên
- **WHEN** Nhân viên gọi API bảng lương
- **THEN** API trả 403 và có `AuditEvent` từ chối truy cập

#### Scenario: Công ty khác
- **WHEN** Owner công ty A mở bảng lương có bộ lọc phòng ban của công ty B
- **THEN** API trả 404 và không có số liệu nào của công ty B

### Requirement: Tháng của bảng lương
Bảng lương SHALL tính theo tháng dương lịch giờ Việt Nam (UTC+7), dạng `YYYY-MM`, từ tháng hiện tại về trước tối đa 11 tháng (log việc chỉ giữ 1 năm, #019). Tháng tương lai hoặc quá 11 tháng MUST trả 400. Tháng không có số liệu trả danh sách rỗng với tổng bằng 0.

#### Scenario: Ranh giới tháng
- **WHEN** một `CostEntry` tạo lúc 23:30 ngày 30/11 giờ Việt Nam và một `Task` Xong lúc 00:10 ngày 01/12 giờ Việt Nam
- **THEN** chi phí tính vào tháng 11, việc tính vào tháng 12

#### Scenario: Tháng tương lai
- **WHEN** ngày 07/12/2026 API nhận tháng `2027-01`
- **THEN** API trả 400

#### Scenario: Quá 11 tháng
- **WHEN** ngày 07/12/2026 API nhận tháng `2025-12`
- **THEN** API trả 400, còn tháng `2026-01` thì được

#### Scenario: Tháng trống
- **WHEN** Owner mở tháng chưa có `CostEntry` hay `Task` nào
- **THEN** API trả danh sách rỗng, tổng chi phí 0đ, số việc 0

### Requirement: Chi phí khớp CostEntry
Chi phí của một worker trong tháng SHALL là tổng tiền bán (đã nhân hệ số giá) của các `CostEntry` gắn worker đó trong tháng, làm tròn xuống tới đồng, như ngân sách tháng. Tổng chi phí của phạm vi MUST là tổng tiền bán của mọi `CostEntry` trong phạm vi, làm tròn xuống một lần. Bảng lương MUST nêu các hệ số giá đã áp dụng trong tháng (#025).

#### Scenario: Tổng khớp sổ
- **WHEN** công ty có 1.000 `CostEntry` trong tháng rải trên 5 worker
- **THEN** tổng chi phí bảng lương bằng đúng tổng `charge` của 1.000 `CostEntry` đó làm tròn xuống tới đồng

#### Scenario: Chi phí từng worker khớp ngân sách
- **WHEN** worker có chi phí tháng 268.900đ theo kiểm tra ngân sách
- **THEN** dòng của worker trong bảng lương cũng là 268.900đ

#### Scenario: Hệ số đổi giữa tháng
- **WHEN** hệ số giá đổi từ 1,3 sang 1,4 ngày 15 của tháng
- **THEN** bảng lương nêu cả hai hệ số 1,3 và 1,4, chi phí mỗi `CostEntry` vẫn theo hệ số ghi trên nó

### Requirement: Chi phí chung
`CostEntry` không gắn worker SHALL gom thành một dòng "Chi phí chung", chỉ hiện cho Owner và Admin và được cộng vào tổng cả công ty. Trưởng phòng MUST NOT thấy dòng này và tổng của Trưởng phòng MUST NOT gồm nó.

#### Scenario: Owner thấy chi phí chung
- **WHEN** tháng có 12.000đ `CostEntry` không gắn worker và 1.000.000đ của worker
- **THEN** Owner thấy dòng "Chi phí chung" 12.000đ và tổng 1.012.000đ

#### Scenario: Trưởng phòng không thấy
- **WHEN** Trưởng phòng mở cùng tháng đó
- **THEN** không có dòng "Chi phí chung" và tổng chỉ gồm worker phòng mình

### Requirement: Số liệu việc của worker
Mỗi dòng worker SHALL có: số `Task` Xong trong tháng (theo thời điểm kết thúc), số `Task` Lỗi hoặc Đã dừng trong tháng, số `Task` Xong có `Approval` và tỉ lệ phải duyệt = số đó / số `Task` Xong (không có việc Xong thì không có tỉ lệ). `Task` Đã huỷ MUST NOT tính vào ba con số này.

#### Scenario: Tỉ lệ phải duyệt
- **WHEN** worker có 164 `Task` Xong trong tháng, 25 trong số đó có `Approval`, và 5 `Task` Lỗi / Đã dừng
- **THEN** dòng worker có 164 việc, 5 lỗi / dừng, tỉ lệ phải duyệt 25 / 164

#### Scenario: Việc bị từ chối
- **WHEN** một `Task` có `Approval` bị từ chối và sang Đã huỷ
- **THEN** việc đó không tính vào số việc Xong, lỗi / dừng hay tỉ lệ phải duyệt

#### Scenario: Không có việc Xong
- **WHEN** worker chỉ có chi phí nhưng không có `Task` Xong trong tháng
- **THEN** dòng worker có 0 việc và không có tỉ lệ phải duyệt

### Requirement: Worker có trong bảng lương
Bảng lương tháng SHALL có mọi worker của phạm vi có `CostEntry` hoặc `Task` kết thúc trong tháng, cộng mọi worker đang Thử việc, Chính thức hoặc Tạm nghỉ (dù 0đ). Worker Nháp không phát sinh gì MUST NOT có dòng. Phòng ban của worker là **phòng hiện tại**; worker đổi phòng giữa tháng đưa cả tháng sang phòng mới.

#### Scenario: Worker nghỉ việc còn chi phí
- **WHEN** worker nghỉ việc ngày 02/12 sau khi có 40.000đ chi phí trong tháng 12
- **THEN** bảng lương tháng 12 có dòng worker đó với 40.000đ và trạng thái Nghỉ việc

#### Scenario: Worker nghỉ việc không phát sinh
- **WHEN** worker nghỉ việc từ tháng 11 và không có `CostEntry` hay `Task` kết thúc trong tháng 12
- **THEN** bảng lương tháng 12 không có dòng của worker đó

#### Scenario: Worker đổi phòng
- **WHEN** worker chuyển từ phòng Kinh doanh sang phòng Kế toán ngày 20/12
- **THEN** bảng lương tháng 12 đưa toàn bộ số liệu tháng 12 của worker vào phòng Kế toán, Trưởng phòng Kinh doanh không còn thấy worker

### Requirement: Ngân sách trên bảng lương
Mỗi dòng worker SHALL có ngân sách tháng hiện tại, phần trăm đã dùng và mức: bình thường, cảnh báo (≥ 80%) hoặc hết ngân sách (≥ 100%). Bảng lương SHALL có tổng ngân sách của phạm vi và số worker ở mức cảnh báo, hết ngân sách. Tháng đã qua dùng ngân sách hiện tại của worker.

#### Scenario: Mức cảnh báo
- **WHEN** worker có ngân sách 300.000đ và chi phí tháng 268.900đ
- **THEN** dòng worker ở mức cảnh báo, đã dùng 89%, còn 31.100đ

#### Scenario: Hết ngân sách
- **WHEN** worker có ngân sách 800.000đ và chi phí tháng 800.000đ
- **THEN** dòng worker ở mức hết ngân sách

### Requirement: Gom theo phòng ban
Owner và Admin SHALL xem bảng lương gom theo phòng ban: mỗi phòng có chi phí, tỉ trọng trong tổng, tổng ngân sách worker của phòng, số việc, lỗi / dừng, tỉ lệ phải duyệt, giờ tiết kiệm (ước tính), số worker cảnh báo / hết ngân sách. Trưởng phòng gọi chế độ này MUST nhận 403.

#### Scenario: Owner gom theo phòng
- **WHEN** Owner xem tháng 12 gom theo phòng ban
- **THEN** mỗi phòng có một dòng, tổng các dòng phòng cộng "Chi phí chung" bằng tổng cả công ty

#### Scenario: Trưởng phòng gom theo phòng
- **WHEN** Trưởng phòng gọi API gom theo phòng ban
- **THEN** API trả 403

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
