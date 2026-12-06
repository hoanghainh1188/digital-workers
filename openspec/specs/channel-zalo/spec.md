# channel-zalo Specification

## Purpose
Cho mỗi worker một bot Zalo riêng (Zalo Bot Platform) để làm việc trong chat 1:1: gắn bot, nhận tin qua webhook, chỉ xử lý tin văn bản 1:1 của người đã ghép tài khoản, gửi câu trả lời và yêu cầu duyệt bằng mã ngắn.

## Requirements

### Requirement: Gắn bot Zalo cho worker
Owner và Admin SHALL gắn được một bot Zalo cho một worker chưa Nghỉ việc bằng cách dán token. Token MUST được kiểm tra với Zalo trước khi lưu; token sai hoặc kiểm tra không xong trong 10 giây MUST bị từ chối và không lưu gì. Mỗi worker có tối đa một bot Zalo đang gắn; một bot Zalo chỉ gắn cho một worker trên toàn hệ thống, lỗi trùng MUST NOT nêu công ty hay worker đang dùng bot.

#### Scenario: Gắn bot thành công
- **WHEN** Admin dán token Zalo hợp lệ cho worker Chính thức chưa có bot Zalo
- **THEN** API trả tên hiển thị của bot trên Zalo, kênh ở trạng thái đang hoạt động, webhook được đặt và có `AuditEvent` gắn bot

#### Scenario: Token sai
- **WHEN** Admin dán token mà Zalo trả lỗi không hợp lệ
- **THEN** API trả 400 với lỗi "token không hợp lệ" và không có kênh nào được lưu

#### Scenario: Không đủ quyền
- **WHEN** Trưởng phòng hoặc Nhân viên gọi API gắn bot Zalo cho worker
- **THEN** API trả 403 và không gọi Zalo

#### Scenario: Worker công ty khác
- **WHEN** Admin công ty A gắn bot Zalo cho id một worker của công ty B
- **THEN** API trả 404 như worker không tồn tại

#### Scenario: Bot đã gắn ở công ty khác
- **WHEN** Admin công ty A dán token của bot Zalo đang gắn cho một worker công ty B
- **THEN** API trả 409 với lỗi "bot này đã được gắn cho một worker khác", không nêu công ty B

### Requirement: Token bot Zalo là bí mật
Token bot Zalo SHALL được mã hoá trước khi lưu. API MUST chỉ trả "đã cấu hình" cùng tên bot; token và secret của webhook MUST NOT xuất hiện trong phản hồi API hay log.

#### Scenario: Xem kênh Zalo của worker
- **WHEN** Admin xem kênh Zalo của worker đã gắn bot
- **THEN** phản hồi có tên bot, trạng thái và "token đã cấu hình", không có token

### Requirement: Gỡ bot Zalo
Owner và Admin SHALL gỡ được bot Zalo của worker. Gỡ bot MUST xoá webhook phía Zalo, xoá token đã lưu và đưa kênh sang trạng thái đã gỡ; tin tới sau đó MUST NOT được xử lý, kể cả khi lệnh xoá webhook phía Zalo lỗi.

#### Scenario: Gỡ bot
- **WHEN** Admin gỡ bot Zalo của worker
- **THEN** webhook bị xoá, token không còn trong DB, kênh ở trạng thái đã gỡ và có `AuditEvent` gỡ bot

#### Scenario: Zalo không trả lời khi gỡ
- **WHEN** Admin gỡ bot mà lệnh xoá webhook phía Zalo lỗi
- **THEN** token vẫn bị xoá, kênh vẫn sang đã gỡ và webhook tới sau đó bị từ chối

### Requirement: Webhook Zalo chỉ nhận từ đúng bot
Webhook của mỗi bot Zalo SHALL có URL riêng theo kênh và secret riêng gửi trong header `X-Bot-Api-Secret-Token`. Yêu cầu tới kênh không tồn tại, đã gỡ hoặc sai secret MUST bị từ chối và không lưu gì. Công ty và worker của tin MUST lấy từ kênh, không từ nội dung tin. Sự kiện thử webhook Zalo gửi khi đặt webhook MUST nhận 200 và bị bỏ qua, không lưu, không trả lời.

#### Scenario: Sai secret
- **WHEN** một yêu cầu gửi tới webhook Zalo của kênh với header secret sai hoặc thiếu
- **THEN** API trả 401, không có tin, không có `Task` và bot không gửi tin nào

#### Scenario: Dò secret
- **WHEN** một địa chỉ IP gửi hơn 30 yêu cầu sai secret trong một phút tới webhook Zalo của một kênh
- **THEN** các yêu cầu sau trong phút đó nhận 429, còn tin đúng secret của kênh vẫn được xử lý

#### Scenario: Tin ghi công ty khác
- **WHEN** tin hợp lệ tới bot Zalo của công ty A có nội dung chứa id công ty B
- **THEN** tin được xử lý trong công ty A

#### Scenario: Zalo thử webhook
- **WHEN** Zalo gửi sự kiện thử webhook đúng secret tới kênh vừa gắn
- **THEN** webhook trả 200, không có tin được lưu, không `Task` và bot không trả lời

### Requirement: Không xử lý tin Zalo trùng
Cùng một tin Zalo (cùng id tin, cùng bot) tới webhook nhiều lần SHALL chỉ được xử lý một lần. Zalo không gửi lại tin khi webhook lỗi, nên xử lý lỗi giữa chừng MUST không lưu gì kể cả dấu đã nhận, và — chỉ khi yêu cầu đúng secret của một kênh đang hoạt động — người gửi tin 1:1 MUST nhận câu cố định "Có lỗi khi nhận tin, vui lòng gửi lại." không chứa nội dung tin, tối đa một lần mỗi phút mỗi chat.

#### Scenario: Zalo gửi lại
- **WHEN** cùng một tin Zalo tới webhook hai lần
- **THEN** chỉ có một tin được lưu, tối đa một `Task`, và lần hai vẫn trả 200

#### Scenario: Lỗi khi xử lý tin
- **WHEN** tin 1:1 gửi bot Zalo gặp lỗi DB khi xử lý
- **THEN** không có tin, dấu đã nhận hay `Task` nào được lưu và người gửi nhận câu "Có lỗi khi nhận tin, vui lòng gửi lại."

### Requirement: Chỉ chat 1:1 trên Zalo
Bot Zalo SHALL chỉ xử lý tin trong chat 1:1. Tin từ nhóm MUST bị bỏ: trả 200, không lưu nội dung, không `Task`, không trả lời, kể cả khi người gửi đã ghép tài khoản và có quyền giao việc.

#### Scenario: Tin từ nhóm
- **WHEN** Trưởng phòng đã ghép tài khoản Zalo gọi bot của worker Chính thức trong một nhóm Zalo
- **THEN** webhook trả 200, không có tin được lưu, không có `Task` và bot không trả lời

### Requirement: Chỉ nhận tin văn bản trên Zalo
Bot Zalo SHALL chỉ xử lý tin văn bản. Ảnh, sticker, tin thoại, file gửi cho bot 1:1 MUST nhận câu "chưa đọc được file, vui lòng gửi văn bản", không có `Task`. Tin Zalo gửi dạng link (Zalo chỉ gửi link, bỏ chữ đi kèm) MUST nhận câu "Zalo không gửi kèm lời nhắn khi tin có link. Vui lòng gõ yêu cầu không kèm link, hoặc gửi qua web chat.", không có `Task`. Tin Zalo đánh dấu "không hỗ trợ" MUST bị bỏ, không trả lời. Ký tự U+0000 trong văn bản và tên MUST bị bỏ, không làm tin lỗi.

#### Scenario: Gửi ảnh 1:1
- **WHEN** người đã ghép gửi một ảnh cho bot Zalo
- **THEN** bot trả câu chưa đọc được file và không có `Task`

#### Scenario: Gửi tin có link
- **WHEN** người đã ghép gửi bot Zalo tin "xem https://vnexpress.net giúp tôi" và Zalo chuyển tới webhook dạng tin link
- **THEN** bot trả câu Zalo không gửi kèm lời nhắn khi tin có link và không có `Task`

#### Scenario: Tin không hỗ trợ
- **WHEN** Zalo gửi tới webhook một tin loại "không hỗ trợ"
- **THEN** webhook trả 200, không lưu tin, không `Task` và bot không trả lời

### Requirement: Người giao việc trên Zalo
Tin 1:1 gửi bot Zalo SHALL chỉ tạo `Task` khi người gửi đã ghép tài khoản Zalo với chính bot đó và có quyền giao việc cho worker như ở web chat. Người chưa ghép MUST nhận hướng dẫn ghép tài khoản như Telegram. Người đã ghép mà không có quyền MUST nhận câu "Bạn chưa được giao việc cho …", không có `Task`. Mỗi tin 1:1 của người chưa ghép MUST được tính vào số tin người lạ của worker cho bộ theo dõi, kể cả khi bot không trả lời vì giới hạn 30 giây.

#### Scenario: Người lạ được đếm
- **WHEN** người chưa ghép Zalo nhắn bot Zalo của worker Chính thức 3 tin trong 10 giây
- **THEN** số tin người lạ hôm nay của worker tăng 3, bot chỉ trả hướng dẫn ghép một lần

#### Scenario: Trưởng phòng phòng mình
- **WHEN** Trưởng phòng đã ghép Zalo nhắn bot Zalo của worker Chính thức phòng mình
- **THEN** có `Task` mới nguồn Zalo và worker trả lời trong chat đó

#### Scenario: Nhân viên không được giao
- **WHEN** Nhân viên đã ghép Zalo, không có tên trong danh sách được giao việc, nhắn bot
- **THEN** không có `Task` và bot trả câu chưa được giao việc

#### Scenario: Việc cần duyệt
- **WHEN** worker Chính thức gọi hành động khớp quy tắc duyệt trong việc giao trên Zalo
- **THEN** người giao việc nhận câu "Việc này cần … duyệt" trong chat đó và hành động chưa chạy

### Requirement: Chỉ worker Chính thức làm việc trên Zalo
Worker Nháp và Thử việc SHALL không nhận việc trên Zalo: người đã ghép nhắn bot nhận câu cố định như Telegram ("… đang thử việc, chỉ nhận việc qua web chat." / "… chưa bắt đầu làm việc."). Worker Tạm nghỉ, Nghỉ việc trả câu cố định như web chat. Không có `Task`, không gọi mô hình.

#### Scenario: Worker Thử việc
- **WHEN** người có tên trong danh sách người được giao thử nhắn bot Zalo của worker Thử việc
- **THEN** không có `Task` và bot trả câu chỉ nhận việc qua web chat

### Requirement: Theo dõi việc gửi tin Zalo
Mỗi tin worker gửi lên Zalo SHALL có trạng thái chờ gửi, đã gửi hoặc gửi lỗi. Chỉ lỗi chắc chắn chưa tới Zalo (không kết nối được) SHALL được gửi lại, tối đa 3 lần. Lỗi khác — kể cả hết giờ chờ, 5xx và hết hạn mức tin — MUST làm tin sang gửi lỗi, không gửi lại, không chạy lại `Task`, không trừ credit thêm. Mỗi lần gửi MUST kiểm lại kênh còn hoạt động.

#### Scenario: Zalo lỗi 5xx
- **WHEN** worker trả lời và Zalo trả lỗi 502
- **THEN** tin sang gửi lỗi sau đúng một lần gửi, người nhận không bao giờ nhận hai bản

#### Scenario: Bot vừa bị gỡ
- **WHEN** Admin gỡ bot Zalo trong lúc một `Task` của worker đang chạy
- **THEN** câu trả lời của `Task` đó không được gửi bằng bot đã gỡ và tin sang gửi lỗi

### Requirement: Token Zalo bị thu hồi
Khi Zalo báo token không còn hợp lệ lúc gửi tin, kênh SHALL sang trạng thái lỗi và Owner / Admin MUST nhận email báo một lần. Tin không gửi được MUST NOT làm `Task` chạy lại hay trừ credit thêm.

#### Scenario: Token bị đặt lại
- **WHEN** worker gửi câu trả lời mà Zalo trả lỗi 401
- **THEN** kênh sang lỗi, Admin nhận email, `Task` không chạy lại

### Requirement: Hết hạn mức tin Zalo
Khi Zalo báo bot đã hết hạn mức tin của tháng, tin SHALL sang gửi lỗi và Owner / Admin MUST nhận email báo tối đa một lần mỗi tháng (giờ Việt Nam) cho mỗi bot. Kênh vẫn hoạt động; email MUST NOT có nội dung tin.

#### Scenario: Hết hạn mức
- **WHEN** trong một tháng Zalo trả lỗi hết hạn mức cho 20 tin của cùng một bot
- **THEN** cả 20 tin sang gửi lỗi, Owner và Admin nhận đúng một email trong tháng đó, kênh vẫn đang hoạt động

### Requirement: Yêu cầu duyệt trên Zalo
Tin yêu cầu duyệt gửi qua Zalo SHALL có mã việc, tóm tắt, hạn, cách trả lời bằng mã ngắn (`1 <mã>` đồng ý, `2 <mã>` từ chối) và link mở hộp duyệt web. Tin MUST chỉ gửi riêng cho người duyệt, không có nội dung hành động đầy đủ.

#### Scenario: Người quản lý nhận yêu cầu
- **WHEN** worker Chính thức có bot Zalo tạo `Approval` cần người quản lý chỉ ghép Zalo
- **THEN** người quản lý nhận tin riêng từ bot có mã việc, tóm tắt, hạn, hai cách trả lời và link hộp duyệt

### Requirement: Duyệt bằng mã ngắn trên Zalo
Người đã ghép Zalo với bot của worker nhắn riêng bot đó `2 <mã>` SHALL từ chối ngay, không bước xác nhận; `1 <mã>` MUST chỉ làm bot hỏi lại "Chắc chắn đồng ý? Việc này không lấy lại được." kèm mã xác nhận 3 số, và chỉ `1 <mã> <mã xác nhận>` đúng, còn hạn 5–10 phút mới đồng ý. Mã việc MUST chỉ tìm trong `Approval` đang chờ của worker sở hữu bot. Quyền duyệt MUST kiểm trong code lúc nhận lệnh; tin khớp mẫu lệnh MUST NOT tới mô hình. Câu kết quả MUST nêu mã và tóm tắt việc.

#### Scenario: Đồng ý có xác nhận
- **WHEN** người quản lý đã ghép Zalo nhắn `1 K7Q2` rồi nhắn đúng `1 K7Q2 <mã xác nhận>` bot vừa gửi
- **THEN** `Approval` K7Q2 được duyệt, ghi nơi duyệt là Zalo, bot trả "Đã đồng ý · K7Q2 — <worker> muốn <loại hành động>: <tóm tắt>"

#### Scenario: Từ chối một lần gõ
- **WHEN** người quản lý đã ghép Zalo nhắn `2 K7Q2`
- **THEN** `Approval` K7Q2 bị từ chối ngay, ghi nơi duyệt là Zalo, bot trả "Đã từ chối · K7Q2 — <worker> muốn <loại hành động>: <tóm tắt>"

#### Scenario: Chỉ nhắn một lần
- **WHEN** người quản lý nhắn `1 K7Q2` và không nhắn gì thêm
- **THEN** `Approval` vẫn chờ và không có `Task` mới

#### Scenario: Người không có quyền
- **WHEN** Nhân viên đã ghép Zalo, không thuộc nhóm người duyệt, nhắn `2 K7Q2`
- **THEN** bot trả "Bạn không có quyền duyệt việc này.", `Approval` vẫn chờ và có `AuditEvent`

#### Scenario: Người chưa ghép nhắn lệnh
- **WHEN** người chưa ghép Zalo nhắn `1 K7Q2` cho bot
- **THEN** người đó nhận hướng dẫn ghép tài khoản, `Approval` không đổi

#### Scenario: Mã của công ty khác
- **WHEN** người duyệt của công ty A nhắn bot Zalo công ty A mã của một `Approval` đang chờ ở công ty B
- **THEN** bot trả "Không tìm thấy việc chờ duyệt với mã này." và không có gì thay đổi

#### Scenario: Việc đã được xử lý
- **WHEN** người duyệt nhắn `2 K7Q2` sau khi việc đã được đồng ý trên web
- **THEN** bot trả "Việc này đã được xử lý" và `Approval` không đổi

### Requirement: Giới hạn sai mã xác nhận trên Zalo
Mỗi thành viên SHALL nhập sai mã xác nhận đồng ý tối đa 10 lần mỗi giờ trên mỗi bot Zalo; quá giới hạn, lệnh đồng ý có mã xác nhận MUST không được so mã cho tới khi số lần sai trong 60 phút gần nhất dưới 10, và mỗi lần bị chặn bot trả câu đã nhập sai quá nhiều lần. Giới hạn MUST giữ nguyên khi máy chủ khởi động lại hoặc chạy nhiều tiến trình.

#### Scenario: Sai mã xác nhận quá nhiều
- **WHEN** người quản lý nhắn sai mã xác nhận 10 lần trong một giờ, máy chủ khởi động lại, rồi nhắn mã xác nhận đúng
- **THEN** `Approval` vẫn chờ, bot trả câu đã nhập sai quá nhiều lần và mã không được so
