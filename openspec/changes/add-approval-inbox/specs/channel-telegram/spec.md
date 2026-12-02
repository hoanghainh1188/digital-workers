# Spec Delta

## MODIFIED Requirements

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

## ADDED Requirements

### Requirement: Nút duyệt trên Telegram
Bot của worker SHALL nhận lần bấm nút Đồng ý / Từ chối trên tin yêu cầu duyệt nó đã gửi, xác định người bấm qua tài khoản Telegram đã ghép trong công ty của bot và quyết như trên web. Lần bấm từ tài khoản chưa ghép, thành viên bị khoá hoặc người không có quyền MUST nhận "Bạn không có quyền duyệt việc này." và `Approval` không đổi. Dữ liệu nút MUST chỉ chứa id `Approval` và lựa chọn, không chứa nội dung. Từ chối trên Telegram không có lý do.

#### Scenario: Người quản lý đồng ý
- **WHEN** người quản lý đã ghép bấm Đồng ý trên tin yêu cầu duyệt
- **THEN** `Approval` được duyệt, tin được sửa thành "Đã đồng ý · <mã>" không còn nút

#### Scenario: Người không có quyền bấm
- **WHEN** một tài khoản Telegram chưa ghép bấm Đồng ý trên tin được chuyển tiếp tới họ
- **THEN** bot trả "Bạn không có quyền duyệt việc này.", `Approval` vẫn chờ và có `AuditEvent`

#### Scenario: Nút của công ty khác
- **WHEN** dữ liệu nút mang id `Approval` của công ty khác với công ty của bot
- **THEN** bot trả "Bạn không có quyền duyệt việc này." và không có gì thay đổi
