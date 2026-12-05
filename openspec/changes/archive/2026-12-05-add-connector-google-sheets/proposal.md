# Proposal: add-connector-google-sheets (change 9)

## Why

Worker hiện chỉ đọc được kỹ năng của mình: chưa chạm được dữ liệu thật của công ty, nên chưa làm được việc như "đọc bảng đơn hàng, nhắc đại lý chưa đặt" (FR-07-01, FR-04-03). Change 7 đã có bộ máy duyệt nhưng chỉ có hành động thử `demo.send` (#189); change 10 (email) cần một khung connector dùng chung. Change này làm khung đó (#007, FR-07-05) cùng connector đầu tiên là Google Sheets, với quyền theo từng file và kiểm tra trong code (#010, FR-07-03).

## What Changes

- **Khung connector cắm thêm được** (FR-07-05, #206): mỗi connector là một gói trong `packages/connectors` khai báo theo kiểu **MCP tool** (tên, mô tả, `inputSchema` JSON Schema, kết quả dạng nội dung) cộng phần riêng của platform: mức quyền cần (`read` / `draft` / `write`), nhãn dữ liệu (#152), cách đọc thông tin xác thực, cách nhận một tài nguyên (file). Đăng ký bằng **một dòng** trong danh sách connector của code; runtime, bộ máy duyệt, API và giao diện đọc danh sách đó, không sửa lõi khi thêm connector. Chạy trong tiến trình runner, không dựng MCP server, không thêm MCP SDK.
- **Kết nối Google Sheets của công ty** (#207, #208): Owner / Admin dán **khoá JSON của một service account do công ty tạo**, rồi chia sẻ từng file Sheets cho email của service account đó. Mỗi công ty tối đa một kết nối Google Sheets; một service account chỉ được kết nối ở **một** công ty trên toàn platform (dán khoá đang dùng ở nơi khác → 409). Khoá mã hoá bằng `packages/crypto`; API và giao diện chỉ trả "đã cấu hình" + email service account, **không bao giờ** trả khoá (FR-07-04). Có "Kiểm tra lại" và "Gỡ kết nối".
- **File được dùng** (#208): Owner / Admin thêm file bằng link Google Sheets; hệ thống mở thử bằng service account của công ty, lưu tên file; không mở được → báo cần chia sẻ cho email nào.
- **Quyền của worker theo từng file** (`WorkerGrant`, FR-07-01, FR-07-03, #209): mỗi worker × file một mức `read` / `draft` / `write` (mức sau gồm mức trước); mặc định không có. Cấp / đổi / thu hồi: **Owner, Admin**; người xem được hồ sơ worker thì xem được. Ma trận quyền thêm hàng "Cấp quyền connector cho worker". Mỗi lần đổi có `AuditEvent` (không có tên file).
- **"Soạn nháp" với Sheets** (#210): `draft` chỉ được ghi vào **trang nháp riêng của worker** ("Nháp – <tên worker> (<4 ký tự id>)") trong chính file đó, tạo khi ghi lần đầu; không đụng trang khác. `write` ghi được mọi trang và luôn **rủi ro cao** — có quy tắc duyệt Bắt buộc "luôn luôn" (#184).
- **Tool của worker** (FR-07-01): `sheets_list_files`, `sheets_read_range` (read); `sheets_draft_append_rows`, `sheets_draft_update_cells` (draft); `sheets_append_rows`, `sheets_update_cells` (write). Danh sách tool dựng từ quyền của worker; ghi luôn ở chế độ **giữ nguyên chữ** (không chạy công thức).
- **Kiểm tra quyền trong code trước mỗi lần gọi** (FR-04-03, #211): gọi tool connector vượt quyền (vd. chỉ `read` mà ghi, hoặc file không được cấp) → không gọi Google, `Task` **Lỗi** với lý do lỗi quyền, mọi lời gọi khác của bước (kể cả hành động đã quyết) không chạy, không gọi mô hình thêm, người giao việc nhận câu cố định, **người quản lý worker được báo**, có `AuditEvent`. `Task` theo lịch bị chặn tính vào chuỗi lỗi của lịch (3 lần tự tắt). Hành động đã duyệt kiểm lại quyền ngay trước khi ghi (#213).
- **Nội dung Sheets là dữ liệu** (#212): giá trị ô, tên file, tên trang đưa cho mô hình đều bọc `<data source="sheets:…">`; đọc tối đa 2.000 ô / 32 KB mỗi lần; dữ liệu connector nhãn **riêng tư** (#152) nên trong nhóm câu trả lời đi riêng.
- **Duyệt việc**: ghi (`write`) và ghi nháp (`draft`) là hành động trong danh mục (change 7). `write` rủi ro cao, quy tắc Bắt buộc; `draft` rủi ro thường, không có quy tắc Bắt buộc, nhưng worker Nháp / Thử việc vẫn cần người quản lý duyệt (#183). Thẻ duyệt hiện tên file, trang, ô và giá trị sẽ ghi.
- **Nghỉ việc thu hồi quyền** (FR-02-06): worker sang Nghỉ việc → mọi `WorkerGrant` bị xoá. Gỡ kết nối / gỡ file → quyền liên quan bị xoá.
- **Giao diện** (theo chữ, **chưa có bản vẽ** `connectors.html`): trang **Connector** (Owner / Admin) — kết nối Google Sheets, danh sách file; tab **Quyền dữ liệu** trên hồ sơ worker — danh sách file + mức quyền, thêm / đổi / thu hồi.

## Capabilities

### New Capabilities
- `connectors`: khung connector — cách khai báo, đăng ký, kết nối của công ty (thông tin xác thực mã hoá, không trả ra API), file được dùng, ai quản lý.
- `worker-grants`: quyền của worker trên từng file của connector — mức `read` / `draft` / `write`, ai cấp, kiểm tra trong code trước mỗi lần gọi, lỗi quyền, thu hồi.
- `connector-google-sheets`: connector Google Sheets — xác thực bằng service account của công ty, các tool đọc / ghi nháp / ghi, ý nghĩa trang nháp, giới hạn, bọc dữ liệu, lỗi từ Google.

### Modified Capabilities
- `worker-runtime`: danh sách tool có tool connector theo quyền; gọi tool connector vượt quyền dừng `Task` với lỗi quyền (khác tool lạ); nội dung Sheets là dữ liệu riêng tư.
- `approval-rules`: danh mục hành động có thêm ghi Sheets (rủi ro cao) và ghi nháp Sheets (rủi ro thường).
- `approvals`: thực hiện sau khi duyệt kiểm lại quyền connector trước khi ghi.
- `worker-lifecycle`: Nghỉ việc thu hồi mọi quyền connector.

## Impact

- **DB** (migration chỉ thêm): `connector_connections`, `connector_resources`, `worker_grants`, `grant_denials` (đều `company_id NOT NULL`, RLS ENABLE + FORCE); giá trị `permission_denied` cho `tasks.stop_reason`.
- **packages/connectors** (gói mới): kiểu `ConnectorDefinition` / `ConnectorTool`, danh sách đăng ký, `google-sheets/` (client Sheets v4 bằng `fetch`, ký JWT service account bằng `node:crypto`).
- **packages/core**: `ActionDefinition.execute` nhận thêm ngữ cảnh (connector, quyền đã kiểm); danh mục hành động lấy thêm từ connector; quyền `connector.manage`, `grant.manage`.
- **packages/db**: truy vấn kết nối / file / quyền qua `withCompany`; `resolveGrant()` dùng chung cho runtime và thực hiện sau duyệt; thu hồi quyền khi Nghỉ việc.
- **apps/runner**: dựng tool theo quyền; kiểm quyền trước khi gọi; lỗi quyền → `Task` Lỗi + báo người quản lý (Telegram riêng / email); kiểm lại trước khi thực hiện hành động đã duyệt.
- **apps/api**: `GET /api/connectors`, `PUT/DELETE /api/connectors/:key`, `POST …/:key/verify`, `GET/POST/DELETE /api/connectors/:key/resources`, `GET /api/workers/:id/grants`, `PUT/DELETE /api/workers/:id/grants/:resourceId` (`:key` = `google_sheets`).
- **apps/web**: trang Connector, tab Quyền dữ liệu, i18n `connectors.vi.ts`.
- **packages/mail**: email "worker bị chặn vì thiếu quyền" (không có nội dung ô).
- **Thư viện**: không thêm (không dùng `googleapis` — xem design D3).
- **Luồng dữ liệu ra nước ngoài**: gọi Google Sheets API (đã liệt kê ở architecture mục 8).
- **Tài liệu**: 0.2 #206 – #213; ma trận quyền mục 1 (hàng "Cấp quyền connector cho worker"); `docs/architecture.md` (khung connector, kiểm quyền).
