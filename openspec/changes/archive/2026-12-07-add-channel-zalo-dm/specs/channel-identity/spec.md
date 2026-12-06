## ADDED Requirements

### Requirement: Ghép tài khoản Zalo
Tài khoản Zalo SHALL được ghép với thành viên **theo từng bot Zalo** (Zalo cấp id người dùng khác nhau cho mỗi bot), bằng mã ghép do chính bot đó sinh ra, theo luật mã của Telegram (8 ký tự, 10 phút, một lần, chỉ trong công ty của bot). Bản ghép với một bot MUST NOT dùng cho bot Zalo khác và MUST còn nguyên khi bot bị gỡ rồi gắn lại. Trước khi ghép, web MUST hiện tên hiển thị Zalo để xác nhận; ghép xong bot MUST nhắn xác nhận kèm tên thành viên. Ghép Zalo MUST NOT đổi bản ghép Telegram.

#### Scenario: Ghép Zalo thành công
- **WHEN** Nhân viên đã ghép Telegram nhập đúng mã do bot Zalo sinh ra và xác nhận tên Zalo
- **THEN** có `ChannelIdentity` Zalo nối Nhân viên với bot đó, bản ghép Telegram giữ nguyên, bot Zalo nhắn xác nhận và có `AuditEvent`

#### Scenario: Người lạ nhắn bot Zalo
- **WHEN** người chưa ghép Zalo nhắn "báo giá giúp tôi" cho bot Zalo
- **THEN** bot trả mã ghép và hướng dẫn, không có `Task`, nội dung "báo giá giúp tôi" không được lưu

#### Scenario: Nhắn bot Zalo của worker khác
- **WHEN** Nhân viên đã ghép Zalo với bot của worker A nhắn bot Zalo của worker B cùng công ty
- **THEN** bot của worker B gửi mã ghép mới, không có `Task`; ghép xong với bot B thì bản ghép với bot A vẫn giữ nguyên

#### Scenario: Gắn lại cùng bot Zalo
- **WHEN** Admin gỡ bot Zalo của worker rồi gắn lại đúng bot đó, và Trưởng phòng đã ghép với bot trước khi gỡ nhắn bot
- **THEN** Trưởng phòng được nhận ra ngay, không nhận mã ghép mới, và yêu cầu duyệt của worker vẫn tới Trưởng phòng qua Zalo

#### Scenario: Mã Zalo nhập ở công ty khác
- **WHEN** thành viên công ty B nhập mã do bot Zalo của công ty A sinh ra
- **THEN** API trả 400 "mã không đúng hoặc đã hết hạn" như mã không tồn tại

#### Scenario: Cùng tài khoản Zalo ở công ty khác
- **WHEN** tài khoản Zalo đã ghép ở công ty A nhắn bot Zalo của công ty B
- **THEN** bot công ty B coi người đó là chưa ghép và gửi mã ghép mới

## MODIFIED Requirements

### Requirement: Mỗi người một tài khoản mỗi kênh
Trong một công ty, mỗi thành viên SHALL có tối đa một tài khoản đã ghép trên mỗi kênh và mỗi tài khoản chat ghép với tối đa một thành viên. Với Zalo, giới hạn này tính **trên mỗi bot Zalo**: một thành viên có tối đa một bản ghép với mỗi bot và một tài khoản Zalo của một bot ghép với tối đa một thành viên. Ghép tài khoản mới MUST thay tài khoản cũ của thành viên đó trên cùng kênh (Zalo: cùng bot).

#### Scenario: Ghép tài khoản đã thuộc người khác
- **WHEN** thành viên nhập mã của tài khoản Telegram đang ghép với một thành viên khác cùng công ty
- **THEN** API trả 409 và hai bản ghép hiện có giữ nguyên

#### Scenario: Ghép lại Zalo với cùng bot
- **WHEN** thành viên đã ghép Zalo với bot của worker A ghép một tài khoản Zalo khác với cùng bot đó
- **THEN** bản ghép cũ với bot của worker A bị thay, các bản ghép với bot Zalo khác của thành viên giữ nguyên
