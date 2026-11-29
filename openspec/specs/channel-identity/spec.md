# channel-identity Specification

## Purpose
Ghép tài khoản app chat (Telegram, sau này Zalo) của một người với thành viên công ty bằng mã một lần, để worker biết ai đang giao việc và kiểm quyền trong code.

## Requirements

### Requirement: Người chưa ghép nhận mã ghép
Người chưa ghép tài khoản nhắn bot 1:1 SHALL nhận một mã ghép 8 ký tự, hết hạn sau 10 phút, cùng hướng dẫn nhập mã trên web. Tin đó MUST NOT tạo `Task`, không gọi mô hình và nội dung tin MUST NOT được lưu. Nhắn lại khi mã còn hạn MUST nhận lại hướng dẫn với mã đó; mỗi người MUST có tối đa 5 mã mỗi giờ. Bot MUST trả lời một người chưa ghép tối đa một lần mỗi 30 giây; tin trong khoảng đó không được trả lời (0.2 #163).

#### Scenario: Người lạ nhắn bot lần đầu
- **WHEN** người chưa ghép tài khoản nhắn "báo giá giúp tôi" cho bot 1:1
- **THEN** bot trả mã ghép và hướng dẫn, không có `Task`, không có `CostEntry`, nội dung "báo giá giúp tôi" không được lưu

#### Scenario: Nhắn liên tục
- **WHEN** người chưa ghép nhắn bot 10 lần trong một giờ, cách nhau hơn 30 giây
- **THEN** có tối đa 5 mã được sinh, các lần sau chỉ nhận hướng dẫn kèm mã đang còn hạn

#### Scenario: Nhắn dồn dập
- **WHEN** người chưa ghép nhắn bot 50 tin trong 30 giây
- **THEN** bot trả lời đúng một lần và có tối đa một mã

### Requirement: Nhập mã trên web
Thành viên đang hoạt động đã đăng nhập SHALL nhập mã ghép trên web. Trước khi ghép, web MUST hiện tên và username Telegram của tài khoản sắp ghép để người dùng xác nhận. Ghép xong, bot MUST gửi tin xác nhận tới tài khoản Telegram đó kèm tên thành viên. Mã MUST chỉ dùng một lần.

#### Scenario: Ghép thành công
- **WHEN** Nhân viên nhập đúng mã còn hạn và xác nhận tên Telegram
- **THEN** có `ChannelIdentity` nối tài khoản Telegram với Nhân viên, bot nhắn xác nhận trên Telegram và có `AuditEvent`

#### Scenario: Mã hết hạn hoặc đã dùng
- **WHEN** thành viên nhập mã quá 10 phút hoặc mã đã dùng
- **THEN** API trả 400 với lỗi "mã không đúng hoặc đã hết hạn" và không ghép gì

#### Scenario: Thử mã liên tục
- **WHEN** một thành viên nhập sai mã 10 lần trong một giờ
- **THEN** lần thứ 11 trong giờ đó trả 429, kể cả khi mã đúng

### Requirement: Mã ghép chỉ dùng trong công ty của bot
Mã ghép SHALL chỉ dùng được bởi thành viên của công ty sở hữu bot đã sinh mã. Ghép xong, tài khoản Telegram dùng được với mọi bot worker của công ty đó, không với công ty khác.

#### Scenario: Thành viên công ty khác nhập mã
- **WHEN** thành viên công ty B nhập mã do bot của công ty A sinh ra
- **THEN** API trả 400 "mã không đúng hoặc đã hết hạn" như mã không tồn tại

#### Scenario: Cùng tài khoản Telegram ở công ty khác
- **WHEN** tài khoản Telegram đã ghép ở công ty A nhắn bot của công ty B
- **THEN** bot công ty B coi người đó là chưa ghép và gửi mã ghép mới

### Requirement: Mỗi người một tài khoản mỗi kênh
Trong một công ty, mỗi thành viên SHALL có tối đa một tài khoản đã ghép trên mỗi kênh và mỗi tài khoản chat ghép với tối đa một thành viên. Ghép tài khoản mới MUST thay tài khoản cũ của thành viên đó.

#### Scenario: Ghép tài khoản đã thuộc người khác
- **WHEN** thành viên nhập mã của tài khoản Telegram đang ghép với một thành viên khác cùng công ty
- **THEN** API trả 409 và hai bản ghép hiện có giữ nguyên

### Requirement: Xem và gỡ tài khoản đã ghép
Thành viên SHALL xem và gỡ được tài khoản chat đã ghép của mình; Owner và Admin SHALL gỡ được tài khoản đã ghép của thành viên công ty mình. Thành viên bị khoá MUST bị coi như chưa ghép.

#### Scenario: Tự gỡ
- **WHEN** Nhân viên gỡ tài khoản Telegram đã ghép của mình
- **THEN** tin tiếp theo từ tài khoản đó nhận mã ghép mới, không có `Task`

#### Scenario: Thành viên bị khoá
- **WHEN** thành viên bị khoá nhắn bot từ tài khoản đã ghép
- **THEN** không có `Task` và bot trả câu chưa được giao việc

#### Scenario: Xem tài khoản người khác
- **WHEN** Nhân viên gọi API xem tài khoản đã ghép của thành viên khác
- **THEN** API trả 403

#### Scenario: Gỡ tài khoản ở công ty khác
- **WHEN** Admin công ty A gỡ tài khoản đã ghép theo id một bản ghép của công ty B
- **THEN** API trả 404
