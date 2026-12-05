# Design: add-connector-google-sheets (change 9)

## Context

Lý do và phạm vi: xem proposal.md. Hiện trạng liên quan:

- **Danh mục hành động** (`packages/core/src/approvals/actions.ts`, change 7): `ActionDefinition` có `toolName`, `toolInput` (JSON Schema), `params` (Zod), `risk`, `conditions`, `summarize`, `execute(params, { signal })`. `ACTION_CATALOG` chỉ có `demo.send`; `workerActions()` chưa lọc theo quyền ("Change 9 / 10 filter by the worker's grants"). `execute` **không có ngữ cảnh** (công ty, worker, thông tin xác thực).
- **Vòng lặp** (`apps/runner/src/runtime/loop.ts`): mỗi bước, trong một giao dịch `withCompany`, lời gọi hành động qua `runActionTool` (Zod → `evaluate` → chạy / `Approval`); tool khác qua `runSkillTool`; tool lạ → lỗi cho mô hình, vòng lặp tiếp tục. Nhãn dữ liệu (`TOOL_VISIBILITY`) quyết định gửi riêng (#152).
- **Thực hiện sau duyệt** (`apps/runner/src/approval-jobs.ts` `execute`): `approved → executing`, kiểm trạng thái worker, `runAction(action, payload)` ngoài giao dịch, `Task` Xong / Lỗi (`stop_reason='error'`).
- **`wrapData(source, content)`** (`packages/core/src/runtime`): nguồn chỉ được `[a-z0-9:/._-]`, vô hiệu `<data` / `</data` trong nội dung.
- **`packages/crypto`** `createSecretBox(key).seal(secret, aad)` / `open(...)`: bản mã gắn chỗ lưu (AAD). Token bot Telegram đã dùng cách này.
- **Báo người quản lý**: Telegram riêng nếu được, không thì email — đã có ở `schedule.notify` (change 8) và `approval.notify` (change 7).
- Chưa có `packages/connectors`, chưa có `googleapis` trong lockfile. `CLAUDE.md` cho phép `googleapis`.
- **Chưa có bản vẽ** `docs/design/screens/connectors.html` (issue #10 bước 0); Harry chọn propose với giao diện mô tả bằng chữ (D11).

## Goals / Non-Goals

**Goals:**
- Khung connector mà change 10 (email) chỉ cần thêm một gói + một dòng đăng ký.
- Quyền kiểm tra trong code **trước mỗi lần gọi**, từ cơ sở dữ liệu, kể cả lúc thực hiện hành động đã duyệt.
- Không có đường nào để thông tin xác thực ra API, log, `AuditEvent` hay mô hình.
- Một công ty không bao giờ đọc được file của công ty khác, kể cả khi biết id file.
- Test không gọi Google thật (client giả theo giao diện).

**Non-Goals:**
- MCP server thật (stdio / HTTP), connector bên thứ ba do khách tự thêm, MCP SDK.
- OAuth của người dùng Google (cần Google duyệt app cho scope nhạy cảm) — sau MVP.
- Google Drive (v0.2, mục 5), tạo file mới, xoá trang / dòng, định dạng ô, công thức.
- Kiểm duyệt khi mở rộng quyền (FR-09-01 "mở rộng quyền connector") — change 11 `add-review-and-scanner` thêm bước này trước khi quyền có hiệu lực.
- Theo dõi gọi connector bất thường (FR-09-06) — change 11.

## Decisions

### D1. Giao diện connector: "kiểu MCP tool" trong tiến trình (#206)

```ts
// packages/connectors/src/types.ts
type GrantLevel = 'read' | 'draft' | 'write';

interface ConnectorTool<P> {
  name: string;                 // MCP: name ("sheets_read_range")
  description: string;          // MCP: description (tiếng Việt)
  inputSchema: JsonSchemaObject;// MCP: inputSchema
  params: z.ZodType<P>;         // kiểm thật trong code
  level: GrantLevel;            // mức quyền cần
  visibility: 'group' | 'private';     // #152, mặc định private
  resourceParam: keyof P;       // tham số chỉ file (luôn có)
  action?: ActionSpec<P>;       // có khi level là draft / write: label, risk, conditions, summarize, doneText, editable
  run(ctx: ToolContext, params: P): Promise<ToolResult>;  // MCP: content[] → ở đây { ok, text }
}

interface ConnectorDefinition {
  key: string;                  // 'google_sheets'
  label: string;                // 'Google Sheets'
  credentials: z.ZodType<…>;    // dạng khoá dán vào; trường bí mật đánh dấu
  publicInfo(creds): Record<string,string>;   // vd. { serviceAccountEmail }
  verify(creds, signal): Promise<VerifyResult>;
  resource: { parseLink(url): string | null; open(ctx, externalId): Promise<{ title } | OpenError> };
  tools: readonly ConnectorTool<any>[];
}

// packages/connectors/src/registry.ts
export const CONNECTORS = [googleSheets] as const;   // thêm connector = thêm một dòng
```

- `ToolContext` do runtime dựng **sau khi đã kiểm quyền** (D6): `{ companyId, workerId, resource: { id, externalId, title }, grant: { level, draftSheetTitle }, client, signal }`. Tool không tự đọc DB, không tự mở khoá: không có cách gọi Google ngoài file đã kiểm.
- `ACTION_CATALOG` = `demo.send` + mọi tool có `action` của mọi connector đăng ký, chuyển sang `ActionDefinition` bằng một hàm adapter trong `packages/connectors`. `ActionDefinition.execute` đổi chữ ký thành `execute(params, { signal, context })`, `context` là `ToolContext | null` (demo.send bỏ qua). `actionKey` = `<connector>.<tool>` (vd. `google_sheets.sheets_update_cells`).
- Kết quả trả mô hình là văn bản (giống `ToolOutput` hiện có); phần dữ liệu ngoài luôn qua `wrapData`.

**Đã cân nhắc:** (a) chạy mỗi connector như MCP server riêng (stdio) qua MCP SDK — thêm tiến trình, thêm thư viện ngoài danh sách, khó gắn kiểm quyền + duyệt trước mỗi lời gọi; giữ hình dạng MCP để sau này bọc thành server nếu cần. (b) Plugin nạp động từ thư mục (`register(api)` của KnotSync) — linh hoạt nhưng không cần trong MVP (không có connector của khách) và làm danh sách tool khó kiểm tĩnh; giữ ý "điểm cắm" ở dạng một mảng đăng ký.

### D2. Xác thực Google: service account của công ty (#207)

Owner / Admin tạo service account trong Google Cloud của công ty (hướng dẫn từng bước trong app; 3–5 khách đầu Harry làm hộ — #022), tải khoá JSON, dán vào trang Connector, rồi **chia sẻ từng file** cho email service account (quyền Người xem nếu chỉ đọc, Người chỉnh sửa nếu cần nháp / ghi).

- Lưu: `credentials_sealed = seal(JSON khoá, 'connector:<connection id>')`; `public_info = { serviceAccountEmail, projectId }`. Kiểm Zod các trường `type='service_account'`, `client_email`, `private_key` (PEM), `token_uri` = `https://oauth2.googleapis.com/token` (không cho trỏ nơi khác — tránh gửi JWT tới máy lạ).
- Lấy access token: JWT RS256 (`iss`=`client_email`, `scope`=`https://www.googleapis.com/auth/spreadsheets`, `aud`=`token_uri`, 1 giờ) ký bằng `node:crypto` `createSign('RSA-SHA256')`, đổi lấy token tại `token_uri`. Token giữ trong bộ nhớ tiến trình theo `(connectionId, phiên bản khoá)` tới 5 phút trước hết hạn; không lưu DB, không log.
- `verify`: lấy token (khoá sai / bị xoá → `invalid_grant` → "Google không chấp nhận khoá này").
- **Một service account chỉ thuộc một công ty trên toàn platform.** Cùng khoá JSON dán vào công ty A và B thì B đăng ký được file A đã chia sẻ — đúng lỗ hổng của service account chung, dễ xảy ra khi làm hộ khách đầu (#022). Email service account (`client_email` viết thường) **gắn mãi với công ty đầu tiên** kết nối nó: bảng `connector_identities (connector_key, identity, company_id, created_at)`, khoá chính `(connector_key, identity)` không theo công ty, **không bao giờ xoá** — kể cả khi gỡ kết nối hay xoá công ty (file của công ty đó vẫn chia sẻ cho email này trên Google; email đi theo công ty sang người khác là B đọc được file của A). Khi lưu khoá, trong cùng giao dịch: `INSERT … ON CONFLICT DO NOTHING` rồi đọc dòng của email đó — RLS chỉ cho thấy dòng của chính công ty, nên không thấy dòng nào nghĩa là email thuộc công ty khác. Ràng buộc khoá chính kiểm mọi dòng bất kể RLS, nên chặn được cả hai Admin lưu cùng lúc; không cần hàm `SECURITY DEFINER`. Thuộc công ty khác → **409** "Service account này đã được dùng ở nơi khác — hãy tạo service account riêng cho công ty", không lưu gì, không nêu công ty nào. Áp dụng cả khi **Thay khoá**; cùng công ty thay khoá mới của cùng service account, hoặc gỡ rồi kết nối lại, vẫn được.

**Đã cân nhắc:** (a) **service account chung của platform** — dễ cho khách nhất (chỉ chia sẻ file cho một email), nhưng công ty B đăng ký được id file mà công ty A đã chia sẻ cho cùng email đó: không có cách nào chứng minh file thuộc công ty nào → **rò dữ liệu giữa công ty**. Loại. (b) **OAuth của công ty** (nút "Đăng nhập Google") — dễ dùng, nhưng scope `spreadsheets` là scope nhạy cảm: app phải qua Google xác minh (vài tuần, cần chính sách bảo mật, video), và token thuộc một người — người đó nghỉ việc thì worker mất quyền. Để sau MVP, cùng giao diện `ConnectorDefinition`. (c) Scope `drive.file` — chỉ thấy file do app tạo, không dùng được file có sẵn của khách.

### D3. Client Google Sheets mỏng bằng `fetch`, không dùng `googleapis`

Chỉ cần 5 lời gọi Sheets API v4: `spreadsheets.get` (tên file, danh sách trang — `fields=properties.title,sheets.properties(sheetId,title)`), `values.get`, `values.update`, `values.append`, `batchUpdate` (`addSheet` cho trang nháp). Client ~150 dòng (`packages/connectors/src/google-sheets/client.ts`) như client Zalo (#014); timeout theo `signal` của `Task` / `ACTION_TIMEOUT_MS`.

- Lỗi Google ánh xạ sang mã nội bộ: 401 / `invalid_grant` → `auth_failed` (kết nối chuyển `needs_check`), 403 → `not_shared`, 404 → `not_found`, 400 "Unable to parse range" → `bad_range`, 429 / 5xx → `unavailable` (không tự thử lại trong MVP). Mô hình chỉ nhận câu cố định theo mã (spec "Lỗi từ Google"); nội dung lỗi thô của Google không vào log (có thể chứa giá trị ô) — log chỉ ghi mã + status.
- Test: giao diện `SheetsClient` + client giả trong bộ nhớ (trang, ô, lời gọi đã nhận) cho mọi test runtime / API; một test unit ký JWT bằng khoá RSA sinh trong test và kiểm chữ ký bằng khoá công khai.

**Đã cân nhắc:** `googleapis` (được phép trong `CLAUDE.md`) — gói rất lớn (vài chục MB, hàng trăm API) cho 5 lời gọi, kéo theo `google-auth-library`, `gaxios`; khó giả trong test bằng giao diện riêng. Nếu review muốn dùng thư viện chính thức để bớt mã ký JWT, đổi trong `client.ts` không ảnh hưởng phần khác. **Harry đã chốt: client mỏng bằng `fetch`** (0.2 #214).

### D4. Dữ liệu

```
connector_connections  (company_id, id, connector_key, status 'active'|'needs_check',
                        credentials_sealed text, public_info jsonb, created_by, updated_by,
                        checked_at, created_at, updated_at)
                        UNIQUE (company_id, connector_key)
connector_identities   (connector_key, identity, company_id, created_at)
                        PRIMARY KEY (connector_key, identity)   -- toàn platform, không xoá (D2)
connector_resources    (company_id, id, connection_id FK ON DELETE CASCADE, external_id,
                        title text, added_by, created_at)
                        UNIQUE (connection_id, external_id)
worker_grants          (company_id, id, worker_id FK, resource_id FK ON DELETE CASCADE,
                        level 'read'|'draft'|'write', granted_by, created_at, updated_at)
                        UNIQUE (worker_id, resource_id)
grant_denials          (company_id, task_id PK FK, tool, created_at, notified_at)   -- D8
tasks.stop_reason      + 'permission_denied' (mở rộng CHECK, migration chỉ thêm)
```

- Mọi bảng `company_id NOT NULL`, RLS ENABLE + FORCE, khoá ngoại kép `(company_id, id)` như các bảng trước để không trỏ chéo công ty.
- Thay khoá (Admin dán khoá mới) **cập nhật** dòng cũ (giữ id → file và quyền giữ nguyên, spec "Kết nối thứ hai"); bản mã mới seal lại với cùng AAD. Khoá của service account khác thì các file chưa chia sẻ cho email mới sẽ báo `not_shared` khi dùng — trang Connector hiện cảnh báo "email service account đã đổi, hãy chia sẻ lại các file".
- `title` của file là dữ liệu ngoài: web hiển thị như chữ (React tự thoát); đưa cho mô hình thì bọc `wrapData`.
- Tên trang nháp **không lưu**: luôn tính `Nháp – <tên worker hiện tại> (<4 ký tự đầu id worker>)` (D7).
- `connector_identities` có RLS như mọi bảng (công ty chỉ thấy dòng của mình); **không** có khoá ngoại cascade về `companies` và không có đường xoá nào trong code (D2). Chỉ chứa email service account, không có bí mật.

### D5. Ai làm gì (ma trận quyền)

| Quyền code | Hàng ma trận | Owner | Admin | Trưởng phòng | Nhân viên |
|---|---|:-:|:-:|:-:|:-:|
| `connector.manage` | Kết nối kênh chat, connector (đã có) | ✓ | ✓ | — | — |
| `grant.manage` | **Cấp quyền connector cho worker** (mới, #209) | ✓ | ✓ | — | — |
| (theo `worker.view`) | Xem quyền dữ liệu của worker | ✓ | ✓ | phòng mình | phòng mình |

**Harry đã chốt** (0.2 #216): Trưởng phòng **chưa** cấp được quyền connector, kể cả `read`, vì `write` là rủi ro cao và chưa có kiểm duyệt (change 11); xem lại ở change 11. Danh sách file (`GET /api/connectors/google-sheets/files`) chỉ Owner / Admin; người xem hồ sơ worker thấy tên file **của các quyền** worker đó có.

### D6. Kiểm quyền trước mỗi lần gọi (#211)

Một hàm duy nhất `resolveGrant(tx, { workerId, resourceId, level })` (`packages/db`) đọc trong giao dịch hiện tại: `worker_grants` ⨝ `connector_resources` ⨝ `connector_connections` theo RLS → `{ ok, resource, grant, connection }` hoặc `{ denied: 'no_grant' | 'level' | 'connection' }`. Thứ tự trong vòng lặp cho một lời gọi tool connector:

1. Tên tool thuộc connector đăng ký? Không → như tool lạ (lỗi cho mô hình, tiếp tục).
2. Zod `params` (strict). Sai → lỗi tham số cho mô hình, tiếp tục (như change 7). Id file không phải uuid → sai tham số.
3. `resolveGrant` với mức của tool. **Bị chặn** → dừng (D8). `resourceId` không thuộc công ty → RLS không thấy dòng → `no_grant` → cũng là lỗi quyền (không phân biệt "không tồn tại" với "của công ty khác").
4. Kết nối `needs_check` → lỗi "Kết nối cần kiểm tra lại" cho mô hình, tiếp tục (không phải lỗi của worker).
5. Tool đọc → chạy ngay (ngoài giao dịch, như hành động không cần duyệt), kết quả bọc dữ liệu, `read.push('private')`.
6. Tool hành động → payload lưu = params của mô hình + `resourceTitle` do **code** điền từ bước 3 (chỉ để tóm tắt; không phải tham số mô hình được đặt) → `evaluate` → chạy / `Approval` như change 7.

**Kiểm cả bước trước khi quyết bất cứ gì.** Change 7 quyết hành động trong giao dịch của bước (ghi `AuditEvent action.started`) rồi chạy chúng sau khi commit, kể cả khi lời gọi sau trong bước dừng vòng lặp. Với lỗi quyền điều đó không được xảy ra, nên giao dịch của bước chạy **hai lượt**: lượt 1 kiểm bước 1–3 cho **mọi** lời gọi tool connector của bước (không chạy gì, không ghi gì); có lời gọi bị chặn → chỉ ghi lỗi quyền (D8), **không** lời gọi nào của bước được quyết hay chạy (kể cả `demo.send` không cần duyệt, kể cả tool đọc / kỹ năng), không có `action.started`. Không có lời gọi bị chặn → lượt 2 chạy như change 7 (bước 4–6, hành động, kỹ năng). Bị chặn trong lượt 1 dựa trên đúng dữ liệu lượt 2 sẽ thấy vì cùng giao dịch.

Danh sách tool đưa cho mô hình (`buildConnectorTools(grants)`) chỉ để mô hình biết dùng gì; **không** dùng cho kiểm quyền. Danh sách file được cấp (id, mức, tên bọc dữ liệu) đưa trong `sheets_list_files`, không nhét vào prompt hệ thống.

### D7. "Soạn nháp" với Sheets (#210)

- Tool nháp không có tham số trang: code tự đặt trang = `Nháp – <tên worker> (<4 ký tự đầu id worker>)`, vd. `Nháp – Mai (a1b2)`. Tên worker bỏ ký tự `' [ ] : * ? / \` mà Google cấm rồi cắt sao cho cả tên trang ≤ 100 ký tự; phần id worker giữ hai worker có tên giống nhau sau khi cắt / bỏ ký tự (vd. "Mai" và "Mai?") không ghi chung một trang. Chưa có → `addSheet` rồi ghi. Dải trong `sheets_draft_update_cells` là dải A1 **không có tên trang**; Zod từ chối chuỗi có `!`.
- Worker đổi tên → lần ghi sau dùng trang tên mới (trang cũ để nguyên, người dùng tự xoá).
- Ghi nháp là `ActionDefinition` `risk: 'normal'`, `conditions: ['always']`, không có quy tắc Bắt buộc. **Harry đã chốt** (0.2 #215): worker Nháp / Thử việc vẫn cần người quản lý duyệt (#183); Chính thức chạy ngay trừ khi có quy tắc.
- Một trang có sẵn trùng tên `Nháp – Mai (a1b2)` do người dùng tạo vẫn bị ghi vào: chấp nhận (tên đủ riêng); trang Connector ghi rõ quy ước này.

**Đã cân nhắc:** (a) tạo **file nháp riêng** — service account tạo file nằm trong Drive của service account, người dùng không thấy, hết dung lượng 15 GB; loại. (b) "draft" = ghi đề xuất chờ duyệt rồi mới ghi thật — trùng với `write` + quy tắc duyệt, không cần mức riêng. (c) Không coi ghi nháp là hành động (không bao giờ cần duyệt) — #183 nói mọi tool ghi dữ liệu khi Thử việc cần duyệt; loại (#215).

### D8. Lỗi quyền dừng `Task` (FR-04-03, #211)

- Lời gọi bị chặn ở bước D6.3 (trong giao dịch của bước): ghi `AuditEvent grant.denied` (`fields: ['tool:<tên>', 'need:<mức>', 'have:<mức|none>']`, không id file ngoài, không tên file), `Task` → `failed`, `stop_reason = 'permission_denied'`, **cùng giao dịch** gửi job `grant.notify {companyId, taskId}`. Các lời gọi khác trong cùng bước **không chạy** (kể cả đọc), và **không hành động nào của bước được quyết** — nhờ lượt kiểm trước ở D6, nên không có `action.started` và không có gì chạy sau commit. Vòng lặp trả `{ kind: 'denied' }`, runner gửi câu cố định cho người giao việc (`TASK_TEXTS.permissionDenied`) qua đúng kênh như câu "đã dừng" hiện có.
- `grant.notify`: người quản lý worker — Telegram riêng khi được (cùng điều kiện #182), không thì email (`permissionDeniedTemplate`: tên worker, tên tool tiếng Việt, mức cần / mức có, link hồ sơ worker tab Quyền dữ liệu; **không** tên file, không giá trị). Một lần mỗi `Task`: bảng nhỏ `grant_denials (company_id, task_id PK, tool, created_at, notified_at)` ghi cùng giao dịch chặn; job chỉ gửi khi `notified_at IS NULL` rồi đặt nó (chống gửi hai lần khi job chạy lại).
- **`Task` theo lịch** (change 8): `failed/permission_denied` đi qua `settleScheduledTask` như mọi lỗi khác → **tính vào chuỗi lỗi liền**, lần thứ ba tự tắt lịch. Người quản lý nhận tin báo lỗi lịch đã có (câu nêu lý do "worker thiếu quyền dữ liệu"); **không** gửi `grant.notify` riêng cho `Task` theo lịch (ghi `grant_denials` với `notified_at` = lúc chặn) — một tin mỗi lần chạy, và hết sau khi lịch tự tắt, không báo mỗi ngày mãi.
- Tool lạ (không thuộc connector nào) **vẫn** chỉ là lỗi cho mô hình như cũ — tránh dừng việc vì mô hình gõ nhầm tên.

**Đã cân nhắc:** trả lỗi cho mô hình và để nó tiếp tục (vd. chuyển sang ghi nháp) — mềm hơn, nhưng FR-04-03 nói rõ `Task` ghi lỗi quyền và báo người quản lý; lời gọi vượt quyền thường là dấu hiệu chỉ dẫn bị chen (prompt injection) hoặc cấu hình thiếu — dừng là an toàn.

### D9. Thực hiện sau duyệt kiểm lại quyền (#213)

`execute` trong `approval-jobs.ts`, trong giao dịch `approved → executing`: với hành động connector, gọi `resolveGrant` với mức của tool. Bị chặn → `Approval` `failed` (`result_text` = câu lỗi quyền), `Task` `failed/permission_denied`, `AuditEvent grant.denied`, job `sync` (câu cho người giao việc) — **không** gửi `grant.notify` (người quản lý vừa đổi quyền / duyệt, không cần báo lại). Được → mở khoá connection, dựng `ToolContext`, chạy ngoài giao dịch như hiện có.

### D10. Đọc và giới hạn (#212)

- `sheets_read_range { file, sheet, range }` → `values.get` với `valueRenderOption=FORMATTED_VALUE` (giá trị như người dùng thấy, không lộ công thức). Kết quả: dòng tiêu đề `Trang: <tên> · Dải: <dải thật Google trả>` + bảng TSV (tab / xuống dòng trong ô đổi thành khoảng trắng), tất cả trong `wrapData('sheets:<resource uuid>', …)`. Cắt ở 2.000 ô hoặc 32 KB (byte UTF-8), ghi chú "đã cắt, đọc tiếp từ <ô>" nằm **ngoài** phần dữ liệu.
- `sheets_list_files {}` → mỗi file: id, mức, tên file và danh sách trang (`spreadsheets.get` nhẹ) — tên bọc dữ liệu; file lỗi `not_shared` hiện "(không mở được)".
- Ghi: `values.update` / `values.append` với `valueInputOption=RAW` (không công thức, không đoán ngày / số), `insertDataOption=INSERT_ROWS`. Zod: ≤ 200 dòng, ≤ 2.000 ô, ô ≤ 5.000 ký tự, giá trị là chuỗi / số / boolean / null.
- `TOOL_VISIBILITY` mở rộng theo `visibility` khai báo của tool (D1): mọi tool Sheets `private`.

### D11. Giao diện (mô tả bằng chữ, chưa có bản vẽ)

Theo hệ thiết kế hiện có (Bright Blue Base, `docs/design/screens/_shared.css`); chuỗi trong `i18n/connectors.vi.ts`.

- **Trang Connector** `/connectors`, mục điều hướng "Connector" chỉ Owner / Admin. Thẻ Google Sheets:
  - Chưa kết nối: 3 bước hướng dẫn (tạo service account, tải khoá JSON, dán vào) + ô dán khoá (textarea, không hiện lại sau khi lưu) + "Kết nối".
  - Đã kết nối: nhãn "Đã cấu hình", email service account + nút Sao chép, trạng thái (Hoạt động / Cần kiểm tra lại), lần kiểm tra cuối, nút "Kiểm tra lại", "Thay khoá", "Gỡ kết nối" (hộp xác nhận nêu số file và số quyền sẽ mất, và nhắc: "Service account này vẫn gắn với công ty bạn. Nếu không dùng nữa, hãy gỡ chia sẻ các file và xoá service account trong Google Cloud.").
  - Danh sách file: tên, người thêm, số worker có quyền, "Gỡ". "Thêm file" mở hộp dán link; lỗi `not_shared` hiện câu có email service account + nút Sao chép.
- **Tab "Quyền dữ liệu"** trên hồ sơ worker (`?tab=grants`): bảng file · mức (Đọc / Soạn nháp / Ghi) · người cấp · ngày. Owner / Admin: chọn mức bằng select, "Thêm quyền" (chọn file đã đăng ký + mức), "Thu hồi". Chọn "Ghi" hiện ghi chú "Rủi ro cao — mỗi lần ghi luôn cần người duyệt". "Soạn nháp" hiện "Chỉ ghi vào trang 'Nháp – <tên worker>' trong file". Người khác chỉ xem. Worker Nghỉ việc: banner, không có nút.
- **Thẻ duyệt** (hộp duyệt, Telegram, web chat) dùng `summarize` của tool: "Ghi vào <tên file> · trang <trang> · <dải>" + tối đa 10 dòng giá trị đầu.

Khi có `connectors.html`, lệch so với mô tả này sửa bằng `/opsx:update` trước khi làm nửa 2.

### D12. API

| Method | Đường dẫn | Quyền | Ghi chú |
|---|---|---|---|
| GET | `/api/connectors` | `connector.manage` | danh sách connector đăng ký + trạng thái kết nối (chỉ public info) |
| PUT | `/api/connectors/:key` | `connector.manage` | dán khoá → verify → lưu; 400 tên trường thiếu (không lặp nội dung), 422 Google từ chối |
| POST | `/api/connectors/:key/verify` | `connector.manage` | kiểm tra lại |
| DELETE | `/api/connectors/:key` | `connector.manage` | xoá kết nối + file + quyền (cascade), `AuditEvent` |
| GET/POST | `/api/connectors/:key/resources` | `connector.manage` | POST `{ link }` → `parseLink` → `open` → 201 / 400 / 409 / 422 |
| DELETE | `/api/connectors/:key/resources/:id` | `connector.manage` | |
| GET | `/api/workers/:id/grants` | `worker.view` | |
| PUT | `/api/workers/:id/grants/:resourceId` | `grant.manage` | `{ level }`; worker Nghỉ việc → 409 |
| DELETE | `/api/workers/:id/grants/:resourceId` | `grant.manage` | |

Thân yêu cầu PUT khoá **không** đi qua logger của Fastify (`redact` đường dẫn body + tắt log body cho route này); lỗi Zod chỉ trả đường dẫn trường. Một test tích hợp duy nhất gọi mọi route trên với khoá mẫu và khẳng định chuỗi `private_key` (và phần thân PEM) không xuất hiện trong bất kỳ phản hồi, dòng log thu được, `audit_events` nào.

## Risks / Trade-offs

- **Khó cài đặt cho SME** (tạo service account) → hướng dẫn từng bước trong app, Harry làm hộ khách đầu (#022); OAuth sau MVP khi có app đã xác minh.
- **Service account đọc được mọi file khách chia sẻ cho nó** → platform chỉ gọi file đã đăng ký + có quyền; Google còn chặn lớp thứ hai (file không chia sẻ thì không mở được).
- **Nội dung Sheets có thể chen chỉ dẫn** → bọc dữ liệu (giảm rủi ro) + kiểm quyền trong code + ghi `write` luôn cần duyệt (chặn thật).
- **Ghi công thức để rút dữ liệu** (`IMPORTXML`, `HYPERLINK`) → `RAW` luôn; đọc dùng `FORMATTED_VALUE`.
- **Duyệt ghi dựa trên dữ liệu đã cũ** (ô đổi giữa lúc tạo `Approval` và lúc duyệt) → chấp nhận trong MVP; thẻ duyệt ghi rõ thời điểm tạo.
- **Đổi khoá sang service account khác** làm file thôi mở được → cảnh báo trên trang Connector (D4).
- **Change lớn** (khung + Sheets + quyền + giao diện) → chia apply làm hai nửa (tasks.md); nếu nửa 1 vượt một buổi, tách giao diện thành change riêng.

## Migration Plan

Migration 0014 chỉ thêm (bảng mới, mở rộng CHECK `stop_reason`). Bản trước chạy trên schema mới không đọc các bảng này. Rollback bằng `scripts/deploy.sh --rollback` (bản trước bỏ qua bảng mới). Không có dữ liệu cũ cần chuyển.
