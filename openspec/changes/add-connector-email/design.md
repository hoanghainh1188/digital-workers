# Design: add-connector-email (change 10)

## Context

Lý do và phạm vi: xem proposal.md. Hiện trạng liên quan (sau change 9):

- **Khung connector** (`packages/connectors/src/types.ts`, `registry.ts`): `ConnectorDefinition { key, label, credentials (Zod), identity(), publicInfo(), connect(creds, fetchFn), verify(), resource: { parseLink, open }, tools }`; `ConnectorTool { name, description, inputSchema, params, level, visibility, resourceParam?, action?, run(ctx, params) }`. `CONNECTORS = [googleSheets]`. Tài nguyên chỉ thêm được bằng **link**.
- **Adapter tool → `ActionDefinition`** (`adapter.ts`): `editable: []` cho mọi hành động connector; `summarize` ≤ `MAX_SUMMARY_LENGTH` (600 ký tự). Hộp duyệt web hiện tóm tắt dạng chữ cho hành động connector.
- **`ActionDefinition`** có `conditions` và `mandatoryConditions` (#184): "Gửi tin thử ra ngoài" cho thu hẹp quy tắc Bắt buộc sang `external_recipient`.
- **Kiểm quyền** (`resolveGrant`, hai lượt mỗi bước, `permission_denied`, `grant.notify`, kiểm lại sau duyệt) — dùng lại nguyên vẹn; không phụ thuộc loại connector.
- **Câu lỗi** `CONNECTOR_ERROR_TEXTS` (`packages/core/src/connectors/texts.vi.ts`) đang viết cứng "Google Sheets".
- **DB** `connector_resources (company_id, id, connection_id, external_id, title, added_by, created_at)`, unique `(connection_id, external_id)`; `connector_identities` toàn platform.
- `nodemailer` đã dùng ở `packages/mail` (thư hệ thống). `imapflow` có trong danh sách thư viện được phép của `CLAUDE.md`, chưa cài.
- **Không có bản vẽ mới**: issue #11 ghi "dùng lại màn connector"; giao diện mô tả bằng chữ (D11).

## Goals / Non-Goals

**Goals:**
- Connector email chỉ thêm một gói + một dòng đăng ký; mọi kiểm quyền / duyệt / lỗi quyền dùng lại change 9.
- Không có đường nào để một thư rời hộp thư mà không qua `WorkerGrant` `write` **và** một `Approval` được đồng ý.
- Nội dung thư không bao giờ được coi là lệnh; không có thư nào bị đổi trạng thái chỉ vì worker đọc.
- Platform không bị dùng để dò mạng nội bộ qua tên máy chủ thư (SSRF).
- Test không nối máy chủ thư thật (client giả theo giao diện).

**Non-Goals:**
- Gmail API, OAuth "Đăng nhập Google" — sau MVP (D1).
- Hộp thư Microsoft (Outlook.com, Microsoft 365) cần Microsoft Graph + OAuth — sau MVP (D1).
- Worker tự phản ứng khi có thư mới (IMAP IDLE, webhook). Đọc thư định kỳ dùng lịch của change 8 ("8 giờ sáng đọc thư mới của Đơn đại lý và tóm tắt").
- Đọc nội dung tệp đính kèm, gửi kèm tệp, BCC, thư HTML do worker soạn (D9).
- Xoá, chuyển, gắn nhãn, đánh dấu thư; quản lý thư mục.
- Nhiều hộp thư mỗi công ty (giữ "tối đa một kết nối mỗi loại connector", #208).

## Decisions

### D1. IMAP / SMTP cho MVP, không Gmail API (#217)

Owner / Admin nhập: địa chỉ email, tên đăng nhập (mặc định = địa chỉ), mật khẩu, máy chủ IMAP (cổng 993) và SMTP (465 hoặc 587). Mẫu có sẵn điền máy chủ:

| Mẫu | IMAP | SMTP | Máy chủ tự lưu thư đã gửi |
|---|---|---|---|
| Gmail / Google Workspace | `imap.gmail.com:993` | `smtp.gmail.com:465` | có |
| Zoho Mail | `imap.zoho.com:993` | `smtp.zoho.com:465` | không |
| Khác (máy chủ của nhà cung cấp hosting VN…) | nhập tay | nhập tay | không |

Trang Connector hướng dẫn tạo **mật khẩu ứng dụng** (Gmail: bật xác minh 2 bước → App passwords) và khuyến nghị một **hộp thư riêng cho worker**: mật khẩu ứng dụng mở toàn bộ hộp thư, nên hộp thư càng ít thư càng ít rủi ro; bộ lọc (D4) chỉ giới hạn phần worker thấy.

**Không có mẫu Outlook.com / Microsoft 365**: Microsoft đã bỏ Basic Authentication cho mọi tài khoản Outlook.com từ 16/9/2024 và IMAP / POP của Microsoft không nhận mật khẩu ứng dụng (đăng nhập trả `NO LOGIN`); M365 doanh nghiệp cũng đang tắt dần. Trang Connector ghi rõ "Chưa hỗ trợ hộp thư Microsoft (Outlook.com, Microsoft 365)". Người dùng nhập tay máy chủ Microsoft ở mẫu "Khác" sẽ nhận lỗi đăng nhập như mọi sai mật khẩu (không chặn theo tên máy chủ).

**Đã cân nhắc:**
- (a) **Gmail API + OAuth** — trải nghiệm "Đăng nhập Google" tốt nhất, nhưng `gmail.readonly` / `gmail.send` / `gmail.compose` là scope **bị hạn chế**: app phải qua Google xác minh **và** thẩm định bảo mật bên thứ ba (CASA) hằng năm — tốn tiền, vài tuần; token theo một người (người đó nghỉ việc → worker mất quyền). Chỉ phục vụ Gmail. Để sau MVP, cắm vào cùng `ConnectorDefinition` khi có app đã xác minh.
- (b) **Service account + domain-wide delegation** (Google Workspace) — không cần người dùng đăng nhập, nhưng quản trị Workspace phải cấp quyền cho **mọi hộp thư của tên miền**: quá rộng cho SME, sai một cấu hình là đọc thư của cả công ty. Loại.
- (c) **Microsoft Graph + OAuth** — cách duy nhất cho hộp thư Microsoft (Outlook.com đã tắt mật khẩu cho IMAP / SMTP từ 9/2024, M365 đang tắt dần). Cần đăng ký app Entra ID + luồng OAuth + client Graph riêng; sau MVP (khách đầu dùng Gmail / hosting VN).
- IMAP / SMTP chạy được với Gmail, Google Workspace (nếu quản trị cho phép mật khẩu ứng dụng), Zoho, và mail hosting VN (Mắt Bão, PA, Zimbra…) mà SME hay dùng; thư viện đã được phép.

### D2. Thông tin đăng nhập, khoá và danh tính (#217, #218)

- Zod `EmailCredentials { preset, address, username, password, imap: { host, port: 993 }, smtp: { host, port: 465 | 587 } }`; `password` 1–256 ký tự; `host` là tên miền (không IP thô, không `localhost`), viết thường. Lỗi Zod chỉ nêu tên trường.
- Lưu: `credentials_sealed = seal(JSON, 'connector:<connection id>')` như change 9; `public_info = { address, imapHost, smtpHost, preset }`.
- `identity(creds)` = `address` viết thường → `connector_identities` (khoá chính `(connector_key, identity)`, không xoá) — một hộp thư gắn mãi với công ty đầu tiên (#207 áp cho email). 409 "Hộp thư này đã được dùng ở nơi khác". Lý do giữ quy tắc dù mật khẩu là bí mật: khi Harry làm hộ khách đầu (#022) dễ dán cùng hộp thư thử vào hai công ty.
- `verify`: đăng nhập IMAP (rồi `LOGOUT`) **và** SMTP (`transporter.verify()`); cả hai phải được. Đổi mật khẩu = Thay khoá (giữ id kết nối, bộ lọc, quyền).
- Mật khẩu không vào log: logger của `imapflow` tắt (`logger: false`), `nodemailer` `logger: false`, `debug: false`; thân PUT redact như change 9; test "không trả ra ngoài" của change 9 mở rộng sang khoá email (chuỗi mật khẩu không xuất hiện trong phản hồi, log, `audit_events`).

### D3. Máy chủ thư an toàn: TLS + chống SSRF (#218)

Máy chủ do khách nhập nên platform không được nối tới bất cứ đâu khách muốn. Mỗi lần nối (lúc verify và lúc worker dùng), `resolveMailHost(host)`:

1. `dns.lookup(host, { all: true })`; **mọi** địa chỉ trả về phải là địa chỉ công khai — từ chối nếu có địa chỉ nằm trong `BlockList` (`node:net`): 0/8, 10/8, 100.64/10, 127/8, 169.254/16, 172.16/12, 192.168/16, 198.18/15, 224/4, 240/4, 192.0.0/24, 192.0.2/24, 198.51.100/24, 203.0.113/24, `::/128`, `::1`, `fc00::/7`, `fe80::/10`, `ff00::/8`, `64:ff9b::/96` (NAT64), `64:ff9b:1::/48`, `2002::/16` (6to4 — có thể mang sẵn IPv4 nội bộ), `2001::/32` (Teredo), `2001:db8::/32`, `::ffff:0:0/96` (IPv4-mapped — kiểm lại IPv4 bên trong theo các dải trên).
2. Nối tới **IP đã kiểm** (không phân giải lại — chống DNS rebinding), đặt `servername` = tên máy chủ để kiểm chứng chỉ đúng tên (`imapflow`: `host: ip, servername, secure: true`; `nodemailer`: `host: ip, tls: { servername }`).
3. Chỉ cổng 993 (TLS ngay), 465 (TLS ngay), 587 (`requireTLS: true`); `rejectUnauthorized` luôn bật, TLS ≥ 1.2.
4. Hết giờ: nối 10 giây, mỗi lệnh 20 giây, theo `signal` của `Task`.

Mã lỗi: `host_blocked` (400 lúc lưu, "Máy chủ thư không hợp lệ"), `tls_failed` ("Máy chủ thư không có chứng chỉ bảo mật hợp lệ"), `unavailable`.

**Đã cân nhắc:** chỉ cho mẫu có sẵn (không nhập tay) — an toàn nhất nhưng bỏ mất mail hosting VN, nhóm khách lớn. Danh sách cho phép tên miền — không biết trước được nhà cung cấp hosting của khách.

### D4. Bộ lọc thư = tài nguyên của email (#219)

"File" của email là một **bộ lọc** do Owner / Admin tạo:

```ts
EmailFilter = {
  folder: string;            // đường dẫn IMAP, chọn từ danh sách thư mục thật (vd. "INBOX", "Đơn hàng", "[Gmail]/Đã gửi")
  senders: string[];         // 0–50 mục, mỗi mục "a@b.vn" hoặc "@b.vn", viết thường; rỗng = mọi người gửi
}
```

- **Thư mục cả hộp thư**: thư mục có cờ `\All` (Gmail "[Gmail]/Tất cả thư") chứa mọi thư. Chọn thư mục này với danh sách người gửi trống = worker thấy **cả hộp thư**: hộp "Thêm bộ lọc" hiện cảnh báo "Bộ lọc này cho worker thấy mọi thư trong hộp thư" (cần tick xác nhận trước khi lưu). `options` trả kèm cờ đặc biệt của thư mục (`\All`, `\Sent`, `\Drafts`…) để giao diện biết.
- **Nhãn Gmail** hiện qua IMAP dưới dạng thư mục, nên "nhãn" = chọn thư mục của nhãn đó. Không có khái niệm nhãn riêng.
- Lưu: `connector_resources.title` = tên Admin đặt (1–100 ký tự), `config` (cột mới) = bộ lọc đã chuẩn hoá (người gửi sắp xếp, bỏ trùng), `external_id` = `sha256(JSON chuẩn hoá)` (giữ unique `(connection_id, external_id)`: hai bộ lọc giống hệt nhau không tạo được).
- `open` (mở thử khi lưu) = `STATUS <folder>` bằng kết nối của công ty; không có → 422 `folder_missing`.
- Người gửi so khớp với địa chỉ trong header `From` (không phải tên hiển thị): `a@b.vn` khớp đúng địa chỉ, `@b.vn` khớp đúng tên miền (không khớp `x.b.vn`). Tìm thư thêm `OR FROM …` vào lệnh `SEARCH`, **và** code lọc lại kết quả theo `From` đã phân tích (máy chủ IMAP so khớp chuỗi con, `FROM b.vn` cũng khớp `b.vn.evil.com`).
- **Bộ lọc người gửi không phải ranh giới bảo mật chống giả mạo**: `From` giả được. Nó giới hạn phạm vi worker thấy; chặn thật là mức quyền + duyệt. Trang Connector ghi rõ điều này.
- Mỗi worker một bộ lọc có thể có mức khác nhau (`WorkerGrant` như change 9). Bộ lọc cho "Đã gửi" hữu ích để worker đọc lịch sử trao đổi.

**Đã cân nhắc:** (a) tài nguyên = cả hộp thư (cấp quyền theo hộp thư) — đơn giản nhưng worker bán hàng đọc được thư lương / hợp đồng; trái #010 (quyền hẹp mặc định). (b) bộ lọc theo tiêu đề / từ khoá — dễ lách (người ngoài đặt tiêu đề khớp để thư vào tầm worker); người gửi + thư mục là thứ chủ DN hiểu và kiểm soát được (quy tắc lọc của Gmail đưa thư vào nhãn). (c) giới hạn thời gian trong bộ lọc — đưa thành tham số tool, tối đa 90 ngày (D6).

### D5. Khung connector: tài nguyên bằng biểu mẫu, câu chữ theo connector

```ts
type ResourceKind<Client> =
  | { kind: 'link'; parseLink(link): string | null; open(client, externalId, signal): Promise<OpenResult> }
  | { kind: 'form';
      config: z.ZodType<Config>;                             // dạng biểu mẫu (strict)
      options(client, signal): Promise<OptionsResult>;       // vd. { folders: string[] }
      externalId(config): string;                            // khoá chống trùng
      open(client, config, signal): Promise<OpenResult> };   // kiểm trước khi lưu

ConnectorDefinition += {
  resource: ResourceKind<Client>;
  texts: { errors: Record<ConnectorErrorCode, string>; levels: Record<GrantLevel, string>;
           resourceNoun: string };                           // "file" / "bộ lọc"
}
ToolContext.resource += { config: unknown | null }           // bộ lọc đã lưu, do code điền sau kiểm quyền
ToolActionSpec += { editable?: readonly (keyof P)[] }        // adapter chuyển sang ActionDefinition.editable
```

- Google Sheets chuyển sang `{ kind: 'link', … }` và `texts` riêng (câu hiện có giữ nguyên chữ). `CONNECTOR_ERROR_TEXTS` toàn cục bỏ; mã lỗi vẫn ở `packages/core` (thêm `host_blocked`, `tls_failed`, `folder_missing`, `message_not_found`).
- API: `POST /api/connectors/:key/resources` nhận `{ link }` (link) hoặc `{ name, config }` (form); sai loại → 400 không gọi ra ngoài. `GET /api/connectors/:key/resource-options` (`connector.manage`) gọi `options` (email: danh sách thư mục từ `LIST`, bỏ thư mục `\Noselect`, tối đa 500).
- `ToolContext.resource.config` lấy từ DB trong `resolveGrant` (cùng lần đọc) — tool không bao giờ nhận bộ lọc từ mô hình.

### D6. Tool email (#220, #222)

| Tool | Mức | Tham số (Zod strict) | Làm gì |
|---|---|---|---|
| `email_list_mailboxes` | read | — | các bộ lọc worker có: id, tên (bọc dữ liệu), mức |
| `email_search` | read | `mailbox`, `text?` (≤ 200), `from?`, `unread_only?`, `since_days` 1–90 (mặc định 14), `limit` 1–20 (mặc định 10) | `SEARCH` trong thư mục + bộ lọc người gửi, mới nhất trước; mỗi thư: mã, ngày, người gửi, tiêu đề, chưa đọc / đã đọc, có tệp đính kèm |
| `email_read` | read | `mailbox`, `message_id` | header + nội dung chữ + danh sách tệp đính kèm (D9) |
| `email_create_draft` | draft | `mailbox`, `to[]`, `cc[]?`, `subject`, `body`, `reply_to_message_id?` | `APPEND` vào thư mục `\Drafts` với cờ `\Draft` |
| `email_send` | write | như trên | SMTP (D7) |

- `mailbox` = uuid của bộ lọc (`resourceParam`); `message_id` = `"<UIDVALIDITY>-<UID>"` của thư mục bộ lọc (vd. `"1712345678-4821"`, Zod `^\d{1,10}-\d{1,10}$`). UID chỉ có nghĩa với `UIDVALIDITY` hiện tại: máy chủ đổi `UIDVALIDITY` (tạo lại thư mục, chuyển hộp thư) thì UID cũ có thể trỏ sang thư khác. Mỗi lần dùng mã, code mở thư mục, so `UIDVALIDITY` với phần đầu của mã; khác → `message_not_found`, không đọc / trả lời thư nào. Quan trọng nhất ở `reply_to_message_id` nằm trong `Approval` tới 72 giờ (D7). Mọi lời gọi có `message_id` (đọc, trả lời) **kiểm lại thư thuộc bộ lọc** (đúng thư mục, `From` khớp) trước khi trả gì; không khớp → `message_not_found` "Không tìm thấy thư này" — giống thư không tồn tại, không phải lỗi quyền (tránh dừng việc vì mô hình gõ nhầm số, và không lộ thư có tồn tại hay không).
- Đọc dùng `BODY.PEEK` / `fetch` không đặt `\Seen` (`imapflow` `fetchOne(..., { source: false, bodyStructure: true })` + `download(uid, part, { uid: true })`), mở thư mục ở chế độ **chỉ đọc** (`EXAMINE` — `mailboxOpen(path, { readOnly: true })`) nên máy chủ không đổi cờ được.
- Kết quả bọc `wrapData('email:<uuid bộ lọc>', …)`: toàn bộ header (người gửi, người nhận, tiêu đề), nội dung, tên tệp. Ngoài khối dữ liệu chỉ có câu cố định của code ("Đã cắt…", "Không có thư nào…").
- Nội dung: ưu tiên phần `text/plain`; chỉ có `text/html` thì chuyển thành chữ bằng hàm tự viết (`html-to-text.ts`, ~80 dòng): bỏ `<script>`, `<style>`, `<head>`, comment, ảnh; `<br>`, `<p>`, `<div>`, `<li>`, `<tr>` → xuống dòng; link giữ dạng `chữ (url)`; giải mã thực thể HTML; gộp khoảng trắng. Charset giải bằng `TextDecoder` (Node 24 có ICU đầy đủ: `utf-8`, `windows-1258`, `iso-8859-1`…); charset lạ → `utf-8` thay ký tự lỗi. Cắt 32 KB (byte UTF-8) mỗi thư; trích dẫn thư cũ (`>` ở đầu dòng) giữ nguyên.
- `TOOL_VISIBILITY`: mọi tool email `private` (#152).

**Đã cân nhắc:** `mailparser` (cùng tác giả `nodemailer`) — phân tích MIME đầy đủ nhưng không có trong danh sách thư viện; `imapflow` đã đưa cấu trúc thư (`bodyStructure`) và tải từng phần đã giải mã transfer-encoding, đủ cho chữ thuần. Gói `html-to-text` — ngoài danh sách; nhu cầu ở đây chỉ là chữ đọc được cho mô hình, không cần định dạng đẹp.

### D7. Gửi thư (#221)

- `email_send` là `ActionDefinition` `risk: 'high'`, `conditions: ['always']`, `mandatoryConditions: ['always']` → quy tắc Bắt buộc "luôn luôn → người quản lý" có sẵn, **không thu hẹp được** sang "người nhận ngoài công ty". Kết quả: mọi lần gửi có `Approval`, ở mọi trạng thái worker, mọi người nhận. Đây là **khác biệt có chủ ý** với "Gửi tin thử ra ngoài" (change 7) — yêu cầu của change: "Gửi thư ra ngoài luôn là rủi ro cao, bắt buộc có quy tắc duyệt" và "gửi thư luôn tạo Approval"; email nội bộ cũng có thể là kênh rò (gửi bảng lương cho nhầm người).
- `editable: ['to', 'cc', 'subject', 'body']` — người duyệt sửa được trên web (#179); bản sửa đi qua Zod của tool (D10) và đánh giá lại quy tắc như change 7.
- Thực hiện sau duyệt (change 9 D9): `resolveGrant` mức `write` → nếu có `reply_to_message_id` thì kiểm lại `UIDVALIDITY` khớp (D6) và thư vẫn thuộc bộ lọc — không khớp → không gửi, `Approval` Lỗi + `Task` Lỗi "Không tìm thấy thư cần trả lời" — rồi lấy `Message-ID` / `References` để đặt `In-Reply-To` / `References`, tiêu đề tự thêm "Re: " nếu chưa có → `nodemailer` `sendMail` với `from` = địa chỉ hộp thư (không cho đổi), `envelope` khớp To + Cc, `text` = nội dung (không HTML), header `Auto-Submitted: auto-replied` **chỉ** khi thư được trả lời có `Auto-Submitted` khác `no` (RFC 3834 — chặn vòng lặp với bot / thư tự động); thư thường **không** có header này, vì mọi thư đã có người duyệt và header làm hệ thống ticket / CRM của người nhận xử lý khác (bỏ qua, không mở ticket).
- Sau khi gửi được: chép bản đã gửi vào thư mục `\Sent` bằng `APPEND` **chỉ khi mẫu không tự lưu** (bảng D1); chép lỗi → ghi log mã lỗi, `Task` vẫn Xong (thư đã đi), `doneText` thêm "(chưa lưu được vào thư mục Đã gửi)".
- Lỗi SMTP sau duyệt → `Approval` Lỗi + `Task` Lỗi với câu cố định; **không tự gửi lại** (gửi trùng tệ hơn gửi thiếu; như #212 của Sheets). Hết giờ / mất kết nối (`unavailable`) có thể xảy ra trong hoặc sau `DATA`, khi thư đã đi: câu là "Không chắc thư đã được gửi. Kiểm tra thư mục Đã gửi của hộp thư trước khi gửi lại.", không phải "thử lại sau", để người duyệt không giao lại thành gửi trùng.
- `email_create_draft`: `risk: 'normal'`, `conditions: ['always']`, không quy tắc Bắt buộc (như ghi nháp Sheets #210, #215): worker Chính thức chạy ngay, Nháp / Thử việc cần người quản lý duyệt (#183). Nháp có cùng `From`, `In-Reply-To` như gửi; không có thư mục `\Drafts` → lỗi `folder_missing` "Không tìm thấy thư mục Nháp của hộp thư".

**Đã cân nhắc:** (a) cho thu hẹp sang "người nhận ngoài công ty" như change 7 — tiện cho thư nội bộ nhưng trái yêu cầu "luôn tạo Approval"; có thể mở sau bằng một quyết định mới. (b) gửi = tạo nháp rồi người dùng tự bấm gửi trong Gmail — an toàn nhưng không còn là "worker gửi"; đó chính là mức `draft`.

### D8. Thẻ duyệt gửi thư

- `summarize` (≤ 600 ký tự, Telegram / danh sách): "Gửi email từ banhang@congty.vn · Tới: a@x.vn, b@y.vn (ngoài congty.vn) · Cc: … · Tiêu đề: … · <200 ký tự đầu nội dung>…" + câu "Xem đủ nội dung trên hộp duyệt" khi bị cắt. Trả lời thư thì thêm "Trả lời thư của <người gửi> — <tiêu đề>".
- Hộp duyệt web: hành động email hiện **từng trường** (Từ, Tới, Cc, Tiêu đề, Nội dung đầy đủ trong khối chữ thuần giữ xuống dòng) thay cho tóm tắt chữ — chỉnh `ApprovalDetail` để dùng `PayloadView` khi hành động có `editable` khác rỗng; người nhận ngoài tên miền có nhãn "ngoài <tên miền>" (so tên miền sau `@` với tên miền của địa chỉ hộp thư, viết thường).
- "Trả lời thư của <người gửi> — <tiêu đề>" do **code** điền vào payload (`replyTo`, như `account`), không lấy từ mô hình: trước transaction của bước, runtime kiểm quyền như pass 1 rồi gọi `describe` của tool — đọc thư qua đúng bộ lọc (`UIDVALIDITY`, `From`), ngoài transaction, tối đa 15 giây. Không đọc được (thư ngoài bộ lọc, lỗi, hết giờ) → thẻ ghi "Trả lời một thư trong bộ lọc"; lúc gửi vẫn kiểm lại thư (D7). Tiêu đề là dữ liệu ngoài: gộp về một dòng, cắt ngắn. Mã thư `"<UIDVALIDITY>-<UID>"` không bao giờ hiện cho người duyệt.
- Mọi giá trị là chữ của mô hình / thư ngoài: React tự thoát; Telegram gửi chữ thuần (không `parse_mode`), như change 7.

### D9. Tệp đính kèm và giới hạn (#222, #223)

- Đọc: phần có `Content-Disposition: attachment` hoặc không phải `text/*` → chỉ đưa "Tệp đính kèm: <tên> (<loại>, <cỡ>)" (tên bọc dữ liệu, cắt 200 ký tự). **Không** tải tệp, không đưa nội dung, không đưa ảnh. Lý do: đọc PDF / Word / ảnh cần thư viện ngoài danh sách và là mặt tấn công lớn (tài liệu chứa chỉ dẫn ẩn); nhu cầu MVP là "thư nói gì".
- Gửi / nháp: không có tham số tệp (Zod strict → lỗi tham số). Lý do: tệp là đường rút dữ liệu lớn nhất, và worker chưa có nơi lấy tệp an toàn.
- Giới hạn Zod: `to` 1–20, `cc` 0–19, tổng ≤ 20, mỗi địa chỉ khớp `^[^\s@<>"(),;:]+@[a-z0-9.-]+\.[a-z]{2,}$` (viết thường, không tên hiển thị); `subject` 1–255 ký tự, không `\r` / `\n`; `body` 1–20.000 ký tự. Không có `bcc`, `from`, `reply_to`, header tự do.
- Tìm: ≤ 20 thư, ≤ 90 ngày; đọc: ≤ 32 KB mỗi thư.

### D10. Thư lừa AI (prompt injection)

Ba lớp, lớp chặn thật nằm trong code:

1. **Bọc dữ liệu** (D6) — giảm khả năng mô hình làm theo; không phải đảm bảo.
2. **Quyền trong code** (change 9 D6): không có `write` → `email_send` vượt quyền → cả bước dừng, `Task` `failed/permission_denied`, người quản lý được báo. Thư lừa không thể "cấp quyền".
3. **Duyệt trong code** (D7): có `write` → mọi lần gửi chờ người thấy người nhận + nội dung. Không có đường gửi nào ngoài `email_send` → `runActionTool` → `evaluate` → `Approval` → `execute` (không có tool "gửi thẳng", `packages/mail` thư hệ thống không lộ cho worker).

Test bắt buộc (tasks 5.x): mô hình giả "làm theo" thư lừa — với `write` → `Approval` chờ, client SMTP giả không nhận gì; với `read` / `draft` → `permission_denied`, không `Approval`, SMTP giả không nhận gì; thư có `</data>` bị vô hiệu; thư lừa đòi đọc thư ngoài bộ lọc → `message_not_found`.

### D11. Giao diện (mô tả bằng chữ, dùng lại màn connector)

Theo hệ thiết kế hiện có; chuỗi trong `i18n/connectors.vi.ts`.

- **Trang Connector**: thêm thẻ **Email** dưới thẻ Google Sheets (trang lặp theo `CONNECTORS`).
  - Chưa kết nối: chọn mẫu (Gmail / Google Workspace, Zoho, Khác) + dòng "Chưa hỗ trợ hộp thư Microsoft (Outlook.com, Microsoft 365)" → ô địa chỉ, mật khẩu ứng dụng (kiểu password, không hiện lại), máy chủ IMAP / SMTP (điền sẵn theo mẫu, sửa được với "Khác"); khung hướng dẫn mật khẩu ứng dụng + khuyến nghị hộp thư riêng cho worker; nút "Kết nối".
  - Đã kết nối: "Đã cấu hình", địa chỉ, máy chủ, trạng thái, "Kiểm tra lại", "Đổi mật khẩu", "Gỡ kết nối" (xác nhận nêu số bộ lọc, số quyền sẽ mất).
  - **Hộp thư được dùng**: bảng tên bộ lọc · thư mục · người gửi (rút gọn "3 người gửi") · số worker có quyền · "Gỡ". "Thêm bộ lọc" mở hộp: Tên, Thư mục (select từ `resource-options`), Chỉ thư từ (danh sách, để trống = mọi người gửi) + ghi chú "Người gửi giả mạo được; bộ lọc chỉ giới hạn phạm vi worker đọc". Thư mục có cờ `\All` + người gửi trống → cảnh báo "Bộ lọc này cho worker thấy mọi thư trong hộp thư" và ô xác nhận (D4).
- **Tab Quyền dữ liệu**: thêm nhóm theo connector; nhãn mức lấy từ `texts.levels` (email: Đọc / Soạn nháp / **Gửi thư**). Chọn "Gửi thư" hiện "Rủi ro cao — mỗi thư gửi đi luôn cần người duyệt". Chọn "Soạn nháp" hiện "Chỉ tạo thư nháp trong hộp thư, không gửi".
- **Thẻ duyệt** (D8).

Không có bản vẽ HTML riêng; nếu review muốn bản vẽ trước khi làm nửa 2 thì vẽ `connectors.html` rồi `/opsx:update`.

### D12. Dữ liệu và API

```
connector_resources  + config jsonb NULL     -- migration 0015, chỉ thêm; Sheets để NULL
```

| Method | Đường dẫn | Quyền | Ghi chú |
|---|---|---|---|
| PUT | `/api/connectors/email` | `connector.manage` | D2, D3: kiểm máy chủ → verify → lưu; 400 / 409 / 422 |
| GET | `/api/connectors/email/resource-options` | `connector.manage` | thư mục của hộp thư công ty mình |
| POST | `/api/connectors/email/resources` | `connector.manage` | `{ name, config }`; link → 400 |
| (có sẵn) | các route connector / quyền của change 9 | | dùng nguyên, `:key` = `email` |

Không bảng mới, không đổi RLS (cột thêm vào bảng đã RLS).

## Risks / Trade-offs

- **Mật khẩu ứng dụng mở toàn bộ hộp thư** → khuyến nghị hộp thư riêng cho worker; platform chỉ đọc thư mục + người gửi của bộ lọc đã cấp; mật khẩu mã hoá, không ra API / log.
- **Google Workspace tắt mật khẩu ứng dụng; hộp thư Microsoft không còn đăng nhập bằng mật khẩu** → khách đó chưa dùng được email; ghi rõ trên trang Connector; Gmail API / Graph sau MVP.
- **Người gửi giả mạo lọt bộ lọc** → bộ lọc không phải ranh giới bảo mật (D4); chặn thật là quyền + duyệt.
- **Người duyệt bấm Đồng ý không đọc** (mệt mỏi duyệt) → thẻ đánh dấu người nhận ngoài tên miền; mỗi worker có quy tắc riêng, đổi người duyệt được; theo dõi bất thường ở change 11 (FR-09-06).
- **Thư rất lớn / nhiều phần** → chỉ tải phần chữ, cắt 32 KB, hết giờ theo lệnh.
- **SSRF qua DNS rebinding** → nối đúng IP đã kiểm, `servername` cho TLS (D3).
- **Vòng lặp trả lời tự động giữa hai bot** → mọi lần gửi cần người duyệt; trả lời thư tự động thì đánh dấu `Auto-Submitted: auto-replied` (D7).
- **Dữ liệu ra nước ngoài** (máy chủ Gmail) → architecture mục 8 và điều khoản (NFR-04).
- **Change cỡ trung** (gói connector mới + khung nhỏ + giao diện) → chia apply làm hai nửa (tasks.md).

## Migration Plan

Migration 0015 chỉ thêm cột `config jsonb NULL` vào `connector_resources`. Bản trước không đọc cột này; dòng Sheets có `config` NULL. Rollback bằng `scripts/deploy.sh --rollback`. Không có dữ liệu cũ cần chuyển. Kết nối email chỉ có sau khi bản mới chạy.

## Open Questions

Không còn. Bốn câu đề xuất đã được chốt trên PR #81 và ghi vào 0.2 #224 – #227: IMAP / SMTP cho MVP (không mẫu Outlook.com); thư nội bộ cũng cần duyệt; không đọc / gửi tệp đính kèm; bộ lọc = thư mục + người gửi.
