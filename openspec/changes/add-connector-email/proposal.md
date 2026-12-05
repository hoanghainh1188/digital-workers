# Proposal: add-connector-email (change 10)

## Why

Worker đã đọc / ghi được Google Sheets (change 9) nhưng chưa chạm được email — kênh mà SME dùng nhiều nhất để nhận đơn, báo giá, trả lời khách (FR-07-02). Gửi thư là hành động "gửi ra ngoài" điển hình: sai một lần là lộ dữ liệu hoặc mất uy tín, và nội dung thư đến là nơi dễ bị chen chỉ dẫn (prompt injection) nhất. Change này thêm connector email trên khung có sẵn (#206) với ba mức đọc / soạn nháp / gửi, và **mọi lần gửi đều phải có người duyệt** (#010). Sau change này sản phẩm dùng thử được với khách đầu tiên (ROADMAP).

## What Changes

- **Connector email bằng IMAP / SMTP** (FR-07-02, #217): Owner / Admin nhập địa chỉ email, mật khẩu ứng dụng (app password) và máy chủ IMAP / SMTP (có sẵn mẫu Gmail / Google Workspace, Zoho, và "Khác"; hộp thư Microsoft — Outlook.com, Microsoft 365 — **chưa hỗ trợ** vì Microsoft đã tắt đăng nhập IMAP / SMTP bằng mật khẩu). Dùng `imapflow` + `nodemailer` (đã có trong danh sách thư viện). **Không** dùng Gmail API trong MVP (scope Gmail là scope bị hạn chế: cần Google thẩm định bảo mật). Khuyến nghị một **hộp thư riêng cho worker** (vd. `banhang@congty.vn`), không dùng hộp thư cá nhân của chủ DN.
- **Máy chủ thư an toàn** (#218): chỉ cổng 993 (IMAPS), 465 (SMTPS), 587 (bắt buộc STARTTLS); chứng chỉ TLS phải hợp lệ; từ chối máy chủ trỏ vào địa chỉ nội bộ / loopback / link-local (chống SSRF) và nối đúng IP đã kiểm. Mật khẩu mã hoá bằng `packages/crypto`, API chỉ trả "đã cấu hình" + địa chỉ email + tên máy chủ (FR-07-04). Một hộp thư gắn mãi với công ty đầu tiên kết nối nó (như #207).
- **"Hộp thư được dùng" = bộ lọc thư** (#219): thay cho "file" của Sheets, Owner / Admin tạo các bộ lọc: **tên** + **thư mục IMAP** (nhãn Gmail hiện thành thư mục) + **danh sách người gửi** tuỳ chọn (địa chỉ hoặc `@tênmiền`). Quyền của worker cấp theo từng bộ lọc (`WorkerGrant` như change 9). Worker chỉ thấy thư trong thư mục và từ người gửi của bộ lọc mình được cấp.
- **Ba mức quyền** (FR-07-03, #220): `read` = tìm và đọc thư trong bộ lọc; `draft` = thêm tạo **thư nháp** trong thư mục Nháp của hộp thư (không gửi, rủi ro thường — worker Nháp / Thử việc vẫn cần duyệt như #215); `write` = thêm **gửi thư** (rủi ro cao).
- **Gửi thư luôn tạo `Approval`** (#221): hành động "Gửi email" có quy tắc **Bắt buộc chỉ "luôn luôn"**, không thu hẹp được sang "người nhận ngoài công ty" (khác "Gửi tin thử ra ngoài" của change 7) — kể cả worker Chính thức, kể cả gửi cho đồng nghiệp. Thẻ duyệt hiện đủ người nhận (đánh dấu địa chỉ ngoài tên miền của hộp thư), tiêu đề, toàn bộ nội dung; người duyệt sửa được trước khi đồng ý (change 7). Thực hiện sau duyệt kiểm lại quyền (#213).
- **Tool của worker**: `email_list_mailboxes`, `email_search`, `email_read` (read); `email_create_draft` (draft); `email_send` (write). Trả lời một thư chỉ được với thư nằm trong bộ lọc của worker.
- **Nội dung thư là dữ liệu** (#222): người gửi, tiêu đề, nội dung, tên tệp đính kèm đưa cho mô hình đều bọc `<data source="email:<id bộ lọc>">`; HTML chuyển thành chữ; đọc **không đánh dấu đã đọc**, không xoá / chuyển thư; cắt ở 32 KB mỗi thư, ≤ 20 thư mỗi lần tìm, ≤ 90 ngày. Dữ liệu email nhãn **riêng tư** (#152).
- **Tệp đính kèm** (#223): khi đọc chỉ thấy **tên, loại, cỡ** — không tải, không đọc nội dung; **không gửi kèm tệp** trong MVP; không có BCC; tối đa 20 người nhận; tiêu đề / địa chỉ có xuống dòng bị từ chối.
- **Chống thư lừa AI**: ngoài bọc dữ liệu, chặn thật nằm ở code: không có `write` thì gửi bị chặn như vượt quyền (dừng `Task`, báo người quản lý — #211); có `write` thì mọi lần gửi chờ người duyệt nhìn thấy người nhận và nội dung.
- **Khung connector mở rộng** (FR-07-05): ngoài tài nguyên thêm bằng **link** (Sheets), connector khai báo được tài nguyên thêm bằng **biểu mẫu** (bộ lọc email) kèm danh sách lựa chọn (thư mục); câu lỗi và nhãn mức quyền theo từng connector (vd. `write` của email hiện là "Gửi thư").
- **Giao diện** (theo chữ, dùng lại màn connector của change 9 — không có bản vẽ mới): thẻ Email trên trang Connector (form kết nối, danh sách "Hộp thư được dùng", "Thêm bộ lọc"); tab Quyền dữ liệu hiện bộ lọc email với mức Đọc / Soạn nháp / Gửi thư; thẻ duyệt gửi email.

## Capabilities

### New Capabilities
- `connector-email`: connector email — kết nối IMAP / SMTP của công ty, máy chủ an toàn, bộ lọc thư, tool tìm / đọc / soạn nháp / gửi, bọc dữ liệu, tệp đính kèm, giới hạn, lỗi từ máy chủ thư, gửi luôn cần duyệt.

### Modified Capabilities
- `connectors`: "File được dùng" mở rộng thành tài nguyên thêm bằng link **hoặc** bằng biểu mẫu (bộ lọc email), có danh sách lựa chọn từ kết nối.
- `approval-rules`: danh mục có thêm "Gửi email" (rủi ro cao, chỉ "luôn luôn", quy tắc Bắt buộc không thu hẹp được) và "Soạn nháp email" (rủi ro thường).
- `worker-grants`: quyền theo từng tài nguyên (file Sheets hoặc bộ lọc email); mức `write` của email là gửi thư.

## Impact

- **DB** (migration 0015, chỉ thêm): cột `connector_resources.config jsonb` (bộ lọc: thư mục, người gửi); không bảng mới.
- **packages/connectors**: `email/` (Zod thông tin đăng nhập, kiểm máy chủ chống SSRF, client IMAP bằng `imapflow`, gửi bằng `nodemailer`, chuyển HTML → chữ, tool, client giả); `types.ts` thêm loại tài nguyên biểu mẫu, câu lỗi / nhãn mức theo connector; đăng ký một dòng trong `CONNECTORS`.
- **packages/core**: `ConnectorErrorCode` thêm mã email (`host_blocked`, `tls_failed`, `folder_missing`, `message_not_found`); câu cố định của email; danh mục hành động có 2 hành động mới.
- **apps/api**: `POST /api/connectors/:key/resources` nhận `{ link }` hoặc `{ name, config }` theo loại; thêm `GET /api/connectors/:key/resource-options` (danh sách thư mục). `:key` = `email`.
- **apps/runner**: không đổi luồng (kiểm quyền, duyệt, thực hiện sau duyệt dùng lại change 9); thêm test chống thư lừa AI.
- **apps/web**: thẻ Email trên trang Connector, form bộ lọc, nhãn mức theo connector, thẻ duyệt gửi email; i18n `connectors.vi.ts`.
- **Thư viện**: thêm `imapflow` vào `packages/connectors` (đã có trong danh sách được phép); `nodemailer` đã dùng ở `packages/mail`. Không thêm thư viện ngoài danh sách.
- **Luồng dữ liệu ra ngoài**: platform kết nối tới máy chủ thư của công ty (có thể ở nước ngoài, vd. Gmail) — ghi vào architecture mục 8.
- **Tài liệu**: 0.2 #217 – #227; `docs/architecture.md` (connector email, kiểm máy chủ).
