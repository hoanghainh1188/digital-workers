## MODIFIED Requirements

### Requirement: Báo người duyệt
Khi có `Approval`, mỗi người trong nhóm người duyệt SHALL được báo một lần, theo thứ tự: qua Telegram (nhắn riêng với bot của worker, có nút) khi người đó đã ghép Telegram, worker Chính thức có bot Telegram đang hoạt động và tin gửi được; không thì qua Zalo (nhắn riêng với bot Zalo của worker, trả lời bằng mã ngắn) khi người đó đã ghép Zalo với chính bot đó, worker Chính thức có bot Zalo đang hoạt động và tin gửi được; không thì qua email. Email MUST chỉ có worker, loại hành động, mã việc và link hộp duyệt, không có nội dung hành động. Nút duyệt và lệnh duyệt MUST NOT gửi vào nhóm chat.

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
