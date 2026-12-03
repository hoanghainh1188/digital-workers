## ADDED Requirements

### Requirement: Việc theo lịch trong web chat
Khi lịch gửi kết quả vào web chat của người đặt lịch, chỉ dẫn của lịch SHALL hiện là tin "Việc theo lịch" kèm giờ và kiểu lặp (ví dụ "Việc theo lịch · 08:00, Thứ 2 – Thứ 6"), canh như tin của hệ thống, không như tin người dùng tự gõ; câu trả lời của worker hiện như mọi câu trả lời khác. Dữ liệu tin MUST cho biết tin thuộc việc theo lịch, kể cả sau khi lịch bị xoá. Chỉ người đặt lịch (chủ cuộc trò chuyện) thấy các tin này.

#### Scenario: Tin việc theo lịch
- **WHEN** lịch 08:00 thứ 2 – thứ 6 của Trưởng phòng chạy vào web chat của Trưởng phòng
- **THEN** cuộc trò chuyện hiện tin "Việc theo lịch · 08:00, Thứ 2 – Thứ 6" với chỉ dẫn, rồi câu trả lời của worker

#### Scenario: Lịch đã xoá
- **WHEN** lịch đã bị xoá sau khi chạy
- **THEN** tin cũ vẫn hiện nhãn "Việc theo lịch"

#### Scenario: Người khác không thấy
- **WHEN** Nhân viên khác trò chuyện với cùng worker
- **THEN** cuộc trò chuyện của Nhân viên đó không có tin việc theo lịch của Trưởng phòng
