# worker-monitoring Specification

## Purpose
Theo dõi worker sau khi lên Chính thức để báo sớm khi có dấu hiệu bất thường: chi phí ngày tăng vọt, lỗi lặp lại, gọi connector bất thường, người lạ nhắn bot nhiều lần.

## Requirements

### Requirement: Chỉ theo dõi worker Chính thức
Hệ thống SHALL đánh giá các ngưỡng cảnh báo mỗi giờ, chỉ cho worker đang Chính thức. Ngày tính theo giờ Việt Nam. Cảnh báo MUST NOT tự đổi trạng thái worker hay dừng việc.

#### Scenario: Worker thử việc vượt ngưỡng
- **WHEN** worker Thử việc có 6 `Task` Lỗi trong một giờ
- **THEN** không có cảnh báo nào được tạo

#### Scenario: Cảnh báo không dừng worker
- **WHEN** worker Chính thức bị cảnh báo chi phí tăng vọt
- **THEN** worker vẫn Chính thức và vẫn nhận việc mới

### Requirement: Cảnh báo chi phí ngày tăng vọt
Worker SHALL bị cảnh báo khi chi phí từ đầu ngày tới lúc đánh giá đạt ít nhất 50.000đ và đạt ít nhất 3 lần chi phí trung bình mỗi ngày của 7 ngày trước. Worker có ít hơn 3 ngày chính thức trong 7 ngày đó dùng ngưỡng thay thế: chi phí hôm nay đạt 30% ngân sách tháng.

#### Scenario: Chi phí gấp 4 lần
- **WHEN** worker trung bình tiêu 20.000đ mỗi ngày trong 7 ngày trước và hôm nay đã tiêu 80.000đ
- **THEN** có cảnh báo chi phí tăng vọt với hai con số đó

#### Scenario: Gấp nhiều lần nhưng số tiền nhỏ
- **WHEN** worker trung bình tiêu 5.000đ mỗi ngày và hôm nay đã tiêu 30.000đ
- **THEN** không có cảnh báo vì chưa tới 50.000đ

#### Scenario: Worker mới chính thức
- **WHEN** worker mới chính thức 1 ngày, ngân sách 800.000đ, hôm nay đã tiêu 250.000đ
- **THEN** có cảnh báo chi phí tăng vọt theo ngưỡng ngân sách

### Requirement: Cảnh báo lỗi lặp lại
Worker SHALL bị cảnh báo khi có ít nhất 5 `Task` kết thúc Lỗi hoặc Dừng trong 60 phút gần nhất. `Task` bị người dùng huỷ hoặc huỷ vì quá hạn duyệt MUST NOT được tính.

#### Scenario: Năm lần lỗi trong một giờ
- **WHEN** worker có 5 `Task` Lỗi trong 40 phút
- **THEN** có cảnh báo lỗi lặp lại với số `Task` và các lý do dừng, không có nội dung hội thoại

#### Scenario: Việc bị huỷ không tính
- **WHEN** worker có 3 `Task` Lỗi và 4 `Task` Đã huỷ vì quá hạn duyệt trong một giờ
- **THEN** không có cảnh báo lỗi lặp lại

### Requirement: Cảnh báo gọi connector bất thường
Worker SHALL bị cảnh báo khi trong ngày có ít nhất 3 lần bị chặn vì vượt quyền connector, hoặc số lần gọi tool connector trong ngày đạt ít nhất 50 và ít nhất 3 lần trung bình mỗi ngày của 7 ngày trước.

#### Scenario: Bị chặn vượt quyền nhiều lần
- **WHEN** worker Chính thức bị chặn vượt quyền 3 lần trong ngày
- **THEN** có cảnh báo gọi connector bất thường loại vượt quyền

#### Scenario: Gọi connector nhiều bất thường
- **WHEN** worker trung bình gọi tool connector 15 lần mỗi ngày và hôm nay đã gọi 60 lần
- **THEN** có cảnh báo gọi connector bất thường loại số lần gọi

### Requirement: Cảnh báo người lạ nhắn bot
Worker SHALL bị cảnh báo khi bot của worker nhận ít nhất 20 tin từ tài khoản chat chưa ghép trong ngày, tính cả tin bị bỏ qua do giới hạn trả lời. Cảnh báo MUST NOT chứa nội dung tin hay id tài khoản chat.

#### Scenario: Người lạ nhắn dồn dập
- **WHEN** bot Telegram của worker nhận 25 tin từ người chưa ghép trong ngày
- **THEN** có cảnh báo người lạ nhắn bot với số tin, không có nội dung tin

### Requirement: Không cảnh báo trùng
Mỗi loại cảnh báo SHALL tạo tối đa một cảnh báo cho mỗi worker mỗi ngày, kể cả khi job đánh giá chạy nhiều lần hoặc chạy lại.

#### Scenario: Job chạy hai lần
- **WHEN** job đánh giá chạy hai lần trong cùng giờ khi worker vượt ngưỡng lỗi lặp lại
- **THEN** chỉ có một cảnh báo lỗi lặp lại và mỗi người nhận chỉ nhận một email

### Requirement: Người nhận cảnh báo
Cảnh báo SHALL được email tới người quản lý worker và mọi Owner / Admin đang hoạt động của công ty, mỗi người một lần. Email MUST chỉ gồm tên worker, loại cảnh báo, các con số và link hồ sơ.

#### Scenario: Người quản lý cũng là Admin
- **WHEN** người quản lý worker là Admin của công ty
- **THEN** người đó nhận đúng một email cho cảnh báo

#### Scenario: Cảnh báo của công ty khác
- **WHEN** worker công ty A bị cảnh báo
- **THEN** chỉ người của công ty A nhận email, không ai ở công ty B

### Requirement: Xem và xử lý cảnh báo
Người xem được hồ sơ worker SHALL xem được danh sách cảnh báo của worker. Owner / Admin và Trưởng phòng của phòng worker MUST đánh dấu được cảnh báo "đã xử lý" kèm ghi chú tuỳ chọn, có `AuditEvent`. Cảnh báo của công ty khác MUST trả 404.

#### Scenario: Trưởng phòng xử lý cảnh báo
- **WHEN** Trưởng phòng đánh dấu cảnh báo của worker phòng mình là đã xử lý
- **THEN** cảnh báo ghi người xử lý, thời điểm và có `AuditEvent`

#### Scenario: Nhân viên xử lý cảnh báo
- **WHEN** Nhân viên cùng phòng gọi API đánh dấu cảnh báo đã xử lý
- **THEN** API trả 403 và cảnh báo giữ nguyên

#### Scenario: Cảnh báo công ty khác
- **WHEN** Admin công ty A đánh dấu id cảnh báo của công ty B
- **THEN** API trả 404 và cảnh báo của công ty B không đổi
