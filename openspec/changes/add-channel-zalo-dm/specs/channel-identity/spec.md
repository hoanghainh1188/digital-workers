## ADDED Requirements

### Requirement: Ghép tài khoản Zalo
Tài khoản Zalo SHALL được ghép với thành viên bằng mã ghép do bot Zalo của worker sinh ra, theo đúng luật của Telegram (mã 8 ký tự, 10 phút, một lần, chỉ trong công ty của bot, tối đa một tài khoản Zalo mỗi thành viên mỗi công ty). Trước khi ghép, web MUST hiện tên hiển thị Zalo của tài khoản sắp ghép để người dùng xác nhận; ghép xong bot Zalo MUST nhắn xác nhận kèm tên thành viên. Ghép Zalo MUST NOT đổi tài khoản Telegram đã ghép của thành viên.

#### Scenario: Ghép Zalo thành công
- **WHEN** Nhân viên đã ghép Telegram nhập đúng mã do bot Zalo sinh ra và xác nhận tên Zalo
- **THEN** có `ChannelIdentity` Zalo nối với Nhân viên, bản ghép Telegram giữ nguyên, bot Zalo nhắn xác nhận và có `AuditEvent`

#### Scenario: Người lạ nhắn bot Zalo
- **WHEN** người chưa ghép Zalo nhắn "báo giá giúp tôi" cho bot Zalo
- **THEN** bot trả mã ghép và hướng dẫn, không có `Task`, nội dung "báo giá giúp tôi" không được lưu

#### Scenario: Mã Zalo nhập ở công ty khác
- **WHEN** thành viên công ty B nhập mã do bot Zalo của công ty A sinh ra
- **THEN** API trả 400 "mã không đúng hoặc đã hết hạn" như mã không tồn tại

#### Scenario: Cùng tài khoản Zalo ở công ty khác
- **WHEN** tài khoản Zalo đã ghép ở công ty A nhắn bot Zalo của công ty B
- **THEN** bot công ty B coi người đó là chưa ghép và gửi mã ghép mới
