## MODIFIED Requirements

### Requirement: Task thuộc một công ty và một worker
Mỗi `Task` SHALL thuộc đúng một công ty, một worker, một cuộc trò chuyện và một người giao việc. `Task` sinh ra từ tin nhắn hoặc từ lịch chạy; với việc theo lịch, người giao việc là người đặt lịch và cuộc trò chuyện là nơi nhận kết quả của lịch. Người công ty A MUST NOT đọc, tạo hay đổi `Task` của công ty B; id `Task` của công ty khác được xử lý như không tồn tại.

#### Scenario: Tạo Task từ tin nhắn
- **WHEN** Nhân viên được giao thử nhắn "Tóm tắt đơn hàng tuần này" cho worker Thử việc qua web chat
- **THEN** có một `Task` mới thuộc công ty, worker và cuộc trò chuyện đó, người giao việc là Nhân viên này

#### Scenario: Tạo Task từ lịch
- **WHEN** lịch của worker do Trưởng phòng đặt, gửi kết quả vào web chat của Trưởng phòng, tới giờ chạy
- **THEN** có một `Task` nguồn lịch thuộc công ty, worker và cuộc trò chuyện web của Trưởng phòng, người giao việc là Trưởng phòng

#### Scenario: Công ty khác không thấy Task
- **WHEN** runner hoặc API đọc `Task` của công ty A trong ngữ cảnh công ty B
- **THEN** không có dòng nào được trả về và không có gì thay đổi
