# approval-inbox Specification

## Purpose
Hộp duyệt việc trên web và cách một yêu cầu duyệt tới người duyệt (Telegram, thẻ trong web chat, email), để người duyệt quyết ở nơi tiện nhất mà mọi nơi luôn khớp nhau.

## Requirements

### Requirement: Ba danh sách của hộp duyệt
Trang `/approvals` SHALL có ba danh sách: **Chờ tôi duyệt** (việc đang chờ mà người xem thuộc nhóm người duyệt chưa quyết), **Việc tôi giao đang chờ** (việc người xem giao đang chờ người khác) và **Đã xử lý** (việc người xem đã quyết hoặc đã giao, đã kết thúc). Mỗi dòng có worker, người giao việc, tóm tắt hành động, mã việc và thời gian còn lại. Danh sách MUST chỉ có `Approval` của công ty người xem.

#### Scenario: Người duyệt mở hộp duyệt
- **WHEN** người quản lý có 3 `Approval` đang chờ mình mở `/approvals`
- **THEN** danh sách Chờ tôi duyệt có 3 dòng, việc gần hết hạn nhất ở trên

#### Scenario: Không có việc chờ
- **WHEN** người không có việc chờ nào mở `/approvals`
- **THEN** trang hiện trạng thái trống "Không có việc nào chờ bạn duyệt"

#### Scenario: Công ty khác
- **WHEN** người công ty A gọi API danh sách hộp duyệt
- **THEN** không có `Approval` nào của công ty B trong kết quả

### Requirement: Chi tiết việc chờ duyệt
Trang chi tiết SHALL hiện: vì sao cần duyệt (câu của các quy tắc khớp, hoặc "đang thử việc"), việc được giao (tin của người giao việc), đúng nội dung worker định làm, hạn duyệt (thanh 72 giờ có vạch 24 giờ) và lịch sử. Người không có quyền duyệt MUST thấy câu "Bạn không có quyền duyệt việc này." và không có nút.

#### Scenario: Người giao việc xem
- **WHEN** người giao việc không có quyền duyệt mở chi tiết
- **THEN** trang không có nút Đồng ý, Từ chối, Sửa và có câu không có quyền duyệt

#### Scenario: Đã quyết ở nơi khác
- **WHEN** người duyệt đang mở chi tiết thì việc được duyệt trên Telegram
- **THEN** trong vòng 30 giây trang bỏ các nút và ghi "Bạn đã đồng ý trên Telegram lúc …"

### Requirement: Nút duyệt trên web
Người có quyền SHALL có nút Từ chối, Sửa, Đồng ý. Đồng ý MUST nói rõ việc không lấy lại được. Từ chối mở hộp thoại lý do không bắt buộc. Sửa cho sửa các trường nội dung mà hành động cho phép, hiện số chỗ đã sửa, "Bỏ sửa" và "Đồng ý bản đã sửa".

#### Scenario: Từ chối trên web
- **WHEN** người quản lý bấm Từ chối, để trống lý do và xác nhận
- **THEN** việc chuyển sang Đã xử lý với kết quả Từ chối

### Requirement: Số việc chờ ở thanh bên
Mục "Hộp duyệt việc" ở thanh bên SHALL hiện số việc Chờ tôi duyệt của người xem khi số đó lớn hơn 0.

#### Scenario: Có việc chờ
- **WHEN** người quản lý có 3 việc chờ duyệt
- **THEN** mục Hộp duyệt việc hiện số 3

### Requirement: Báo người duyệt
Khi có `Approval`, mỗi người trong nhóm người duyệt SHALL được báo một lần, qua kênh đầu tiên dùng được theo thứ tự: Telegram (có nút), Zalo (trả lời bằng mã ngắn), email. Kênh chat chỉ dùng được khi người đó đã ghép kênh đó (Zalo: với chính bot đó), worker Chính thức có bot kênh đó đang hoạt động và tin gửi được; tin nhắn riêng với bot của worker. Email MUST chỉ có worker, loại hành động, mã việc và link hộp duyệt, không có nội dung hành động. Nút duyệt và lệnh duyệt MUST NOT gửi vào nhóm chat.

#### Scenario: Người duyệt đã ghép Telegram
- **WHEN** worker Chính thức có bot Telegram tạo `Approval` cần người quản lý đã ghép Telegram
- **THEN** người quản lý nhận tin riêng từ bot có mã việc, tóm tắt, hạn và ba nút Đồng ý, Từ chối, Xem đủ / sửa trên web

#### Scenario: Worker Thử việc
- **WHEN** worker Thử việc tạo `Approval` (không làm việc trên Telegram, #146)
- **THEN** người quản lý nhận email có link hộp duyệt, không có tin Telegram

#### Scenario: Bot không nhắn được người duyệt
- **WHEN** Telegram từ chối tin vì người duyệt chưa từng nhắn bot
- **THEN** người duyệt nhận email thay thế và lời nhắc 24 giờ cũng đi qua email

#### Scenario: Việc giao trong nhóm
- **WHEN** việc giao trong nhóm Telegram cần duyệt
- **THEN** nhóm chỉ nhận câu "Việc này cần … duyệt" không có nội dung hành động, nút chỉ đi riêng cho người duyệt

#### Scenario: Người duyệt chỉ ghép Zalo
- **WHEN** worker Chính thức có bot Telegram và bot Zalo tạo `Approval` cần người quản lý chỉ ghép Zalo với bot Zalo của worker đó
- **THEN** người quản lý nhận tin riêng từ bot Zalo có mã việc và cách trả lời bằng mã ngắn, không có email

#### Scenario: Người duyệt ghép cả hai kênh
- **WHEN** worker Chính thức có cả bot Telegram và bot Zalo tạo `Approval` cần người quản lý đã ghép Telegram và đã ghép Zalo với bot Zalo của worker đó
- **THEN** người quản lý chỉ nhận tin Telegram có nút, không nhận tin Zalo

#### Scenario: Zalo không gửi được
- **WHEN** Zalo từ chối tin yêu cầu duyệt gửi người quản lý chỉ ghép Zalo với bot của worker
- **THEN** người quản lý nhận email thay thế và lời nhắc 24 giờ cũng đi qua email

#### Scenario: Người duyệt ghép Zalo với bot khác
- **WHEN** worker Chính thức có bot Zalo tạo `Approval` cần người quản lý chỉ ghép Zalo với bot Zalo của một worker khác
- **THEN** người quản lý nhận email, không có tin Zalo

### Requirement: Xác nhận đồng ý trên Telegram
Bấm `✅ Đồng ý` trên Telegram SHALL chỉ sửa chính tin đó thành "Chắc chắn đồng ý? Việc này không lấy lại được." với hai nút `Gửi` và `Thôi`, không gửi tin mới và không quyết gì. Chỉ lần bấm `Gửi` MUST quyết Đồng ý (kiểm quyền và lần bấm đầu thắng lúc đó); `Thôi` MUST trả tin về như cũ với ba nút. Bước xác nhận không lưu gì. `❌ Từ chối` vẫn quyết ngay một chạm.

#### Scenario: Bấm Đồng ý
- **WHEN** người quản lý bấm `✅ Đồng ý` trên tin yêu cầu duyệt
- **THEN** tin đổi thành câu xác nhận với nút `Gửi` và `Thôi`, `Approval` vẫn chờ và hành động chưa chạy

#### Scenario: Bấm Gửi
- **WHEN** người quản lý bấm `Gửi` trên tin xác nhận
- **THEN** `Approval` được duyệt và tin đổi thành "Đã đồng ý · <mã>" không còn nút

#### Scenario: Bấm Thôi
- **WHEN** người quản lý bấm `Thôi` trên tin xác nhận
- **THEN** tin trở về nội dung yêu cầu duyệt với ba nút, `Approval` không đổi

#### Scenario: Đã quyết ở nơi khác trong lúc xác nhận
- **WHEN** người quản lý bấm `Gửi` sau khi việc đã được quyết trên web
- **THEN** bot trả "Việc này đã được xử lý" và hành động không chạy thêm lần nào

### Requirement: Mọi nơi tự cập nhật sau khi quyết
Khi `Approval` được quyết, hết hạn hoặc bị huỷ, tin Telegram có nút đã gửi SHALL được sửa thành kết quả và bỏ nút; thẻ duyệt trong web chat MUST bỏ nút và hiện kết quả.

#### Scenario: Duyệt trên web
- **WHEN** người quản lý Đồng ý trên web một việc đã gửi nút qua Telegram
- **THEN** tin Telegram đó được sửa thành "Đã đồng ý · K7Q2 …" và không còn nút
