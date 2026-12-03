# worker-schedules Specification

## Purpose
Lịch chạy của worker: worker tự nhận một việc lặp lại đúng giờ Việt Nam theo chỉ dẫn có sẵn, gửi kết quả tới nơi đã chọn, bỏ qua khi không được làm việc và báo người quản lý khi lỗi.

## Requirements

### Requirement: Kiểu lặp và giờ Việt Nam
Mỗi lịch SHALL có một kiểu lặp — Hằng ngày, Theo thứ (một hoặc nhiều thứ trong tuần) hoặc Hằng tháng (ngày 1–28 hoặc ngày cuối tháng) — và một giờ theo bước 15 phút. Giờ MUST luôn hiểu là giờ Việt Nam (UTC+7), không phụ thuộc múi giờ của máy chủ hay trình duyệt. Cron, "mỗi N giờ" và ngày 29–31 MUST bị từ chối.

#### Scenario: Theo thứ
- **WHEN** Trưởng phòng đặt lịch Theo thứ, thứ 2 đến thứ 6, lúc 08:00 vào chiều thứ 5
- **THEN** lần chạy tới là 08:00 thứ 6 giờ Việt Nam (01:00 UTC)

#### Scenario: Ngày cuối tháng
- **WHEN** một lịch Hằng tháng "ngày cuối tháng" lúc 17:00 vừa chạy ngày 31/01
- **THEN** lần chạy tới là 17:00 ngày 28/02 (hoặc 29/02 năm nhuận)

#### Scenario: Giờ lẻ
- **WHEN** API nhận lịch lúc 08:10 hoặc ngày 30 hằng tháng
- **THEN** API trả 400 và không có lịch nào được tạo

### Requirement: Chỉ dẫn và giới hạn
Mỗi lịch SHALL có một chỉ dẫn từ 1 đến 2.000 ký tự. Một worker MUST có nhiều nhất 10 lịch (kể cả lịch đang tắt).

#### Scenario: Lịch thứ mười một
- **WHEN** Owner thêm lịch thứ 11 cho một worker
- **THEN** API trả 409 với lỗi đã đủ 10 lịch và không có lịch mới

#### Scenario: Chỉ dẫn trống
- **WHEN** API nhận lịch có chỉ dẫn chỉ gồm khoảng trắng
- **THEN** API trả 400

### Requirement: Nơi nhận kết quả
Mỗi lịch SHALL gửi kết quả tới một trong ba nơi: web chat của người đặt lịch, nhắn riêng người đặt lịch trên Telegram (người đó đã ghép tài khoản với bot của worker), hoặc một nhóm đã đăng ký mà bot của worker đang ở. Worker Nháp hoặc Thử việc MUST chỉ dùng web chat. Nơi nhận không hợp lệ lúc lưu MUST bị từ chối.

#### Scenario: Worker Thử việc chọn nhóm
- **WHEN** Trưởng phòng lưu lịch gửi vào nhóm Telegram cho worker Thử việc
- **THEN** API trả 400 và lịch không được lưu

#### Scenario: Nhóm chưa đăng ký
- **WHEN** Admin chọn một nhóm chưa được đăng ký làm nơi nhận kết quả
- **THEN** API trả 400

#### Scenario: Nhóm của công ty khác
- **WHEN** Owner công ty A gửi id một nhóm của công ty B làm nơi nhận kết quả
- **THEN** API trả 400 như nhóm không tồn tại

### Requirement: Ai đặt lịch
Owner và Admin SHALL thêm, sửa, xoá, bật, tắt lịch của mọi worker trong công ty; Trưởng phòng chỉ với worker phòng mình. Nhân viên, kể cả khi là người quản lý worker, MUST chỉ xem. Ai xem được hồ sơ worker thì xem được lịch và lần chạy. Không ai đặt lịch cho worker Nghỉ việc. Mỗi lần thêm, sửa, xoá, bật, tắt ghi `AuditEvent` không chứa chỉ dẫn.

#### Scenario: Nhân viên là người quản lý
- **WHEN** Nhân viên là người quản lý worker gọi API thêm lịch
- **THEN** API trả 403 và có `AuditEvent` truy cập bị từ chối

#### Scenario: Trưởng phòng phòng khác
- **WHEN** Trưởng phòng Kế toán sửa lịch của worker phòng Kinh doanh
- **THEN** API trả 403 và lịch giữ nguyên

#### Scenario: Worker công ty khác
- **WHEN** Owner công ty A gọi API đọc lịch của worker công ty B
- **THEN** API trả 404 như worker không tồn tại

#### Scenario: Worker đã nghỉ việc
- **WHEN** Owner thêm hoặc bật lịch cho worker Nghỉ việc
- **THEN** API trả 409 và không có gì thay đổi

#### Scenario: Nhật ký không có chỉ dẫn
- **WHEN** Trưởng phòng sửa chỉ dẫn của một lịch
- **THEN** có `AuditEvent` ghi id lịch và tên trường đã đổi, không chứa chỉ dẫn cũ hay mới

### Requirement: Việc theo lịch là của người đặt lịch
Tới giờ, `Task` MUST được tạo như khi người đặt lịch nhắn đúng câu chỉ dẫn vào nơi nhận kết quả: người giao việc là người đặt lịch, quyền dữ liệu, duyệt hành động (change `add-approval-inbox`), gửi riêng khi dữ liệu không dành cho cả nhóm, tính credit và ngân sách đều như việc thường. Quyền kiểm tra trong code lúc chạy, không dựa vào chỉ dẫn hay prompt.

#### Scenario: Tạo Task đúng giờ
- **WHEN** đồng hồ tới 08:00 thứ 6 và worker Chính thức có lịch Theo thứ 2–6 lúc 08:00
- **THEN** có đúng một `Task` nguồn lịch, người giao việc là người đặt lịch, trong cuộc trò chuyện của nơi nhận kết quả, và chỉ dẫn là tin yêu cầu của `Task`

#### Scenario: Hành động cần duyệt
- **WHEN** việc theo lịch gọi một hành động khớp quy tắc duyệt
- **THEN** `Task` sang Chờ duyệt, `Approval` có người giao việc là người đặt lịch và chưa có gì được thực hiện

#### Scenario: Lịch của công ty khác
- **WHEN** job lịch tạo `Task` cho lịch của công ty A
- **THEN** `Task`, lần chạy và tin nhắn đều thuộc công ty A, người công ty B không đọc được

### Requirement: Người đặt lịch
Người gần nhất lưu giờ, kiểu lặp, chỉ dẫn hoặc nơi nhận của lịch SHALL là người đặt lịch. Bật hoặc tắt lịch MUST NOT đổi người đặt lịch hay nơi nhận kết quả. Khi người sửa khác người đặt lịch, hộp thoại Sửa báo việc từ nay chạy dưới tên người sửa và kết quả gửi cho người đó. Bật lại lịch mà người đặt lịch đã mất quyền MUST bị từ chối cho tới khi lịch được sửa.

#### Scenario: Sửa chỉ dẫn
- **WHEN** Admin sửa chỉ dẫn của lịch do Trưởng phòng đặt, nơi nhận là web chat
- **THEN** Admin là người đặt lịch và lần chạy tới gửi vào web chat của Admin

#### Scenario: Bật lại lịch của người khác
- **WHEN** Admin bật lại lịch đang tắt do Trưởng phòng đặt, gửi nhắn riêng Telegram
- **THEN** Trưởng phòng vẫn là người đặt lịch và kết quả vẫn gửi cho Trưởng phòng trên Telegram

#### Scenario: Bật lại khi người đặt lịch mất quyền
- **WHEN** Owner bật lại lịch mà người đặt lịch đã bị khoá
- **THEN** API trả 409, lịch vẫn tắt

### Requirement: Tắt ngay khi người đặt lịch mất quyền
Tới giờ chạy mà người đặt lịch đã bị khoá hoặc không còn được giao việc cho worker, lần chạy SHALL ghi Lỗi, không tạo `Task`, và lịch MUST tắt ngay lần đầu. Người quản lý worker nhận đúng một tin "đã tắt lịch" kèm lý do người đặt lịch không còn quyền và lời nhắc đặt lại lịch.

#### Scenario: Người đặt lịch bị khoá
- **WHEN** tới giờ chạy nhưng người đặt lịch đã bị khoá
- **THEN** không có `Task`, lần chạy ghi Lỗi vì người đặt lịch không còn quyền, lịch tắt và người quản lý nhận một tin "đã tắt lịch"

#### Scenario: Không báo thêm
- **WHEN** lịch đã tắt vì người đặt lịch mất quyền và tới giờ đến hạn kế tiếp
- **THEN** không có lần chạy mới và người quản lý không nhận thêm tin nào

### Requirement: Chạy đúng một lần
Mỗi lịch SHALL có nhiều nhất một lần chạy cho mỗi giờ đến hạn, kể cả khi hai runner cùng kiểm tra lịch hoặc job lặp lại. Sau mỗi lần xét, giờ chạy tới MUST được tính lại từ giờ đến hạn đó.

#### Scenario: Hai runner cùng lúc
- **WHEN** hai tiến trình runner cùng xét một lịch đến hạn 08:00
- **THEN** chỉ có một lần chạy và một `Task`

#### Scenario: Job chạy lại
- **WHEN** job xét lịch chạy lại sau khi đã tạo `Task` cho giờ 08:00
- **THEN** không có `Task` thứ hai cho giờ 08:00

### Requirement: Bỏ qua không chạy bù
Lần đến hạn SHALL được ghi Bỏ qua, không tạo `Task` và không gọi mô hình, khi: worker Tạm nghỉ; công ty hết credit hoặc worker hết ngân sách tháng; giờ đến hạn đã trễ quá 60 phút (runner dừng); hoặc `Task` trước của cùng lịch còn đang gom, chờ chạy hay đang chạy (Chờ duyệt không tính). Lần bị bỏ qua MUST NOT chạy bù về sau. Worker Nháp chưa chạy lịch và không ghi lần chạy; worker Nghỉ việc không chạy lịch nữa.

#### Scenario: Worker Tạm nghỉ
- **WHEN** tới 08:00 khi worker đang Tạm nghỉ
- **THEN** không có `Task`, không có `CostEntry`, lần chạy ghi Bỏ qua vì tạm nghỉ

#### Scenario: Đi làm lại
- **WHEN** worker Tạm nghỉ qua hai lần đến hạn rồi được cho đi làm lại
- **THEN** không có `Task` nào cho hai lần đã qua, lần chạy tới là giờ đến hạn kế tiếp

#### Scenario: Hết ngân sách
- **WHEN** tới giờ chạy khi worker đã dùng hết ngân sách tháng
- **THEN** lần chạy ghi Bỏ qua vì hết ngân sách và người quản lý chỉ nhận email hết ngân sách một lần trong tháng như việc thường

#### Scenario: Runner dừng lâu
- **WHEN** runner dừng từ 07:30 tới 09:15 và lịch đến hạn 08:00
- **THEN** lần 08:00 ghi Bỏ qua vì trễ, không có `Task`

#### Scenario: Lần trước còn chạy
- **WHEN** tới giờ mà `Task` của lần trước cùng lịch còn Đang chạy
- **THEN** lần mới ghi Bỏ qua, chỉ có một `Task` đang chạy

#### Scenario: Lần trước chờ duyệt
- **WHEN** tới giờ mà `Task` của lần trước cùng lịch đang Chờ duyệt
- **THEN** có `Task` mới cho lần này

#### Scenario: Worker Nháp
- **WHEN** tới giờ của lịch đặt sẵn cho worker Nháp
- **THEN** không có `Task` và không có lần chạy nào được ghi

### Requirement: Báo lỗi cho người quản lý
Khi việc theo lịch kết thúc Lỗi hoặc Đã dừng, hoặc lần chạy không tạo được `Task` vì nơi nhận không còn dùng được, người quản lý worker SHALL được báo mỗi lần: nhắn riêng trên Telegram khi người đó đã ghép và bot của worker gửi được, không thì qua email. Tin báo MUST chỉ có worker, giờ của lịch, lý do và link tab Lịch, không có chỉ dẫn hay nội dung việc.

#### Scenario: Việc theo lịch lỗi
- **WHEN** `Task` từ lịch 16:30 kết thúc Lỗi
- **THEN** người quản lý worker nhận một tin báo lỗi có giờ lịch và lý do, không có chỉ dẫn

#### Scenario: Người quản lý chưa ghép Telegram
- **WHEN** lần chạy lỗi và người quản lý chưa ghép Telegram với bot của worker
- **THEN** người quản lý nhận email báo lỗi có link tab Lịch

#### Scenario: Bị từ chối duyệt
- **WHEN** `Approval` của việc theo lịch bị từ chối
- **THEN** không có tin báo lỗi lịch và không tính là lỗi

### Requirement: Tự tắt sau ba lần lỗi
Ba lần chạy lỗi liền nhau của một lịch SHALL tự tắt lịch đó và báo người quản lý "đã tắt lịch". Lần chạy lỗi vì nơi nhận không còn dùng được (không có `Task`) MUST được tính ngay lúc đến hạn. Một lần Xong đưa số lần lỗi liền về 0. Bỏ qua vì tạm nghỉ, hết credit, hết ngân sách, trễ hay lần trước còn chạy MUST NOT tính là lỗi.

#### Scenario: Ba lần lỗi liền
- **WHEN** lần chạy thứ ba liên tiếp của một lịch kết thúc Lỗi
- **THEN** lịch chuyển sang tắt, người quản lý nhận tin "đã tắt lịch" và lần đến hạn sau không chạy

#### Scenario: Nơi nhận hỏng ba lần
- **WHEN** nhóm nhận kết quả bị gỡ đăng ký và lịch hằng ngày đến hạn ba ngày liền
- **THEN** ba lần chạy ghi Lỗi, không có `Task`, và sau lần thứ ba lịch tắt, người quản lý nhận tin "đã tắt lịch"

#### Scenario: Lỗi rồi xong
- **WHEN** một lịch lỗi hai lần rồi lần thứ ba Xong
- **THEN** số lần lỗi liền về 0 và lịch vẫn bật

#### Scenario: Hết credit khi nơi nhận hỏng
- **WHEN** tới giờ khi công ty đã hết credit và nhóm nhận kết quả vừa bị gỡ đăng ký
- **THEN** lần chạy ghi Bỏ qua vì hết credit và không tính là lỗi

#### Scenario: Bỏ qua không tính
- **WHEN** một lịch lỗi hai lần rồi lần sau bị bỏ qua vì worker Tạm nghỉ
- **THEN** lịch vẫn bật và số lần lỗi liền vẫn là 2

### Requirement: Kết quả trong cuộc trò chuyện
Việc theo lịch SHALL chạy trong cuộc trò chuyện đang mở của nơi nhận kết quả (mở mới nếu chưa có) và theo thứ tự với việc khác của cuộc trò chuyện đó. Trên Telegram, câu trả lời MUST mở đầu bằng một dòng cố định do code thêm "Việc theo lịch (giờ, kiểu lặp)"; chỉ dẫn không được gửi lên app chat.

#### Scenario: Gửi vào nhóm
- **WHEN** lịch gửi vào nhóm "Kinh doanh – Đại lý" chạy xong lúc 08:02
- **THEN** nhóm nhận câu trả lời của worker mở đầu bằng "Việc theo lịch (08:00, Thứ 2 – Thứ 6)" và không thấy chỉ dẫn

#### Scenario: Đang có việc khác
- **WHEN** tới giờ khi cuộc trò chuyện web của người đặt lịch đang có một việc chạy
- **THEN** việc theo lịch chờ và chạy sau việc đó

### Requirement: Bật, tắt và lần chạy gần đây
Người đặt được lịch SHALL bật hoặc tắt một lịch; lịch tắt không chạy và không ghi lần chạy. Bật lại MUST tính lần chạy tới từ thời điểm bật, không chạy bù. Tab Lịch hiện 10 lần chạy gần nhất của worker với giờ đến hạn, lịch, kết quả (Xong, Chờ duyệt, Lỗi, Bỏ qua kèm lý do) và không hiện chỉ dẫn của lần chạy đã xoá lịch.

#### Scenario: Bật lại sau một tuần
- **WHEN** Trưởng phòng bật lại lịch 08:00 hằng ngày đã tắt một tuần, lúc 10:00
- **THEN** lần chạy tới là 08:00 ngày mai và không có `Task` cho những ngày đã tắt

#### Scenario: Lần chạy của công ty khác
- **WHEN** Owner công ty A gọi API lần chạy của worker công ty B
- **THEN** API trả 404
