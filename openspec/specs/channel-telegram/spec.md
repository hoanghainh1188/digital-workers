# channel-telegram Specification

## Purpose
Cho mỗi worker một bot Telegram riêng để làm việc trong chat 1:1 và nhóm đã đăng ký: gắn bot, nhận tin qua webhook, chỉ xử lý tin gửi cho worker, gửi câu trả lời đúng nơi.

## Requirements

### Requirement: Gắn bot cho worker
Owner và Admin SHALL gắn được một bot Telegram cho một worker chưa Nghỉ việc bằng cách dán token. Token MUST được kiểm tra với Telegram trước khi lưu; token sai, không phải bot hoặc kiểm tra không xong trong 10 giây MUST bị từ chối và không lưu gì. Mỗi worker có tối đa một bot Telegram đang gắn.

#### Scenario: Gắn bot thành công
- **WHEN** Admin dán token hợp lệ cho worker Chính thức chưa có bot Telegram
- **THEN** API trả tên và username của bot, kênh ở trạng thái đang hoạt động, webhook được đặt và có `AuditEvent` gắn bot

#### Scenario: Token sai
- **WHEN** Admin dán token mà Telegram trả lỗi không hợp lệ
- **THEN** API trả 400 với lỗi "token không hợp lệ" và không có kênh nào được lưu

#### Scenario: Không đủ quyền
- **WHEN** Trưởng phòng hoặc Nhân viên gọi API gắn bot cho worker
- **THEN** API trả 403 và không gọi Telegram

#### Scenario: Worker công ty khác
- **WHEN** Admin công ty A gắn bot cho id một worker của công ty B
- **THEN** API trả 404 như worker không tồn tại

### Requirement: Một bot chỉ thuộc một worker
Một bot Telegram SHALL chỉ gắn được cho một worker đang dùng nó trên toàn hệ thống. Lỗi trùng MUST NOT tiết lộ công ty hay worker đang dùng bot.

#### Scenario: Bot đã gắn ở công ty khác
- **WHEN** Admin công ty A dán token của bot đang gắn cho một worker công ty B
- **THEN** API trả 409 với lỗi "bot này đã được gắn cho một worker khác", không nêu công ty B

### Requirement: Token bot là bí mật
Token bot SHALL được mã hoá trước khi lưu. API MUST chỉ trả "đã cấu hình" cùng tên, username của bot; token và secret của webhook MUST NOT xuất hiện trong phản hồi API hay log.

#### Scenario: Xem kênh của worker
- **WHEN** Admin xem kênh Telegram của worker đã gắn bot
- **THEN** phản hồi có tên bot, username, trạng thái và "token đã cấu hình", không có token

### Requirement: Cảnh báo privacy mode
Khi gắn hoặc kiểm tra lại bot, hệ thống SHALL báo nếu bot chưa tắt privacy mode (không đọc được mọi tin trong nhóm), vì khi đó bot không thấy tin được mention trong nhóm. Đây là cảnh báo, không chặn việc gắn bot.

#### Scenario: Bot còn bật privacy mode
- **WHEN** Admin gắn bot mà Telegram báo bot không đọc được mọi tin nhóm
- **THEN** bot vẫn được gắn và phản hồi có cảnh báo hướng dẫn tắt privacy mode bằng BotFather

### Requirement: Gỡ bot
Owner và Admin SHALL gỡ được bot của worker. Gỡ bot MUST cho bot rời các nhóm của nó, xoá webhook phía Telegram, xoá token đã lưu và đưa kênh sang trạng thái đã gỡ; tin tới sau đó MUST NOT được xử lý.

#### Scenario: Gỡ bot
- **WHEN** Admin gỡ bot Telegram của worker
- **THEN** webhook bị xoá, token không còn trong DB, kênh ở trạng thái đã gỡ và có `AuditEvent` gỡ bot

#### Scenario: Telegram không trả lời khi gỡ
- **WHEN** Admin gỡ bot mà lệnh xoá webhook phía Telegram lỗi
- **THEN** token vẫn bị xoá, kênh vẫn sang đã gỡ và webhook tới sau đó bị từ chối

### Requirement: Webhook chỉ nhận từ đúng bot
Webhook của mỗi bot SHALL có URL riêng theo kênh và secret riêng. Yêu cầu tới kênh không tồn tại, đã gỡ hoặc sai secret MUST bị từ chối và không lưu gì. Công ty và worker của tin MUST lấy từ kênh, không từ nội dung update.

#### Scenario: Sai secret
- **WHEN** một yêu cầu gửi tới webhook của kênh với header secret sai hoặc thiếu
- **THEN** API trả 401, không có tin, không có `Task`

#### Scenario: Dò secret
- **WHEN** một địa chỉ IP gửi hơn 30 yêu cầu sai secret trong một phút tới webhook của một kênh
- **THEN** các yêu cầu sau trong phút đó nhận 429, còn update đúng secret của kênh vẫn được xử lý

#### Scenario: Nhóm đông nhiều tin
- **WHEN** một nhóm đã đăng ký có 300 tin trong một phút và một tin trong đó mention bot
- **THEN** mọi update đúng secret nhận 200 và tin mention bot có `Task`

#### Scenario: Update ghi công ty khác
- **WHEN** update hợp lệ của bot công ty A có nội dung chứa id công ty B
- **THEN** tin được xử lý trong công ty A

### Requirement: Không xử lý update trùng
Telegram gửi lại một update nhiều lần SHALL chỉ được xử lý một lần.

#### Scenario: Telegram gửi lại
- **WHEN** cùng một update tới webhook hai lần
- **THEN** chỉ có một tin được lưu, tối đa một `Task`, và lần hai vẫn trả 200

#### Scenario: Lỗi khi xử lý update
- **WHEN** xử lý một update bị lỗi giữa chừng (vd. DB mất kết nối)
- **THEN** webhook trả 5xx, không có gì được lưu kể cả dấu đã nhận, và khi Telegram gửi lại thì update được xử lý như lần đầu

### Requirement: Update lỗi không chặn bot
Một update xử lý lỗi SHALL được Telegram gửi lại; sau 5 lần lỗi, update đó MUST bị bỏ (trả 200, ghi log không nội dung) để các update sau của bot không phải chờ. Ký tự U+0000 trong văn bản, tên nhóm, tên người MUST bị bỏ, không làm update lỗi (0.2 #165).

#### Scenario: Tin có ký tự U+0000
- **WHEN** người đã ghép gửi tin "Báo\u0000 giá" cho bot
- **THEN** tin được lưu là "Báo giá" và xử lý bình thường

#### Scenario: Update lỗi mãi
- **WHEN** một update lỗi khi xử lý 5 lần liên tiếp
- **THEN** lần gửi thứ 6 nhận 200, update bị bỏ kèm log `telegram update dead_letter`, và update sau của bot được xử lý

### Requirement: Người giao việc trên Telegram
Tin 1:1 hay tin gửi cho worker trong nhóm SHALL chỉ tạo `Task` khi người gửi đã ghép tài khoản và có quyền giao việc cho worker như ở web chat. Người đã ghép mà không có quyền MUST nhận câu "Bạn chưa được giao việc cho …", không có `Task`.

#### Scenario: Trưởng phòng phòng mình
- **WHEN** Trưởng phòng đã ghép tài khoản nhắn 1:1 bot của worker Chính thức phòng mình
- **THEN** có `Task` mới nguồn Telegram và worker trả lời trong chat đó

#### Scenario: Nhân viên không được giao
- **WHEN** Nhân viên đã ghép tài khoản, không có tên trong danh sách được giao việc, nhắn bot
- **THEN** không có `Task` và bot trả câu chưa được giao việc

#### Scenario: Câu trả lời chưa cần duyệt
- **WHEN** worker Chính thức trả lời câu hỏi trên Telegram mà không gọi hành động nào
- **THEN** câu trả lời được gửi, không tạo `Approval`

#### Scenario: Việc cần duyệt
- **WHEN** worker Chính thức gọi hành động khớp quy tắc duyệt trong việc giao trên Telegram
- **THEN** người giao việc nhận câu "Việc này cần … duyệt" trong chat đó và hành động chưa chạy

### Requirement: Chỉ worker Chính thức làm việc trên Telegram
Worker Nháp và Thử việc SHALL không nhận việc trên Telegram (FR-02-03): người đã ghép nhắn bot nhận câu cố định "… đang thử việc, chỉ nhận việc qua web chat." (Nháp: "… chưa bắt đầu làm việc."). Worker Tạm nghỉ, Nghỉ việc trả câu cố định như web chat. Không có `Task`, không gọi mô hình.

#### Scenario: Worker Thử việc
- **WHEN** người có tên trong danh sách người được giao thử nhắn bot của worker Thử việc
- **THEN** không có `Task` và bot trả câu chỉ nhận việc qua web chat

### Requirement: Nhóm phải được đăng ký
Bot SHALL chỉ xử lý tin trong nhóm đã được Owner / Admin đăng ký cho bot đó. Khi bot bị thêm vào nhóm chưa đăng ký, hệ thống MUST ghi nhóm vào danh sách chờ, báo Owner và Admin của công ty, nói một câu trong nhóm rằng nhóm chưa được đăng ký, và MUST NOT xử lý tin nào trong nhóm, kể cả tin mention bot. Mỗi bot có tối đa 10 nhóm chờ; email báo gom tối đa một lần mỗi giờ mỗi công ty; nhóm chờ quá 7 ngày bị tự rời.

#### Scenario: Bị thêm vào nhóm chưa đăng ký
- **WHEN** một người thêm bot của worker vào nhóm "Kinh doanh miền Nam" chưa đăng ký
- **THEN** nhóm hiện trong danh sách chờ đăng ký, Owner và Admin nhận email báo, bot nói một câu trong nhóm và không có `Task`

#### Scenario: Bị thêm vào 20 nhóm lạ
- **WHEN** trong một ngày, người ngoài thêm bot của worker vào 20 nhóm chưa đăng ký
- **THEN** chỉ 10 nhóm đầu ở danh sách chờ; với 10 nhóm sau bot rời nhóm ngay, không email, không nói gì; Owner và Admin nhận tối đa một email mỗi giờ liệt kê các nhóm mới

#### Scenario: Nhóm chờ quá lâu
- **WHEN** một nhóm ở danh sách chờ quá 7 ngày mà chưa ai đăng ký hay từ chối
- **THEN** bot tự rời nhóm và nhóm sang đã rời

#### Scenario: Mention trong nhóm chưa đăng ký
- **WHEN** Trưởng phòng đã ghép tài khoản mention bot trong nhóm chưa đăng ký
- **THEN** không có tin được lưu, không có `Task` và bot không trả lời

#### Scenario: Danh sách nhóm của công ty khác
- **WHEN** Admin công ty A xem hay đăng ký nhóm theo id một nhóm của bot công ty B
- **THEN** API trả 404

### Requirement: Đăng ký hoặc từ chối nhóm
Owner và Admin SHALL đăng ký hoặc từ chối một nhóm trong danh sách chờ, và huỷ đăng ký nhóm đã đăng ký. Từ chối hoặc huỷ đăng ký MUST làm bot rời nhóm. Người khác MUST bị từ chối với 403.

#### Scenario: Đăng ký nhóm
- **WHEN** Admin đăng ký nhóm đang chờ
- **THEN** nhóm sang đã đăng ký, có `AuditEvent`, và tin mention bot sau đó trong nhóm được xử lý

#### Scenario: Từ chối nhóm
- **WHEN** Owner từ chối nhóm đang chờ
- **THEN** bot rời nhóm và nhóm sang đã từ chối

#### Scenario: Trưởng phòng đăng ký nhóm
- **WHEN** Trưởng phòng gọi API đăng ký nhóm
- **THEN** API trả 403 và nhóm vẫn chờ

### Requirement: Trong nhóm chỉ phản hồi khi được gọi
Trong nhóm đã đăng ký, bot SHALL chỉ xử lý tin mention bot, tin trả lời một tin của bot, hoặc lệnh gửi riêng cho bot. Tin khác MUST bị bỏ: không lưu nội dung, không `Task`, không trả lời.

#### Scenario: Không mention
- **WHEN** thành viên đã ghép tài khoản nhắn trong nhóm đã đăng ký mà không mention bot, không trả lời tin của bot
- **THEN** bot không phản hồi, không có tin được lưu và không có `Task`

#### Scenario: Trả lời tin của worker
- **WHEN** người có quyền giao việc trả lời một tin của bot trong nhóm đã đăng ký
- **THEN** tin được xử lý như được gọi và có `Task`

### Requirement: Người chưa ghép trong nhóm
Người chưa ghép tài khoản gọi bot trong nhóm đã đăng ký SHALL nhận một câu trong nhóm bảo nhắn riêng cho bot để ghép tài khoản. Mã ghép MUST NOT được gửi trong nhóm. Không có `Task`.

#### Scenario: Người lạ mention bot
- **WHEN** người chưa ghép mention bot trong nhóm đã đăng ký
- **THEN** bot trả lời trong nhóm câu "nhắn riêng cho bot để ghép tài khoản", không có mã, không có `Task`

### Requirement: Chỉ nhận tin văn bản
Ở change này bot SHALL chỉ xử lý tin văn bản. Ảnh, file, sticker, tin thoại gửi cho worker MUST nhận câu "chưa đọc được file, vui lòng gửi văn bản", không có `Task`. Tin đã sửa MUST bị bỏ qua.

#### Scenario: Gửi ảnh 1:1
- **WHEN** người đã ghép gửi một ảnh cho bot 1:1
- **THEN** bot trả câu chưa đọc được file và không có `Task`

### Requirement: Theo dõi việc gửi tin
Mỗi tin worker gửi lên Telegram SHALL có trạng thái gửi: chờ gửi, đã gửi hoặc gửi lỗi. Chỉ lỗi quá tải (429) và lỗi chắc chắn chưa tới Telegram (không kết nối được) SHALL được gửi lại. Lỗi khác — kể cả hết giờ chờ và lỗi 5xx, khi Telegram có thể đã nhận tin — MUST làm tin sang gửi lỗi, không gửi lại, để không có tin trùng (0.2 #164). Gửi lỗi MUST được ghi log (không nội dung), không chạy lại `Task`, không trừ credit thêm.

#### Scenario: Telegram từ chối gửi câu trả lời
- **WHEN** worker trả lời một người đã chặn bot và Telegram trả lỗi 403
- **THEN** tin sang gửi lỗi sau đúng một lần gửi, `Task` không chạy lại và có log lỗi gửi kèm id tin

#### Scenario: Telegram lỗi 5xx
- **WHEN** worker trả lời và Telegram trả lỗi 502
- **THEN** tin sang gửi lỗi sau đúng một lần gửi, người nhận không bao giờ nhận hai bản

#### Scenario: Gửi thành công
- **WHEN** worker trả lời và Telegram nhận tin
- **THEN** tin sang đã gửi và lưu id tin Telegram

#### Scenario: Bot vừa bị gỡ
- **WHEN** Admin gỡ bot trong lúc một `Task` của worker đang chạy
- **THEN** câu trả lời của `Task` đó không được gửi bằng bot đã gỡ và tin sang gửi lỗi

### Requirement: Token bị thu hồi
Khi Telegram báo token không còn hợp lệ lúc gửi tin, kênh SHALL sang trạng thái lỗi và Owner / Admin MUST nhận email báo một lần. Tin không gửi được MUST NOT làm `Task` chạy lại hay trừ credit thêm.

#### Scenario: Token bị đổi trong BotFather
- **WHEN** worker gửi câu trả lời mà Telegram trả lỗi 401
- **THEN** kênh sang lỗi, Admin nhận email, `Task` không chạy lại

### Requirement: Nút duyệt trên Telegram
Bot của worker SHALL nhận lần bấm nút trên tin yêu cầu duyệt nó đã gửi, và trên tin báo cáo sáng nó đã gửi vào đúng chat đó (kể cả `Approval` của worker khác cùng công ty), xác định người bấm qua tài khoản Telegram đã ghép trong công ty của bot và quyết như trên web (Đồng ý cần bước xác nhận, #192). Người chưa ghép, bị khoá hoặc không có quyền MUST nhận "Bạn không có quyền duyệt việc này." và `Approval` không đổi. Dữ liệu nút MUST chỉ chứa id `Approval` và lựa chọn.

#### Scenario: Người quản lý đồng ý
- **WHEN** người quản lý đã ghép bấm Đồng ý rồi bấm Gửi trên tin yêu cầu duyệt
- **THEN** `Approval` được duyệt, tin được sửa thành "Đã đồng ý · <mã>" không còn nút

#### Scenario: Người không có quyền bấm
- **WHEN** một tài khoản Telegram chưa ghép bấm Gửi trên tin được chuyển tiếp tới họ
- **THEN** bot trả "Bạn không có quyền duyệt việc này.", `Approval` vẫn chờ và có `AuditEvent`

#### Scenario: Nút của công ty khác
- **WHEN** dữ liệu nút mang id `Approval` của công ty khác với công ty của bot
- **THEN** bot trả "Bạn không có quyền duyệt việc này." và không có gì thay đổi

#### Scenario: Duyệt từ báo cáo sáng
- **WHEN** Owner bấm Đồng ý rồi Gửi cho việc của worker "Minh" trên tin báo cáo sáng do bot của worker "Huy" gửi
- **THEN** `Approval` của "Minh" được duyệt và chỉ phần việc đó trong tin báo cáo đổi thành "Đã đồng ý · <mã>"

#### Scenario: Nút việc worker khác ngoài báo cáo sáng
- **WHEN** bot của worker "Huy" nhận lần bấm mang id `Approval` của worker "Minh" trên một tin không phải báo cáo sáng bot đó gửi vào chat này
- **THEN** bot trả "Bạn không có quyền duyệt việc này.", `Approval` không đổi và có `AuditEvent`

#### Scenario: Người không có quyền trên báo cáo sáng
- **WHEN** người nhận báo cáo sáng đã mất quyền duyệt một việc (vd. bị đổi sang Nhân viên) rồi bấm Từ chối trên báo cáo
- **THEN** bot trả "Bạn không có quyền duyệt việc này." và `Approval` vẫn chờ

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
