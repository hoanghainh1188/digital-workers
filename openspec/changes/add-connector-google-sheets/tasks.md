# Tasks: add-connector-google-sheets (change 9)

> Nửa 1 (nhóm 1–6): tài liệu, dữ liệu, khung connector, client Sheets, API, runtime + duyệt — test bằng API, client Sheets giả, mô hình giả.
> Nửa 2 (nhóm 7–8): giao diện + kiểm tra toàn bộ. Trước nửa 2: nếu đã có `connectors.html`, so với design D11 và `/opsx:update` chỗ lệch.
> Test không gọi Google thật (client giả theo `SheetsClient`), không gọi mô hình thật. Khoá service account trong test sinh bằng `node:crypto` lúc chạy, không commit.

## 1. Tài liệu và quyền

- [ ] 1.1 Ma trận quyền mục 1 `docs/requirements.md`: thêm hàng "Cấp quyền connector cho worker" (#209) (Owner ✓, Admin ✓, Trưởng phòng —, Nhân viên —); thêm `connector.manage` (hàng "Kết nối kênh chat, connector") và `grant.manage` vào `packages/core/src/access/permissions.ts`. Kiểm: test ma trận (`permissions.test.ts`) khớp bảng.
- [ ] 1.2 `docs/architecture.md`: mục 3 `packages/connectors` (khung D1, đăng ký), mục 4 "Một `Task` chạy thế nào" thêm thứ tự kiểm tool connector (D6) và lỗi quyền (D8), mục 7 khoá connector (AAD `connector:<id>`), mục 10 ghi "điểm cắm = mảng đăng ký". Kiểm: đọc lại khớp design.

## 2. Dữ liệu

- [ ] 2.1 Migration 0014 (chỉ thêm): enum `connector_status`, `grant_level`; bảng `connector_connections` (unique `(company_id, connector_key)`), `connector_resources` (unique `(connection_id, external_id)`), `worker_grants` (unique `(worker_id, resource_id)`), `grant_denials`; khoá ngoại kép `(company_id, id)`, cascade theo D4; RLS ENABLE + FORCE; mở rộng CHECK `tasks_stop_reason_known` với `permission_denied` (+ `STOP_REASONS`). Kiểm: test tích hợp — RLS: công ty A không đọc / sửa được kết nối, file, quyền của B; `worker_grants` không trỏ được tới file công ty khác (khoá ngoại kép); bản trước vẫn chạy test của nó trên schema mới.
- [ ] 2.2 `packages/db/src/connectors.ts`: đọc / lưu / thay / gỡ kết nối (khoá đã seal), file, quyền; `resolveGrant(tx, { workerId, resourceId, level })` (D6); `listWorkerGrants`; thu hồi mọi quyền khi Nghỉ việc nối vào chuyển trạng thái có sẵn (cùng giao dịch, `AuditEvent`). Kiểm: test tích hợp — `resolveGrant` trả `level` khi `read` gọi mức `write`, `no_grant` cho id file công ty khác, `connection` khi kết nối bị gỡ; Nghỉ việc → không còn quyền.

## 3. Khung connector và client Sheets

- [ ] 3.1 Gói `packages/connectors` (workspace, không thêm thư viện): `types.ts` (D1), `registry.ts` (`CONNECTORS`), adapter tool → `ActionDefinition`; `packages/core` `ActionDefinition.execute(params, { signal, context })`, `ACTION_CATALOG` gồm `demo.send` + hành động connector, `workerActions` lọc theo quyền. Kiểm: unit — mọi tool có `name`/`description`/`inputSchema`/`level`/`visibility`; tool `draft`/`write` có trong `ACTION_CATALOG` với risk đúng (`write` high, `draft` normal); tên tool không trùng giữa connector.
- [ ] 3.2 `google-sheets/auth.ts`: Zod khoá service account (`token_uri` cố định), ký JWT RS256 bằng `node:crypto`, cache token trong bộ nhớ (D2). Kiểm: unit — chữ ký kiểm được bằng khoá công khai sinh trong test; `token_uri` lạ → lỗi Zod chỉ nêu tên trường; lỗi không chứa `private_key`.
- [ ] 3.3 `google-sheets/client.ts` (`fetch`, giao diện `SheetsClient`) + `client.fake.ts` (trang, ô, lời gọi ghi nhận); ánh xạ lỗi theo D3. Kiểm: unit với `fetch` giả — 401 → `auth_failed`, 403 → `not_shared`, 404 → `not_found`, 429 → `unavailable`; ghi luôn gửi `valueInputOption=RAW`; log không chứa nội dung lỗi thô.
- [ ] 3.4 `google-sheets/tools.ts`: `sheets_list_files`, `sheets_read_range`, `sheets_draft_append_rows`, `sheets_draft_update_cells`, `sheets_append_rows`, `sheets_update_cells` (D7, D10): Zod giới hạn (200 dòng / 2.000 ô / 5.000 ký tự), dải nháp không có `!`, tên trang nháp, cắt 2.000 ô / 32 KB, `wrapData('sheets:<uuid>')`, `summarize` / `doneText`. Kiểm: unit với client giả — ô chứa `</data>` bị vô hiệu; 26.000 ô → 2.000 ô + ghi chú ngoài phần dữ liệu; ghi nháp lần đầu tạo trang "Nháp – Mai", các trang khác không đổi; `=IMPORTXML(...)` ghi như chữ; 500 dòng → lỗi tham số.

## 4. API connector và quyền

- [ ] 4.1 `GET /api/connectors`, `PUT/DELETE /api/connectors/:key`, `POST /api/connectors/:key/verify` (D12): verify trước khi lưu, seal với AAD, `AuditEvent` không khoá, redact body trong log, key chưa đăng ký → 404. Kiểm: test tích hợp — **thông tin xác thực không trả ra API**: một test gọi mọi route connector / quyền với khoá mẫu, khẳng định `private_key` và thân PEM không có trong mọi phản hồi, log thu được, `audit_events`, và dòng DB chỉ có bản mã; Trưởng phòng / Nhân viên → 403 + `AuditEvent`; Google từ chối khoá → 422, không lưu; thay khoá giữ file và quyền; gỡ → cascade.
- [ ] 4.2 `GET/POST /api/connectors/:key/resources`, `DELETE …/:id`: `parseLink`, mở thử bằng khoá công ty (client giả). Kiểm: test tích hợp — link không phải Sheets → 400 không gọi client; chưa chia sẻ → 422 có email service account; chưa kết nối → 409; id công ty khác → 404; **công ty B thêm id file chỉ chia sẻ cho A → Google (giả) từ chối khoá B → 422**.
- [ ] 4.3 `GET /api/workers/:id/grants`, `PUT/DELETE /api/workers/:id/grants/:resourceId`. Kiểm: test tích hợp — Admin cấp `write` → `AuditEvent grant.changed` (mức cũ / mới, không tên file); Trưởng phòng → 403; Nhân viên cùng phòng xem được, phòng khác → 404; file công ty B → 404; worker Nghỉ việc → 409.

## 5. Runtime: tool connector và lỗi quyền

- [ ] 5.1 Dựng tool từ quyền (`buildConnectorTools`) cùng tool kỹ năng và hành động; `TOOL_VISIBILITY` theo khai báo tool. Kiểm: test runtime với mô hình giả — worker `read` + `draft` thấy 4 tool, không có `sheets_update_cells`; worker không quyền không có tool Sheets.
- [ ] 5.2 Thứ tự kiểm D6 trong `loop.ts`: tool connector → Zod → `resolveGrant` → kết nối `needs_check` → đọc chạy ngoài giao dịch / hành động qua `runActionTool` (payload thêm `resourceTitle` do code điền). Kiểm: test runtime — đọc trả dữ liệu bọc `sheets:<uuid>`; `Task` nhóm đọc Sheets → câu trả lời gửi riêng; quyền bị thu hồi giữa `Task` → lần đọc sau bị chặn; kết nối `needs_check` → mô hình nhận lỗi, vòng lặp tiếp tục.
- [ ] 5.3 Lỗi quyền (D8): `grant.denied` + `Task failed/permission_denied` + `grant_denials` + job `grant.notify` trong cùng giao dịch; các lời gọi còn lại của bước không chạy; câu cố định cho người giao việc; `grant.notify` Telegram riêng / email một lần (`permissionDeniedTemplate`, không tên file). Kiểm: test tích hợp — **worker chỉ có read mà ghi → bị chặn, Task ghi lỗi quyền**: client giả không nhận lời gọi ghi, `Task` `failed/permission_denied`, không có `Approval`, không có lần gọi mô hình thứ hai, người giao việc nhận câu cố định, người quản lý nhận đúng một email (mailer trong bộ nhớ); id file công ty khác → lỗi quyền, không lộ gì; tool lạ `xoa_du_lieu` → chỉ lỗi cho mô hình, `Task` tiếp tục.
- [ ] 5.4 Duyệt: ghi `write` → `Approval` (quy tắc Bắt buộc) với tóm tắt tên file · trang · dải · giá trị; ghi nháp worker Chính thức không quy tắc → chạy ngay; worker Thử việc ghi nháp → `Approval` người quản lý. Kiểm: test tích hợp với client giả, `DEMO_ACTIONS` tắt.
- [ ] 5.5 `approval-jobs.ts` `execute` kiểm lại `resolveGrant` (D9), dựng `ToolContext` (mở khoá connection) cho hành động connector. Kiểm: test tích hợp — đồng ý sau khi hạ quyền xuống `read` → không ghi, `Approval` Lỗi, `Task failed/permission_denied`, người giao việc nhận câu lỗi quyền, không có `grant.notify`; gỡ kết nối rồi đồng ý → không ghi; đồng ý bình thường → client giả nhận đúng một lần ghi; Google lỗi khi ghi → `Task` Lỗi, không ghi lại.

## 6. Thư và câu chữ

- [ ] 6.1 `packages/mail` `permissionDeniedTemplate`; `TASK_TEXTS.permissionDenied`, câu lỗi Google cố định (D3) trong `packages/core` (tiếng Việt, một nơi). Kiểm: unit — template không chứa tên file / giá trị, có link `?tab=grants`.

## 7. Giao diện

- [ ] 7.1 `apps/web/src/lib/connectors.ts` (query / mutation), `i18n/connectors.vi.ts`; route `/connectors` + mục điều hướng chỉ Owner / Admin. Kiểm: unit helper; typecheck.
- [ ] 7.2 Trang Connector (D11): chưa kết nối (hướng dẫn 3 bước, ô dán khoá) / đã kết nối ("Đã cấu hình", email + Sao chép, trạng thái, Kiểm tra lại, Thay khoá, Gỡ kết nối có xác nhận), danh sách file, "Thêm file" với lỗi `not_shared` có email. Kiểm: Playwright — Admin kết nối (API Google giả trong server e2e), thêm file, gỡ; khoá không hiện lại sau khi lưu; Trưởng phòng không thấy mục Connector và vào `/connectors` nhận trang không có quyền.
- [ ] 7.3 Tab "Quyền dữ liệu" trên hồ sơ worker (`?tab=grants`): bảng file · mức · người cấp · ngày; Owner / Admin thêm / đổi mức / thu hồi, ghi chú cho "Ghi" và "Soạn nháp"; người khác chỉ xem; worker Nghỉ việc chỉ banner. Kiểm: Playwright theo vai trò; chọn "Ghi" hiện ghi chú rủi ro cao.
- [ ] 7.4 Thẻ duyệt hành động Sheets trong hộp duyệt / web chat dùng `summarize`. Kiểm: Playwright — `Approval` ghi Sheets hiện tên file, trang, dải, giá trị.

## 8. Kiểm tra toàn bộ

- [ ] 8.1 `pnpm lint && pnpm typecheck && pnpm test && pnpm test:int && pnpm e2e`; `openspec validate add-connector-google-sheets --strict`. Kiểm: tất cả xanh.
- [ ] 8.2 Kiểm tra tay trên staging với một Google Sheets thật (service account thử của Harry): kết nối, thêm file, cấp `read` → worker đọc được; hỏi worker ghi → bị chặn, `Task` Lỗi, người quản lý nhận thư; cấp `write` → ghi tạo `Approval`, đồng ý → ô đổi đúng; `/api/connectors` không có khoá. Kiểm: ghi kết quả vào mô tả PR code.
