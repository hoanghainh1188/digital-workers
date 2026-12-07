## ADDED Requirements

### Requirement: Xem trước báo cáo sáng
Người được nhận báo cáo sáng SHALL lấy được bản xem trước của chính mình cho kỳ hiện tại: chữ đúng như bản gửi Telegram và các mã việc chờ duyệt sẽ có nút. Xem trước MUST chỉ đọc: không gửi tin, không ghi lần gửi, không tính vào giới hạn gửi thử, không gọi mô hình, không tốn credit. Phạm vi dữ liệu như báo cáo thật của người đó. Nhân viên bị từ chối.

#### Scenario: Owner xem trước
- **WHEN** Owner có một việc chờ duyệt và lấy bản xem trước
- **THEN** kết quả có chữ báo cáo của kỳ và mã việc đó, không có tin nào được gửi và không có dòng gửi mới

#### Scenario: Không tính vào giới hạn gửi thử
- **WHEN** Owner lấy bản xem trước 5 lần rồi bấm gửi thử
- **THEN** lần gửi thử vẫn được nhận

#### Scenario: Trưởng phòng
- **WHEN** Trưởng phòng Kinh doanh lấy bản xem trước
- **THEN** chữ chỉ có worker Phòng Kinh doanh, không có Chi phí chung và không có credit

#### Scenario: Kỳ trống
- **WHEN** người nhận lấy bản xem trước khi kỳ không có việc, cảnh báo hay việc chờ duyệt nào
- **THEN** kết quả cho biết kỳ trống và không có chữ báo cáo

#### Scenario: Nhân viên
- **WHEN** Nhân viên lấy bản xem trước
- **THEN** yêu cầu bị từ chối 403

#### Scenario: Công ty khác
- **WHEN** công ty A và B đều có việc trong kỳ và Owner công ty A lấy bản xem trước
- **THEN** chữ không có worker hay việc nào của công ty B
