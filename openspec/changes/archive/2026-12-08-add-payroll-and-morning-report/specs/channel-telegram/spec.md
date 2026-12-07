## MODIFIED Requirements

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
