# morning-report Specification

## Purpose
Báo cáo sáng gửi qua app chat (hoặc email) cho Owner, Admin và Trưởng phòng: việc đã làm, chi phí, giờ tiết kiệm ước tính, cảnh báo và việc chờ duyệt có nút, trong đúng phạm vi dữ liệu của người nhận.

## Requirements

### Requirement: Ai nhận báo cáo sáng
Owner SHALL nhận báo cáo sáng mặc định (bật sẵn). Admin và Trưởng phòng SHALL tự bật cho mình (tắt sẵn). Mỗi người chỉ cài đặt cho chính mình; Nhân viên MUST nhận 403. Owner và Admin SHALL xem danh sách người nhận của công ty (tên, vai trò, phạm vi, giờ, ngày, kênh, bật / tắt), không sửa được của người khác.

#### Scenario: Trưởng phòng tự bật
- **WHEN** Trưởng phòng bật báo cáo sáng cho mình
- **THEN** cài đặt được lưu, có `AuditEvent`, Trưởng phòng bắt đầu nhận từ lần gửi kế tiếp

#### Scenario: Nhân viên bật báo cáo
- **WHEN** Nhân viên gọi API bật báo cáo sáng
- **THEN** API trả 403

#### Scenario: Owner sửa cài đặt của người khác
- **WHEN** Owner gửi yêu cầu sửa cài đặt báo cáo sáng của một Trưởng phòng
- **THEN** API trả 403, cài đặt của Trưởng phòng không đổi

#### Scenario: Danh sách người nhận công ty khác
- **WHEN** Admin công ty A xem danh sách người nhận
- **THEN** danh sách chỉ có thành viên công ty A

### Requirement: Giờ và ngày gửi
Mỗi người nhận SHALL chọn giờ gửi từ 06:00 đến 10:00 theo bước 30 phút (mặc định 08:00) và ngày gửi: Thứ 2 – Thứ 6 (mặc định), Thứ 2 – Thứ 7 hoặc Hằng ngày. Giờ MUST hiểu là giờ Việt Nam. Giá trị khác MUST trả 400.

#### Scenario: Giờ lẻ
- **WHEN** API nhận giờ gửi 08:15 hoặc 11:00
- **THEN** API trả 400 và cài đặt không đổi

#### Scenario: Gửi theo giờ Việt Nam
- **WHEN** người nhận chọn 08:00, Thứ 2 – Thứ 6
- **THEN** báo cáo gửi lúc 08:00 giờ Việt Nam (01:00 UTC) các ngày Thứ 2 đến Thứ 6, không gửi Thứ 7, Chủ nhật

### Requirement: Kỳ báo cáo
Báo cáo của ngày D SHALL bao gồm các ngày (giờ Việt Nam) từ ngày gửi theo lịch trước đó của người nhận (báo cáo ngày đó chỉ tới hết hôm trước nó) đến hết ngày D − 1, để mỗi ngày thuộc đúng một báo cáo. Với Thứ 2 – Thứ 6, báo cáo Thứ 2 MUST gồm Thứ 6, Thứ 7 và Chủ nhật.

#### Scenario: Ngày thường
- **WHEN** báo cáo gửi Thứ 4 với lịch Thứ 2 – Thứ 6
- **THEN** báo cáo gồm số liệu ngày Thứ 3

#### Scenario: Sau cuối tuần
- **WHEN** báo cáo gửi Thứ 2 với lịch Thứ 2 – Thứ 6
- **THEN** báo cáo gồm số liệu Thứ 6, Thứ 7 và Chủ nhật, ghi rõ khoảng ngày

#### Scenario: Lịch Thứ 2 – Thứ 7
- **WHEN** báo cáo gửi Thứ 2 với lịch Thứ 2 – Thứ 7
- **THEN** báo cáo gồm số liệu Thứ 7 và Chủ nhật

### Requirement: Gửi đúng một lần
Mỗi người nhận SHALL nhận nhiều nhất một báo cáo mỗi ngày, kể cả khi job chạy hai lần hay hai runner cùng chạy. Job trễ quá 60 phút so với giờ gửi MUST bỏ báo cáo ngày đó, không gửi bù. Người nhận bị khoá, không còn là Owner / Admin / Trưởng phòng, hoặc tắt báo cáo MUST NOT nhận.

#### Scenario: Hai runner cùng chạy
- **WHEN** hai tiến trình runner cùng xử lý giờ gửi 08:00 của một người nhận
- **THEN** người nhận chỉ nhận một báo cáo

#### Scenario: Runner trễ
- **WHEN** runner dừng từ 07:50 đến 09:10 và người nhận chọn 08:00
- **THEN** người nhận không nhận báo cáo ngày đó

#### Scenario: Thôi làm trưởng phòng
- **WHEN** Trưởng phòng đã bật báo cáo bị đổi sang Nhân viên
- **THEN** người đó không nhận báo cáo sáng nữa

### Requirement: Nội dung báo cáo sáng
Báo cáo SHALL có: ngày gửi, tên công ty hoặc phòng, kỳ báo cáo; tổng việc Xong, chi phí, giờ tiết kiệm (ước tính) của kỳ; từng worker có việc Xong hoặc chi phí trong kỳ (tối đa 10, xếp theo chi phí, phần còn lại gộp "và N nhân viên số khác"); cảnh báo; việc chờ duyệt; link web. Báo cáo MUST NOT có nội dung tin nhắn hay kết quả việc.

#### Scenario: Báo cáo đủ phần
- **WHEN** hôm qua phạm vi có 38 việc Xong, 141.200đ chi phí trên 5 worker, một worker ở mức cảnh báo và một việc chờ duyệt
- **THEN** báo cáo có tổng 38 việc, 141.200đ, giờ tiết kiệm ghi "ước tính", 5 dòng worker, mục cảnh báo, mục việc chờ duyệt và link web

#### Scenario: Nhiều worker
- **WHEN** kỳ báo cáo có 14 worker phát sinh
- **THEN** báo cáo có 10 worker chi phí cao nhất và dòng "và 4 nhân viên số khác"

### Requirement: Cảnh báo trong báo cáo sáng
Mục cảnh báo SHALL gồm: worker trong phạm vi ở mức cảnh báo (≥ 80%) hoặc hết ngân sách tháng hiện tại; cảnh báo theo dõi sau chính thức chưa xử lý được tạo trong kỳ, gộp theo worker và loại. Credit công ty sắp hết / đã hết MUST chỉ có trong báo cáo của Owner và Admin.

#### Scenario: Credit sắp hết
- **WHEN** credit công ty dưới ngưỡng báo sắp hết
- **THEN** báo cáo của Owner có cảnh báo credit, báo cáo của Trưởng phòng không có

#### Scenario: Cảnh báo theo dõi đã xử lý
- **WHEN** một cảnh báo lỗi lặp lại tạo hôm qua đã được đánh dấu đã xử lý trước giờ gửi
- **THEN** báo cáo không nhắc cảnh báo đó

### Requirement: Phạm vi dữ liệu của báo cáo sáng
Báo cáo của Owner và Admin SHALL gồm cả công ty. Báo cáo của Trưởng phòng MUST chỉ gồm worker, chi phí, cảnh báo và việc chờ duyệt của worker phòng mình; tổng MUST chỉ cộng phòng mình và không có "Chi phí chung". Báo cáo MUST NOT chứa dữ liệu công ty khác.

#### Scenario: Trưởng phòng không thấy phòng khác
- **WHEN** hôm qua phòng Kinh doanh có 29 việc và phòng Kế toán có 9 việc, worker phòng Kế toán hết ngân sách và có việc chờ Trưởng phòng Kinh doanh duyệt theo quy tắc
- **THEN** báo cáo của Trưởng phòng Kinh doanh chỉ có 29 việc, worker phòng Kinh doanh, không có tên, chi phí, cảnh báo hay việc chờ duyệt nào của phòng Kế toán

#### Scenario: Công ty khác
- **WHEN** job tạo báo cáo cho Owner công ty A
- **THEN** báo cáo không có số liệu, worker hay việc chờ duyệt nào của công ty B

### Requirement: Không có gì thì không gửi
Báo cáo SHALL không được gửi khi kỳ không có việc Xong, không có chi phí, không có cảnh báo và không có việc chờ người nhận duyệt. Lần bỏ này vẫn tính là ngày đã xử lý.

#### Scenario: Công ty nghỉ Tết
- **WHEN** kỳ báo cáo không có việc, chi phí, cảnh báo hay việc chờ duyệt
- **THEN** người nhận không nhận tin hay email nào

### Requirement: Việc chờ duyệt trong báo cáo sáng
Mục việc chờ duyệt SHALL chỉ gồm `Approval` đang chờ mà người nhận được quyết và worker thuộc phạm vi của báo cáo, tối đa 5 việc hết hạn sớm nhất, phần còn lại gộp "và N việc khác" kèm link hộp duyệt. Trên Telegram mỗi việc có mã, tóm tắt, hạn và nút Đồng ý, Từ chối; trên email chỉ có worker, loại hành động và mã việc.

#### Scenario: Việc người khác duyệt
- **WHEN** một `Approval` đang chờ chỉ Owner được quyết
- **THEN** báo cáo của Trưởng phòng không có việc đó

#### Scenario: Bảy việc chờ
- **WHEN** Owner có 7 việc chờ mình duyệt
- **THEN** báo cáo có 5 việc hết hạn sớm nhất kèm nút và dòng "và 2 việc khác" với link hộp duyệt

#### Scenario: Báo cáo qua email
- **WHEN** báo cáo của Owner đi qua email và có việc chờ duyệt
- **THEN** email chỉ có tên worker, loại hành động và mã việc, không có tóm tắt hay nội dung hành động

### Requirement: Kênh gửi báo cáo sáng
Người nhận SHALL chọn một bot Telegram của worker Chính thức trong phạm vi của mình để nhận báo cáo, khi đã ghép Telegram. Chưa chọn, bot không còn dùng được hoặc Telegram từ chối tin MUST chuyển sang email ngay trong lần đó. Báo cáo MUST NOT gửi vào nhóm chat hay qua Zalo.

#### Scenario: Bot đã chọn
- **WHEN** Owner đã ghép Telegram và chọn bot của worker "Huy" để nhận báo cáo
- **THEN** báo cáo là một tin riêng từ bot của "Huy" tới Owner

#### Scenario: Chọn bot ngoài phạm vi
- **WHEN** Trưởng phòng Kinh doanh chọn bot của worker phòng Kế toán
- **THEN** API trả 400 và cài đặt không đổi

#### Scenario: Telegram từ chối
- **WHEN** Telegram từ chối tin báo cáo vì người nhận chưa từng nhắn bot đã chọn
- **THEN** người nhận nhận báo cáo qua email trong lần đó

#### Scenario: Chưa ghép Telegram
- **WHEN** Trưởng phòng chưa ghép Telegram bật báo cáo sáng
- **THEN** báo cáo đi qua email

### Requirement: Gửi thử báo cáo sáng
Người nhận SHALL gửi thử báo cáo cho chính mình qua kênh đã chọn với số liệu thật của kỳ hiện tại, ghi rõ "(gửi thử)", không có nút duyệt và không tính là lần gửi trong ngày. Gửi thử MUST giới hạn 3 lần mỗi giờ mỗi người; quá giới hạn trả 429.

#### Scenario: Gửi thử
- **WHEN** Owner bấm gửi thử lúc 15:00
- **THEN** Owner nhận một tin "(gửi thử)" không có nút, và vẫn nhận báo cáo thật sáng hôm sau

#### Scenario: Gửi thử quá nhiều
- **WHEN** Owner gửi thử lần thứ tư trong một giờ
- **THEN** API trả 429 và không có tin nào được gửi

### Requirement: Báo cáo sáng không tốn credit
Báo cáo sáng SHALL được dựng từ số liệu có sẵn, không gọi mô hình và không tạo `CostEntry` hay `CreditTransaction`. Báo cáo MUST vẫn gửi khi công ty hết credit.

#### Scenario: Công ty hết credit
- **WHEN** công ty có số dư credit 0đ và Owner bật báo cáo sáng
- **THEN** Owner vẫn nhận báo cáo có cảnh báo hết credit và không có `CostEntry` mới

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
