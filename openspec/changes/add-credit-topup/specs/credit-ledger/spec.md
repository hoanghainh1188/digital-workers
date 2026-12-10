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

### Requirement: Thứ tự dòng trong sao kê
Các dòng của sao kê SHALL xếp theo thời điểm. Dòng trừ gộp xếp theo lần trừ cuối của nhóm. Trong một ngày, nhóm trừ của một worker MUST tách ra ở mỗi dòng cộng, để không dòng cộng nào nằm giữa các lần trừ của một nhóm. Cột "Số dư sau" của dòng trừ gộp MUST là số dư sau lần trừ cuối của nhóm, đúng như trong sổ.

#### Scenario: Nạp giữa ngày có trừ
- **WHEN** worker A bị trừ lúc 9:00 và 11:00 ngày 3/12, và lần nạp được cộng lúc 10:00 cùng ngày
- **THEN** sao kê có một dòng trừ của worker A trước dòng nạp (chỉ lần 9:00), dòng nạp, rồi một dòng trừ của worker A sau dòng nạp (chỉ lần 11:00); "Số dư sau" của mỗi dòng bằng số dư trong sổ ngay sau dòng đó

### Requirement: Giữ sổ credit
Giao dịch credit, chi phí từng lần gọi (`CostEntry`) và lần nạp SHALL NOT bị xoá bởi việc dọn dữ liệu hằng đêm, để sao kê của mọi tháng cũ dựng lại được. Xoá nội dung tin nhắn theo hạn lưu MUST NOT làm đổi số tiền hay số dư trong sao kê.

#### Scenario: Sao kê tháng cũ sau khi dọn tin nhắn
- **WHEN** nội dung tin nhắn của tháng 8/2026 đã bị xoá theo hạn lưu 90 ngày và Owner tải sao kê tháng 8/2026
- **THEN** sao kê có đủ các dòng và số dư như trước khi xoá tin nhắn

## MODIFIED Requirements

### Requirement: Lịch sử credit
Owner và Admin SHALL xem lịch sử credit theo tháng, lọc được cộng / trừ. Các lần trừ theo việc MUST gộp mỗi worker mỗi ngày thành một dòng, mở ra thấy từng lần (giờ, số token, số tiền). Dòng cộng tay MUST hiện lý do và ghi chú. Dòng cộng của một lần nạp MUST hiện thêm mã chuyển khoản và số hoá đơn.

#### Scenario: Gộp theo ngày
- **WHEN** một worker có 14 lần gọi trong ngày 28/11
- **THEN** lịch sử tháng 11 có một dòng của worker đó ngày 28/11 với tổng 14 lần, và xem chi tiết thì có 14 dòng

#### Scenario: Dòng điều chỉnh tay
- **WHEN** platform admin cộng 1.000.000đ với lý do "Bù lỗi hệ thống" và ghi chú
- **THEN** lịch sử của công ty có dòng cộng 1.000.000đ kèm lý do, ghi chú và số dư sau

#### Scenario: Dòng điều chỉnh "Đã nhận chuyển khoản" cũ
- **WHEN** công ty có dòng cộng tay lý do "Đã nhận chuyển khoản" ghi trước change 16
- **THEN** lịch sử vẫn hiện dòng đó kèm lý do, ghi chú và số dư sau, không có mã chuyển khoản

#### Scenario: Dòng nạp tiền
- **WHEN** một lần nạp mã `DW7KQ4M2XP` có số hoá đơn `00001234` được xác nhận
- **THEN** lịch sử có dòng cộng kèm mã `DW7KQ4M2XP` và số hoá đơn `00001234`

#### Scenario: Lịch sử công ty khác
- **WHEN** Owner công ty A xem chi tiết một nhóm bằng id worker của công ty B
- **THEN** API trả danh sách rỗng hoặc 404, không có dòng nào của công ty B

