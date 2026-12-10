## ADDED Requirements

### Requirement: Xem gọn kênh chat của worker
Người có quyền xem worker (Owner, Admin, Trưởng phòng và Nhân viên của phòng có worker) SHALL đọc được bản gọn kênh chat của worker qua một route chung cho Telegram và Zalo: mỗi kênh chỉ có trạng thái, tên bot và username bot, hoặc không có gì khi chưa gắn hay đã gỡ. Bản gọn MUST NOT chứa token, thời điểm gắn, nhóm, số đếm hay mã lỗi. Worker ngoài phạm vi xem hoặc của công ty khác MUST trả 404 (0.2 #324).

#### Scenario: Nhân viên xem bot của worker phòng mình
- **WHEN** Nhân viên phòng Kinh doanh gọi route xem gọn của worker phòng Kinh doanh đang có bot Telegram chạy và chưa gắn Zalo
- **THEN** nhận trạng thái đang chạy, tên bot và username bot Telegram, còn Zalo trống

#### Scenario: Không lộ bí mật
- **WHEN** Owner gọi route xem gọn của worker có cả bot Telegram và bot Zalo
- **THEN** JSON chỉ có các khoá trạng thái, tên bot, username bot cho mỗi kênh; không có token, thời điểm gắn, nhóm hay mã lỗi

#### Scenario: Bot đã gỡ
- **WHEN** Trưởng phòng gọi route xem gọn của worker có bot Telegram đã gỡ
- **THEN** Telegram trống

#### Scenario: Worker phòng khác
- **WHEN** Nhân viên phòng Kinh doanh gọi route xem gọn của worker phòng Kế toán
- **THEN** API trả 404 và không có dữ liệu bot

#### Scenario: Worker công ty khác
- **WHEN** Owner công ty A gọi route xem gọn với id worker công ty B
- **THEN** API trả 404 và không có dữ liệu nào của công ty B
