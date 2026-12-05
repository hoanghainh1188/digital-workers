# approvals Specification

## Purpose
Vòng đời `Approval` — yêu cầu duyệt cho một hành động rủi ro của worker: tạo khi worker dừng trước hành động, duyệt / từ chối / sửa, thực hiện đúng nội dung đã duyệt, nhắc và huỷ khi quá hạn.

## Requirements

### Requirement: Không thực hiện trước khi duyệt
Khi một hành động cần duyệt, hệ thống SHALL tạo `Approval` chứa đúng tham số sẽ thực hiện, chuyển `Task` sang Chờ duyệt và MUST NOT thực hiện hành động cho tới khi `Approval` được duyệt (FR-04-04). Tham số không hợp lệ với hành động MUST trả lỗi cho mô hình, không tạo `Approval`.

#### Scenario: Hành động có quy tắc
- **WHEN** worker Chính thức gọi "Gửi tin thử ra ngoài" tới `minhphat.dl@gmail.com` và quy tắc Bắt buộc khớp
- **THEN** có `Approval` đang chờ, `Task` ở Chờ duyệt, không có gì được gửi và người giao việc nhận câu "Việc này cần … duyệt. … làm tiếp khi được duyệt."

#### Scenario: Tham số sai
- **WHEN** mô hình gọi "Gửi tin thử ra ngoài" với người nhận không phải địa chỉ email
- **THEN** không có `Approval`, mô hình nhận lỗi tham số và lần gọi tính là một bước

#### Scenario: Công ty khác
- **WHEN** người công ty B gọi API đọc `Approval` của công ty A bằng id
- **THEN** API trả 404 như không tồn tại

### Requirement: Không tạo Approval trùng
Khi worker gọi một hành động trùng (cùng worker, cùng người giao việc, cùng hành động, cùng tham số sau chuẩn hoá) với một `Approval` còn đang chờ, đã duyệt hoặc đang thực hiện, hệ thống SHALL không tạo `Approval` mới và không thực hiện gì; mô hình MUST nhận kết quả "việc này đã có yêu cầu duyệt <mã>". Mỗi `Task` SHALL đưa cho mô hình danh sách việc đang chờ duyệt của cùng cuộc trò chuyện (mã, tóm tắt) dưới dạng dữ liệu.

#### Scenario: Nhắc lại việc đang chờ
- **WHEN** người giao việc nhắn "gửi lại báo giá cho anh Phát nhé" khi `Approval` gửi báo giá đó còn đang chờ, và mô hình gọi lại "Gửi tin thử ra ngoài" cùng tham số
- **THEN** chỉ có một `Approval`, không có gì được gửi và mô hình nhận kết quả đã có yêu cầu duyệt kèm mã

#### Scenario: Mô hình biết việc đang chờ
- **WHEN** một `Task` mới bắt đầu trong cuộc trò chuyện có `Approval` đang chờ
- **THEN** ngữ cảnh của mô hình có mã và tóm tắt việc đang chờ, bọc là dữ liệu

#### Scenario: Tham số khác
- **WHEN** mô hình gọi "Gửi tin thử ra ngoài" tới cùng người nhận nhưng nội dung khác khi `Approval` trước còn chờ
- **THEN** có `Approval` mới riêng

### Requirement: Mã việc ngắn
Mỗi `Approval` SHALL có một mã 4 ký tự (chữ in hoa và số, không có ký tự dễ nhầm `0 O 1 I`) duy nhất trong các `Approval` đang chờ của công ty, hiển thị ở mọi nơi duyệt.

#### Scenario: Hai việc chờ cùng lúc
- **WHEN** công ty có hai `Approval` đang chờ
- **THEN** hai mã khác nhau và không có ký tự `0 O 1 I`

### Requirement: Người được xem Approval
Chi tiết `Approval` (nội dung hành động) SHALL chỉ hiện cho người thuộc một nhóm người duyệt của nó, người giao việc và người đã quyết. Người khác trong công ty, kể cả Owner và Admin không thuộc các nhóm đó, MUST nhận 404.

#### Scenario: Người giao việc xem
- **WHEN** Nhân viên giao việc mở `Approval` đang chờ người quản lý duyệt
- **THEN** API trả nội dung hành động và cho biết người đó không có quyền duyệt

#### Scenario: Owner không liên quan
- **WHEN** Owner không thuộc nhóm người duyệt, không giao việc, mở `Approval` đó
- **THEN** API trả 404

### Requirement: Quyền duyệt kiểm tra lúc bấm
Mỗi lần Đồng ý hay Từ chối SHALL kiểm tra trong code, theo dữ liệu lúc bấm, người bấm thuộc một nhóm người duyệt chưa quyết của `Approval`. Người không có quyền MUST bị từ chối (web: 403; Telegram: "Bạn không có quyền duyệt việc này."), `Approval` không đổi và có `AuditEvent`. Người duyệt đồng thời là người giao việc vẫn MUST bấm duyệt.

#### Scenario: Người không có quyền bấm trên web
- **WHEN** Nhân viên giao việc gọi API Đồng ý `Approval` chỉ cần người quản lý duyệt
- **THEN** API trả 403, `Approval` vẫn chờ, hành động không chạy và có `AuditEvent` truy cập bị từ chối

#### Scenario: Người quản lý đổi trong lúc chờ
- **WHEN** worker đổi người quản lý từ Lan sang Việt khi `Approval` cần người quản lý đang chờ
- **THEN** Việt bấm Đồng ý được, Lan bấm thì bị từ chối

#### Scenario: Tự giao tự duyệt
- **WHEN** người quản lý tự giao việc cho worker và việc cần người quản lý duyệt
- **THEN** `Approval` vẫn được tạo và chờ người đó bấm Đồng ý

### Requirement: Lần bấm đầu thắng
Mỗi nhóm người duyệt SHALL chỉ được quyết một lần. Khi hai lần bấm cùng lúc (web, Telegram, thẻ web chat), chỉ lần đầu được ghi; lần sau MUST nhận "Việc này đã được xử lý" và không có gì thay đổi. Từ chối của bất kỳ nhóm nào MUST làm `Approval` bị từ chối.

#### Scenario: Bấm ở hai nơi
- **WHEN** người quản lý bấm Đồng ý trên Telegram rồi bấm Từ chối trên web
- **THEN** `Approval` được duyệt, lần bấm trên web nhận 409 "Việc này đã được xử lý" và hành động chạy đúng một lần

#### Scenario: Một nhóm từ chối
- **WHEN** `Approval` cần người quản lý và Owner hoặc Admin, người quản lý đã đồng ý rồi Admin từ chối
- **THEN** `Approval` bị từ chối và hành động không chạy

### Requirement: Từ chối kèm lý do không bắt buộc
Người duyệt SHALL từ chối được với lý do không bắt buộc, tối đa 500 ký tự. Khi bị từ chối, `Task` MUST sang Đã huỷ và người giao việc nhận câu "… từ chối" kèm lý do nếu có.

#### Scenario: Từ chối có lý do
- **WHEN** người quản lý từ chối với lý do "Đã gọi điện rồi"
- **THEN** `Task` Đã huỷ, người giao việc nhận "Nguyễn Thị Lan từ chối: "Đã gọi điện rồi"." và có `AuditEvent` từ chối không chứa lý do

#### Scenario: Từ chối không lý do
- **WHEN** người quản lý từ chối mà không nhập lý do
- **THEN** `Approval` bị từ chối bình thường

### Requirement: Sửa trước khi duyệt
Người duyệt SHALL sửa được nội dung hành động trên web trước khi Đồng ý, **chỉ khi chưa nhóm người duyệt nào đồng ý** `Approval` đó; sau khi một nhóm đã đồng ý, Sửa MUST bị từ chối (409) để không thực hiện một bản mà nhóm đó chưa thấy. Hệ thống MUST thực hiện đúng bản đã sửa, lưu cả bản của worker và bản đã sửa, và đánh giá lại quy tắc trên bản đã sửa; bản sửa cần nhóm người duyệt mà người sửa không thuộc thì MUST bị từ chối (409) và `Approval` không đổi.

#### Scenario: Sửa giá rồi đồng ý
- **WHEN** người quản lý sửa nội dung tin từ 285.000đ thành 275.000đ rồi Đồng ý
- **THEN** tin được gửi với 275.000đ và lịch sử còn cả hai bản

#### Scenario: Sửa sau khi một nhóm đã đồng ý
- **WHEN** `Approval` cần người quản lý và Owner hoặc Admin, người quản lý đã đồng ý bản của worker, rồi Admin gửi bản sửa kèm Đồng ý
- **THEN** API trả 409 cho biết đã có người đồng ý bản hiện tại, `Approval` vẫn chờ Owner hoặc Admin với bản của worker

#### Scenario: Bản sửa vượt ngưỡng
- **WHEN** người quản lý (không phải Owner, Admin) sửa số tiền lên trên ngưỡng của quy tắc "Owner hoặc Admin"
- **THEN** API trả 409 cho biết bản sửa cần Owner hoặc Admin duyệt, `Approval` vẫn chờ

### Requirement: Thực hiện sau khi duyệt
Khi `Approval` đủ đồng ý, hệ thống SHALL thực hiện đúng một lần nội dung đã duyệt mà không gọi lại mô hình, kiểm lại trước khi làm rằng worker vẫn Thử việc hoặc Chính thức và, với hành động connector, worker vẫn có `WorkerGrant` đủ mức trên đúng file và kết nối còn hoạt động; rồi chuyển `Task` sang Xong và báo người giao việc bằng câu cố định. Thực hiện lỗi MUST chuyển `Task` sang Lỗi, báo người giao việc và MUST NOT tự thực hiện lại.

#### Scenario: Duyệt xong
- **WHEN** người quản lý Đồng ý `Approval` gửi tin thử
- **THEN** hành động chạy một lần, `Task` Xong, người giao việc nhận "Nguyễn Thị Lan đã đồng ý. Đã gửi …" và không có `CostEntry` mới

#### Scenario: Thực hiện lỗi
- **WHEN** hành động đã duyệt báo lỗi khi thực hiện
- **THEN** `Task` Lỗi, người giao việc nhận câu báo lỗi và hành động không được thực hiện lại

#### Scenario: Quyền bị thu hồi trước khi duyệt xong
- **WHEN** `Approval` ghi Sheets được đồng ý sau khi Admin hạ quyền của worker trên file đó xuống `read`
- **THEN** không có gì được ghi, `Approval` Lỗi, `Task` Lỗi với lý do lỗi quyền và người giao việc nhận câu báo lỗi quyền

#### Scenario: Kết nối bị gỡ trước khi duyệt xong
- **WHEN** `Approval` ghi Sheets được đồng ý sau khi Owner gỡ kết nối Google Sheets
- **THEN** không có gì được ghi và `Task` Lỗi với lý do lỗi quyền

### Requirement: Nhắc sau 24 giờ
`Approval` chưa đủ đồng ý sau 24 giờ SHALL được nhắc lại **một lần** cho các nhóm người duyệt chưa quyết, qua đúng đường đã báo lần đầu. Giờ tính theo đồng hồ cơ sở dữ liệu; hạn 24 / 72 giờ cố định cho mọi worker.

#### Scenario: Quá 24 giờ
- **WHEN** `Approval` tạo lúc 09:14 hôm qua chưa ai bấm và đồng hồ qua 09:14 hôm nay
- **THEN** người duyệt nhận đúng một lời nhắc và hộp duyệt ghi "Đã chờ hơn 24 giờ"

### Requirement: Huỷ sau 72 giờ
`Approval` chưa đủ đồng ý sau 72 giờ SHALL hết hạn: hành động MUST NOT chạy, `Task` sang Đã huỷ, người giao việc và người duyệt chưa quyết được báo "Quá 72 giờ không ai duyệt, việc đã hủy." Bấm sau khi hết hạn MUST nhận "Việc này đã được xử lý".

#### Scenario: Quá 72 giờ
- **WHEN** `Approval` chưa ai bấm sau 72 giờ
- **THEN** `Approval` hết hạn, `Task` Đã huỷ, người giao việc nhận câu báo đã hủy và hành động không chạy

#### Scenario: Bấm sau khi hết hạn
- **WHEN** người quản lý bấm Đồng ý trên Telegram sau khi `Approval` hết hạn
- **THEN** bot trả "Việc này đã được xử lý" và hành động không chạy

### Requirement: Worker ngừng làm việc khi đang chờ duyệt
Khi worker chuyển sang Tạm nghỉ hoặc Nghỉ việc, mọi `Approval` đang chờ của worker SHALL bị huỷ, `Task` của chúng sang Đã huỷ và người giao việc được báo. Worker lên Chính thức khi `Approval` đang chờ MUST NOT đổi nhóm người duyệt của `Approval` đó.

#### Scenario: Tạm nghỉ khi đang chờ
- **WHEN** worker có `Approval` đang chờ bị cho Tạm nghỉ
- **THEN** `Approval` bị huỷ, `Task` Đã huỷ, người giao việc nhận "… đang tạm nghỉ" và bấm Đồng ý sau đó nhận "Việc này đã được xử lý"

### Requirement: Nhật ký duyệt
Mỗi lần tạo, đồng ý, sửa, từ chối, nhắc, hết hạn và huỷ `Approval` SHALL ghi `AuditEvent` có người thực hiện (hoặc hệ thống), nơi bấm (web, Telegram, web chat) và id `Approval`. `AuditEvent` MUST NOT chứa nội dung hành động hay lý do từ chối (FR-08-04).

#### Scenario: Đồng ý trên Telegram
- **WHEN** người quản lý bấm Đồng ý trên Telegram
- **THEN** có `AuditEvent` đồng ý với người đó, nơi bấm Telegram, id `Approval`, không có nội dung tin

### Requirement: Giữ nội dung Approval
Nội dung hành động (bản của worker và bản đã sửa) và lý do từ chối SHALL bị xoá sau 90 ngày như nội dung tin nhắn (#019); trạng thái, mã, người quyết, nơi bấm và thời điểm MUST được giữ như log việc.

#### Scenario: Approval cũ
- **WHEN** `Approval` đã quyết hơn 90 ngày bị dọn
- **THEN** `Approval` vẫn còn trạng thái, người quyết và thời điểm, không còn nội dung hành động

### Requirement: Hành động thử cho bản demo
Hệ thống SHALL có hành động "Gửi tin thử ra ngoài" (rủi ro cao, tham số: người nhận email, tiêu đề, nội dung, số tiền VNĐ không bắt buộc) chỉ khi bật cấu hình hành động thử. Hành động này MUST NOT gửi gì ra ngoài, chỉ ghi kết quả "đã gửi (thử)". Bật cấu hình này ở môi trường production MUST làm tiến trình không khởi động.

#### Scenario: Không bật cấu hình
- **WHEN** worker chạy `Task` khi cấu hình hành động thử tắt
- **THEN** danh sách tool không có "Gửi tin thử ra ngoài"

#### Scenario: Bật ở production
- **WHEN** runner khởi động ở production với cấu hình hành động thử bật
- **THEN** tiến trình dừng với lỗi cấu hình, không nhận việc
