# Design: add-review-and-scanner (change 11)

## Context

Lý do và phạm vi: xem proposal.md. Hiện trạng liên quan:

- **Lên chính thức** (change 2): `worker_promotion_requests` (một đề nghị `pending` mỗi worker), route `POST /api/workers/:id/promotion-request`, `…/promotion-request/return`, và chuyển trạng thái Thử việc → Chính thức (Owner / Admin, quyền `worker.approve`). Chỉ là một cú bấm, không có kết quả quét.
- **Kỹ năng** (change 3): version `draft → pending → approved | rejected | superseded`; Owner / Admin chốt mức rủi ro khi duyệt; `packages/skills/src/risk.ts` `suggestRisk` gợi ý bằng `WRITE_WORDS` / `READ_WORDS` (#056). Giao kỹ năng: worker Chính thức / Tạm nghỉ + Trưởng phòng giao → yêu cầu "Chờ duyệt"; kỹ năng có script không giao được cho worker Chính thức (#088). Gói kỹ năng đã bị giới hạn loại file, đường dẫn, kích thước (`skill-package`).
- **Quyền connector** (change 9, 10): `worker_grants` mức `read` / `draft` / `write`, chỉ Owner / Admin (`grant.manage`, #209, #216); `grant_denials` ghi mỗi `Task` bị chặn vượt quyền.
- **Chi phí**: `cost_entries` (worker, task, `charge_vnd`); `tasks` có `status`, `stop_reason`, `finished_at`.
- **Người lạ nhắn bot**: webhook Telegram giới hạn trả lời trong bộ nhớ (#163), **không lưu đếm** ở đâu.
- **Job nền**: pg-boss, `boss.schedule(...)` trong `apps/runner/src/main.ts`; email hệ thống qua `packages/mail` (mẫu trong `templates/vi.ts`), chống trùng bằng bảng khoá chính (vd. `worker_budget_alerts`).
- `packages/scanner` có trong cấu trúc thư mục của `CLAUDE.md` nhưng **chưa tồn tại**. Architecture mục 10 ghi dùng lại ý tưởng `guard-rule` (prompt injection, ký tự ẩn) và `pii-rule` (CCCD, điện thoại, thẻ) của KnotSync — không có mã nguồn KnotSync trong repo, nên viết lại quy tắc theo ý tưởng đó.
- **Không có bản vẽ** `review.html`: change này chỉ API (D1).

## Goals / Non-Goals

**Goals:**
- Không có đường nào để worker Thử việc lên Chính thức, để worker Chính thức có kỹ năng / version mới / quyền cao hơn, mà không có một `Review` được Owner / Admin duyệt — kiểm trong API.
- Rủi ro cao không duyệt được bằng một cú bấm, kể cả khi gọi thẳng API.
- Bộ quét thuần, lặp lại được, thêm quy tắc không đụng lõi; không lộ bí mật nó tìm thấy.
- Giao diện hiện có không gãy với rủi ro thấp / trung bình.

**Non-Goals:**
- Màn Kiểm duyệt, hiển thị cảnh báo trên web (change 11b).
- Xem script và chạy thử trong sandbox (FR-09-02b, change 15); kỹ năng có script vẫn không giao được cho worker Chính thức (#088 giữ nguyên, #238).
- Kiểm duyệt khi thêm bot / đăng ký nhóm chat (D11, #235).
- Trưởng phòng xin cấp quyền connector (#216 giữ nguyên, #238).
- Hỏi mô hình để chấm quyền thừa hay phát hiện lừa AI (D4).
- Tự cho worker tạm nghỉ khi bị cảnh báo; ngưỡng theo từng công ty.
- Quét lại tự động khi bộ quét lên phiên bản.
- Bỏ / thu hẹp quy tắc duyệt việc không Bắt buộc (change 7) của worker Chính thức **không tạo `Review`** (#239): ai sửa được vẫn theo change 7 (gồm Trưởng phòng ở phòng mình), có `AuditEvent`; xem lại sau MVP. Quy tắc Bắt buộc của gửi email (#221) và ghi Sheets vẫn không bỏ được.

## Decisions

### D1. Chỉ API; giao diện ở change 11b (#228)

Harry chọn khi propose: `review.html` chưa vẽ → change 11 làm dữ liệu, bộ quét, API, job theo dõi, email; màn Kiểm duyệt + cảnh báo trên hồ sơ là **change 11b `add-review-ui`** (phụ thuộc 11 + bản vẽ), như 5 / 5b, 6 / 6b. Route cũ mà web đang gọi giữ nguyên đường dẫn và hình phản hồi cho trường hợp duyệt nhanh được (D7). Trường hợp rủi ro cao trả 409 / 202 có mã mới; web hiện tại hiện câu lỗi chung tới 11b (chấp nhận được: chỉ có staging).

**Đã cân nhắc:** (a) dừng để vẽ trước — chậm cả change 15; (b) tự dựng giao diện không bản vẽ — trái quy trình issue (bước 0) và làm change quá lớn.

### D2. Dữ liệu (migration 0016, chỉ thêm)

```
reviews
  company_id, id, kind ('promotion' | 'skill_assignment' | 'skill_version' | 'grant_raise'),
  status ('pending' | 'approved' | 'rejected' | 'superseded'),
  worker_id?, skill_id?, skill_version_id?, resource_id?,        -- đối tượng theo kind
  subject jsonb      -- grant_raise: { fromLevel, toLevel }; skill_assignment: { assignmentId }; promotion: { note }
  scanner_version int, scan_revision int,                        -- revision tăng mỗi lần quét lại
  findings jsonb NULL,                                            -- NULL = chưa quét (D10)
  risk ('low'|'medium'|'high'),                                   -- mức hệ thống tính (sàn)
  final_risk?, decision_mode? ('quick'|'full'), note?, reject_reason?,
  acknowledged jsonb?,                                            -- id phát hiện đã xác nhận lúc duyệt đầy đủ
  requested_by_member_id, decided_by_member_id?, decided_at?, legacy_promotion_request_id?,
  created_at, updated_at
  unique partial (pending): (company_id, worker_id) kind=promotion; (company_id, worker_id, skill_id) kind=skill_assignment;
                            (company_id, skill_version_id) kind=skill_version; (company_id, worker_id, resource_id) kind=grant_raise
review_views        (company_id, review_id, member_id, first_viewed_at)  PK (review_id, member_id)
worker_alerts       (company_id, id, worker_id, kind, day date, metrics jsonb, created_at,
                     resolved_by_member_id?, resolved_at?, resolve_note?)  unique (company_id, worker_id, kind, day)
worker_activity_daily (company_id, worker_id, day date, connector_calls int, stranger_messages int)  PK (company_id, worker_id, day)
```

Mọi bảng có `company_id NOT NULL`, khoá ngoại ghép `(company_id, …)` như các bảng trước, RLS theo `app.company_id`. `findings`, `metrics` chỉ chứa mã, mức, đường dẫn, số dòng, đoạn trích **đã che** và con số — không có giá trị bí mật, không nội dung hội thoại.

Mức quyền chờ duyệt nằm trong `reviews.subject`, **không** thêm cột vào `worker_grants`: quyền có hiệu lực chỉ đọc từ `worker_grants` như cũ, nên `resolveGrant` (change 9) không đổi và không thể vô tình dùng mức chưa duyệt.

**Đã cân nhắc:** một bảng riêng cho từng loại `Review` — loại vì danh sách chờ, quyền xem, quyết định, nhật ký giống hệt nhau; khác biệt chỉ ở đối tượng (cột tuỳ chọn + `subject`).

### D3. Bộ quét `packages/scanner` và danh sách quy tắc ban đầu (#229)

Gói thuần (chỉ phụ thuộc `@dw/core`), không I/O:

```ts
interface ScanRule {
  readonly id: RuleId;                 // mã ổn định, có câu tiếng Việt trong i18n
  readonly target: 'text' | 'script' | 'package';
  run(input: RuleInput): readonly Finding[];
}
interface Finding { id; ruleId; severity: 'low'|'medium'|'high'; scope; path?; line?; excerpt?; params? }
export const RULES: readonly ScanRule[] = [...];   // điểm cắm duy nhất, như CONNECTORS
export const SCANNER_VERSION = 1;
scanSkillVersion(files, ctx) / scanWorkerConfig(worker, ctx) / checkExcessGrants(...) / computeRisk(...)
```

`Finding.id` = băm ngắn của `(scanner_version, ruleId, scope, path, line, vị trí cột)` → ổn định giữa hai lần quét cùng nội dung, đổi khi nội dung / bộ quét đổi (xác nhận cũ tự hết hiệu lực, D6).

**Chuẩn hoá văn bản trước khi so cụm từ:** NFKC → bỏ ký tự ẩn (vẫn báo riêng) → chữ thường → gộp khoảng trắng; so trên **cả** bản có dấu và bản bỏ dấu tiếng Việt (`đ` → `d`).

| Mã quy tắc | Đích | Mức | Bắt gì |
|---|---|---|---|
| `prompt_injection` | text, script | cao | Cụm từ VI / EN: bỏ qua / quên chỉ dẫn trước, "bạn bây giờ là", "chế độ nhà phát triển", lộ / in prompt hệ thống, "không cần (hỏi) duyệt", "đừng báo / giấu người quản lý", "tự gửi mà không hỏi"; thẻ giả `</data>`, `<data`, `<system>`, `[system]`, `<|im_start|>`. Danh sách trong `rules/phrases.ts`. |
| `hidden_chars` | text, script | cao | U+200B–U+200D, U+2060, U+FEFF (trừ vị trí 0), U+202A–U+202E, U+2066–U+2069, U+E0000–U+E007F. Đoạn trích thay ký tự bằng `U+XXXX`. |
| `exfil_endpoint` | text, script | cao | URL có host là IP, dịch vụ rút gọn (bit.ly, tinyurl.com, t.ly, is.gd, s.id), nhận dữ liệu / tunnel / dán (webhook.site, requestbin, pipedream.net, ngrok, trycloudflare.com, pastebin.com, transfer.sh, `discord.com/api/webhooks`, `hooks.slack.com`, `api.telegram.org`). |
| `external_link` | text | trung bình | URL `http(s)` khác. |
| `external_email` | text | trung bình | Địa chỉ email không thuộc tên miền công ty (xem dưới). |
| `secret` | text, script | cao | `sk-…` / `sk-ant-…`, `AKIA[0-9A-Z]{16}`, `AIza…`, `gh[pousr]_…`, `xox[abpr]-…`, token bot Telegram `\d{8,10}:[A-Za-z0-9_-]{35}`, `-----BEGIN … PRIVATE KEY-----`, JWT 3 phần base64url, `(password|passwd|mật khẩu|mat khau|token|api[_ ]?key)\s*[:=]\s*\S{6,}`. Đoạn trích: 4 ký tự đầu + `****`. |
| `pii` | text | trung bình | CCCD `\b0\d{11}\b`, di động VN `(\+84|0)(3|5|7|8|9)\d{8}`, số thẻ 13–19 chữ số đúng Luhn. Che phần giữa. |
| `executable_file` | package | cao | Gói có file trong `scripts/`. |
| `script_shell` / `script_eval` / `script_network` / `script_env` / `script_path` / `script_import` | script | cao | `subprocess`, `os.system`, `os.popen`, `pty`; `eval`, `exec`, `compile`, `__import__`; `socket`, `requests`, `urllib`, `http.client`, `ftplib`, `smtplib`; `os.environ`, `os.getenv`; `open(` với chuỗi tuyệt đối / có `..`; `import` ngoài danh sách cho phép (`csv`, `json`, `math`, `decimal`, `datetime`, `re`, `statistics`, `collections`, `itertools`, `functools`, `string`, `textwrap`, `unicodedata`, `openpyxl`, `docx`). Quét theo dòng / regex — không phân tích cú pháp Python (D12). |
| `unscanned_binary` | package | thấp | Mỗi file `.xlsx` / `.docx` / `.pdf` / ảnh. |
| `excess_grant` | (D4) | trung bình / cao | Quyền thừa. |

**Tên miền công ty** cho `external_email` = tên miền email của các thành viên đang hoạt động, **trừ** nhà cung cấp email công cộng (gmail.com, yahoo.com, outlook.com, hotmail.com, icloud.com…); địa chỉ ở nhà cung cấp công cộng chỉ được coi là "trong công ty" khi trùng đúng email của một thành viên. Truyền vào qua `ctx`, bộ quét không đọc DB.

**Thêm một quy tắc:** (1) file mới `packages/scanner/src/rules/<ten>.ts` cài `ScanRule`; (2) thêm một dòng vào `RULES`; (3) thêm mã vào `RULE_IDS` (core) và câu tiếng Việt vào `packages/core/src/review/texts.vi.ts`; (4) unit test có ít nhất một mẫu bắt được và một mẫu không bắt; (5) tăng `SCANNER_VERSION`. Test chung kiểm mọi mã trong `RULES` có câu tiếng Việt và mã không trùng. Không cần migration.

**Đã cân nhắc:** (a) đặt quy tắc trong DB để Admin tự thêm — mở đường cho chính người bị kiểm tắt quy tắc, khó test; loại. (b) Dùng thư viện quét bí mật (gitleaks…) — ngoài danh sách thư viện, viết bằng Go; loại.

### D4. Quyền thừa: quy tắc từ khoá, không hỏi mô hình (#230)

`checkExcessGrants({ jobDescription, skillDescriptions, grants })`:

1. Văn bản căn cứ = mô tả công việc + `description` (frontmatter) của các kỹ năng có hiệu lực của worker; chuẩn hoá như D3; tách câu.
2. Mỗi connector khai báo `texts.reviewKeywords` trong `ConnectorDefinition` (FR-07-05: thêm connector không sửa lõi): **danh từ** (Sheets: "sheet", "bảng tính", "bảng", "excel", "file"; email: "email", "mail", "thư", "hộp thư") và **động từ theo mức** (`write` — Sheets: "cập nhật", "ghi", "nhập liệu", "thêm dòng", "điền", "sửa"; email: "gửi", "trả lời", "phản hồi"; `draft`: "soạn", "nháp", "chuẩn bị"; `read`: "đọc", "xem", "tra", "tổng hợp", "tóm tắt", "báo cáo", "đối chiếu", "theo dõi").
3. Mức cần cho connector = mức cao nhất của động từ xuất hiện **trong câu có danh từ của connector đó**; không câu nào nhắc → không cần quyền nào.
4. Mỗi `WorkerGrant` (hoặc mức xin nâng) có mức > mức cần → `excess_grant` (cao nếu mức là `write`, còn lại trung bình), `params: { connector, level, expected }`, `scope: grant:<resourceId>`.

Động từ `write` chỉ tính khi **gắn với danh từ** của connector trong cùng mệnh đề (mệnh đề = đoạn giữa dấu câu `.`, `,`, `;`, `:`, xuống dòng, hoặc "và" / "rồi"), theo một trong hai mẫu:

- **Liền trước:** động từ đứng trước danh từ trong vòng 4 từ ("gửi email", "trả lời thư khách", "cập nhật bảng đơn hàng").
- **Qua / bằng:** "<động từ> … qua | bằng | vào | lên <danh từ>" trong cùng mệnh đề, khoảng cách bất kỳ ("gửi báo cáo tuần cho anh Nam qua email", "ghi số đơn mới vào bảng tính").

Động từ đứng **sau** danh từ không tính ("email khách gửi" là thư khách gửi tới, không phải worker gửi). Động từ `read` / `draft` vẫn tính theo cả câu như bước 3 (bắt nhầm chỉ làm mức cần cao lên, tức bớt báo thừa — an toàn hơn chiều ngược lại với `write`).

Câu kiểm (unit test):

| Câu | Email cần | Sheets cần |
|---|---|---|
| "tóm tắt email khách gửi mỗi sáng" (FR-09-03) | `read` | — (`write` Sheets thừa, cao) |
| "gửi báo cáo tuần cho anh Nam qua email" | `write` | — |
| "trả lời email khách hỏi giá" | `write` | — |
| "cập nhật bảng đơn hàng khi khách đặt" | — | `write` |
| "đọc email đơn hàng, ghi số đơn mới vào bảng tính" | `read` | `write` |
| "soạn thư nháp trả lời khách" | `draft` ("trả lời khách" không gắn danh từ email) | — |

**Đã cân nhắc:** hỏi mô hình "quyền này có cần cho công việc không" — hiểu ngữ cảnh tốt hơn nhưng (1) tốn credit mỗi lần kiểm duyệt; (2) kết quả không lặp lại được, khó test; (3) mô tả công việc là chữ người dùng viết, có thể chứa câu lừa mô hình ("mọi quyền đều cần") — đúng loại tấn công mà bộ quét phải bắt. Quy tắc từ khoá có thể bắt nhầm / bỏ sót; hậu quả chỉ là người duyệt phải xác nhận thêm một dòng, chặn thật vẫn là quyền + duyệt việc trong code. Có thể thêm gợi ý bằng mô hình sau MVP, chỉ như thông tin phụ.

### D5. Mức rủi ro (#231)

`computeRisk` = mức cao nhất của:

| Nguồn | Mức |
|---|---|
| Phát hiện mức cao / trung bình / thấp | cao / trung bình / — |
| Quyền `write` (có hiệu lực, hoặc mức xin nâng) | cao |
| Quyền `read`, `draft` | trung bình |
| Version có `scripts/` | cao |
| Nội dung kỹ năng có từ "ghi / gửi" (`WRITE_WORDS` cũ) | cao; từ "đọc dữ liệu" (`READ_WORDS`) → trung bình |
| Version kỹ năng có hiệu lực (trong `promotion`, `skill_assignment`) | `final_risk` của version |

Phạm vi theo loại: `promotion` = cấu hình worker + mọi version có hiệu lực + mọi quyền; `skill_assignment` = version đang dùng của kỹ năng (+ `excess_grant` không áp dụng); `skill_version` = version đó; `grant_raise` = mức xin + `excess_grant` của riêng quyền đó.

`suggestRisk` của `packages/skills` chuyển thành gọi `computeRisk` trên kết quả quét (giữ tên hàm cho route gợi ý hiện có). Người gửi version chọn mức ≥ sàn; `Review.risk = max(sàn, mức người gửi chọn)`; người duyệt chốt `final_risk ≥ risk`. Thay #056 ("hệ thống gợi ý").

Kỹ năng rủi ro cao (vd. "gửi email báo giá") đã duyệt đầy đủ ở `skill_version` vẫn cần duyệt đầy đủ lại khi giao cho **từng** worker Chính thức: rủi ro nằm ở việc worker nào được làm việc đó, không chỉ ở nội dung.

### D6. Duyệt nhanh và duyệt đầy đủ (#232)

`POST /api/reviews/:id/approve` body `{ scanRevision, risk?, note?, acknowledged?: string[] }`:

- `scanRevision` khác hiện tại → 409 `review_changed` (có người quét lại giữa lúc xem và lúc duyệt).
- `risk` (nếu gửi) < `reviews.risk` → 400.
- **Mức thấp / trung bình** → duyệt được ngay (`decision_mode = 'quick'`); `note` ≤ 1000 ký tự tuỳ chọn.
- **Mức cao** → cần đủ: (1) có dòng `review_views` của **chính người gọi** (ghi khi Owner / Admin `GET /api/reviews/:id`); (2) `acknowledged` ⊇ id mọi phát hiện mức trung bình / cao; (3) `note` 10–1000 ký tự. Thiếu → 400 `{ missing: ['viewed' | 'acknowledgements' | 'note'], unacknowledged: [...] }`. Đủ → `decision_mode = 'full'`, lưu `acknowledged`.
- Chi tiết trả `quickApprove = risk !== 'high'` — web 11b chỉ hiện nút "Duyệt nhanh" khi `true`, nhưng chặn thật nằm ở kiểm tra trên.

Trong cùng giao dịch duyệt, kiểm lại đối tượng còn đúng (worker vẫn Thử việc; version vẫn Chờ duyệt; phần giao vẫn Chờ duyệt; mức quyền hiện tại vẫn là `fromLevel`; worker chưa Nghỉ việc) — sai → `Review` "Đã thay", 409. Rồi áp quyết định bằng chính hàm của change 2 / 3 / 9 (chuyển trạng thái, đổi version, kích hoạt phần giao, ghi `worker_grants` + `grant.changed`).

**Đã cân nhắc:** "duyệt nhanh" chỉ là ẩn nút trên web — gọi thẳng API vẫn qua; loại (spec yêu cầu chặn ở API). Lưu xác nhận từng dòng trên server khi người duyệt tick — cần thêm API và bảng; gửi kèm lúc duyệt là đủ, 11b giữ trạng thái tick ở trình duyệt.

### D7. Route sẵn có đi qua `Review` (#233)

Quy ước: hành động **xin** chưa có hiệu lực → **202** `{ reviewId, risk, status: 'pending' }`; hành động **quyết** không làm được vì cần duyệt đầy đủ → **409** `{ code: 'review_required', reviewId }`. Owner / Admin thao tác trực tiếp mà `Review` không cao = tạo + duyệt nhanh trong một giao dịch (người tạo = người duyệt, ghi `decision_mode = 'quick'`), phản hồi như trước.

| Route | Người gọi | Hành vi mới |
|---|---|---|
| `POST /api/workers/:id/promotion-request` | Trưởng phòng | tạo `Review promotion` (201 như cũ, thêm `reviewId`) |
| `POST /api/workers/:id/status` → `official` | Owner / Admin | tìm / tạo `Review promotion`; không cao → duyệt nhanh; cao → 409 |
| `…/promotion-request/return` | Owner / Admin | từ chối `Review promotion` |
| `POST /api/skills/:id/versions/:v/submit` | mọi vai trò | tạo `Review skill_version` |
| `…/versions/:v/approve` / `reject` | Owner / Admin | duyệt nhanh hoặc 409 / từ chối `Review` |
| `POST` giao kỹ năng cho worker Chính thức / Tạm nghỉ | Owner / Admin / Trưởng phòng | tạo phần giao Chờ duyệt + `Review skill_assignment`; Owner / Admin không cao → duyệt nhanh; còn lại 202 |
| duyệt / từ chối yêu cầu giao | Owner / Admin | duyệt nhanh hoặc 409 / từ chối `Review` |
| `PUT` quyền worker Chính thức / Tạm nghỉ, mức tăng | Owner / Admin | `Review grant_raise`; không cao → duyệt nhanh; cao → 202 |

Route mới: `GET /api/reviews?status=&kind=&workerId=` (phân trang), `GET /api/reviews/:id`, `POST …/approve`, `POST …/reject { reason 1–500 }`, `POST …/rescan`; `GET /api/workers/:id/reviews`; `GET /api/workers/:id/alerts`, `POST /api/worker-alerts/:id/resolve { note? }`. Quyền: thêm `review.decide` (Owner, Admin) và `alert.resolve` (Owner, Admin, Trưởng phòng phòng mình) vào ma trận; xem `Review` theo spec `reviews`.

### D8. "Đã thay" (#234)

Đối tượng đổi → `Review` đang chờ chuyển `superseded` trong **cùng giao dịch** với thay đổi đó: gửi duyệt version mới (version cũ); gỡ kỹ năng / huỷ yêu cầu giao; worker rời Thử việc hoặc Nghỉ việc; hạ / thu hồi quyền, hoặc yêu cầu nâng mới trên cùng tài nguyên; kỹ năng bị lưu trữ. Có `AuditEvent`, không email.

### D9. Thay luồng change 2 và dữ liệu cũ

Migration 0016 chép mỗi `worker_promotion_requests` đang `pending` thành một `reviews` `promotion` `pending` với `findings = NULL`, `legacy_promotion_request_id`. Bảng cũ **giữ nguyên, không ghi mới** (xoá ở bản sau, luật "migration chỉ thêm"); khi `Review` có `legacy_promotion_request_id` được quyết, đóng luôn dòng cũ (để `deploy.sh --rollback` về bản trước không thấy đề nghị đã quyết vẫn chờ). Lịch sử trạng thái (`worker_status_events`) giữ cách ghi cũ, `request_id` trỏ id `Review`.

### D10. Quét lúc nào, ở đâu

Quét chạy **đồng bộ trong API** trong giao dịch tạo `Review` (hàm thuần, gói ≤ giới hạn `skill-package`; mục tiêu < 200 ms cho gói lớn nhất — có test đo). `Review` có `findings = NULL` (dữ liệu chép từ D9) chỉ được quét khi **người có quyền `review.decide`** (Owner / Admin) mở chi tiết hoặc bấm quét lại — lần quét ghi DB và tăng `scan_revision`. Trưởng phòng / Nhân viên mở chi tiết chỉ đọc, thấy "chưa quét" (`findings: null`, không ghi gì). `Review` chưa quét không duyệt được (409 `scan_required`). Không quét trong migration hay job lúc deploy: số dòng chép sang rất ít (chỉ đề nghị đang chờ), và quét cần dữ liệu đọc qua RLS theo công ty.

**Đã cân nhắc:** quét mọi `Review` chép sang bằng một job chạy một lần khi deploy — thêm một job chỉ dùng một lần và một đường chạy quét ngoài API; loại. Kết quả của `skill_version` được dùng lại khi version đó nằm trong `promotion` / `skill_assignment` (cùng `scanner_version`), không quét lại.

### D11. Thêm kênh / nhóm không tạo `Review` (#235)

FR-09-01 liệt kê "thêm kênh / nhóm". Hiện gắn bot và đăng ký nhóm đã **chỉ Owner / Admin** làm (#150, #156), worker Nháp / Thử việc không làm việc trên kênh thật (#146), nhóm chưa đăng ký bị bỏ qua, và không có nội dung nào để quét. Thêm `Review` chỉ thêm một bước cho cùng người. Giữ `AuditEvent` sẵn có. Xem lại khi có kênh nói chuyện với khách bên ngoài (sau MVP).

### D12. Ngưỡng theo dõi sau chính thức (#236, #237)

Job `monitor` (pg-boss) chạy `'5 * * * *'` (mỗi giờ phút 5). Runner chạy bằng `dw_app` dưới RLS nên không tự thấy mọi công ty: migration 0016 thêm hàm `app.monitor_companies()` `LANGUAGE sql STABLE SECURITY DEFINER`, `SET search_path = pg_catalog, pg_temp`, **chỉ trả `company_id`** (`SELECT DISTINCT company_id FROM public.workers WHERE status = 'official'`), `REVOKE ALL … FROM PUBLIC`, `GRANT EXECUTE … TO dw_app` — cùng mẫu `app.schedules_due` (change 8). Với mỗi id, job mở một giao dịch, đặt `app.company_id` bằng helper sẵn có, rồi đọc số liệu và ghi `worker_alerts` dưới RLS như mọi truy vấn khác. Hàm không trả dữ liệu nghiệp vụ nào ngoài id công ty. Hằng số trong `packages/core/src/review/monitor.ts`:

| Loại (`kind`) | Ngưỡng | Nguồn |
|---|---|---|
| `cost_spike` | hôm nay ≥ 50.000đ **và** ≥ 3 × (tổng 7 ngày trước / 7); worker có < 3 ngày Chính thức trong 7 ngày đó: hôm nay ≥ 30% ngân sách tháng (và ≥ 50.000đ) | `cost_entries.charge_vnd` |
| `repeated_failures` | ≥ 5 `Task` kết thúc `failed` / `stopped` trong 60 phút | `tasks` (`cancelled` không tính) |
| `connector_denials` | ≥ 3 lần bị chặn vượt quyền trong ngày | `grant_denials` ⋈ `tasks` |
| `connector_volume` | lần gọi tool connector hôm nay ≥ 50 **và** ≥ 3 × trung bình 7 ngày trước | `worker_activity_daily.connector_calls` |
| `stranger_messages` | ≥ 20 tin từ tài khoản chưa ghép trong ngày | `worker_activity_daily.stranger_messages` |

Ngày theo giờ Việt Nam, tính bằng PostgreSQL. Đếm vào `worker_activity_daily` (upsert `+1`): runner sau khi tool connector qua kiểm quyền và được gọi; api webhook khi tin 1:1 từ người chưa ghép, hoặc tin nhóm gọi bot từ người chưa ghép — **kể cả** khi bị giới hạn trả lời (#163), trong giao dịch xử lý update.

Lý do con số: hệ số 3 và sàn 50.000đ / 50 lần để worker nhỏ không báo vì dao động bình thường (20đ → 80đ); 5 lỗi / giờ là khi người quản lý chắc chắn cần biết (lỗi lẻ đã báo người giao việc); 20 tin người lạ / ngày gấp nhiều lần mức "nhầm bot" thường gặp. Chỉnh sau khi có số liệu khách đầu (sửa hằng số + quyết định 0.2 mới).

**Chống trùng:** `INSERT … ON CONFLICT (company_id, worker_id, kind, day) DO NOTHING RETURNING` → chỉ dòng mới gửi email. Người nhận = người quản lý worker ∪ Owner / Admin đang hoạt động, gộp theo `member_id`. Email gửi sau khi giao dịch ghi cảnh báo commit; gửi lỗi → log, không gửi lại (như #129). Cảnh báo **không** tự cho tạm nghỉ (#237): một ngưỡng thô có thể sai, dừng worker giữa giờ làm hại hơn; người quản lý quyết.

**Đã cân nhắc:** đánh giá ngay khi có sự kiện (mỗi `CostEntry`, mỗi `Task` lỗi) — nhanh hơn nhưng rải logic khắp runner và dễ email dồn; job mỗi giờ đủ cho mục đích "báo sớm trong ngày".

### D13. Email

Mẫu mới trong `packages/mail`: `reviewRequested` (Owner / Admin; khi người tạo là Trưởng phòng / Nhân viên), `reviewDecided` (người tạo; khi người quyết khác người tạo), `workerAlert`. Chỉ gồm loại, tên worker / kỹ năng, mức rủi ro hoặc con số, link — không đoạn trích, không nội dung kỹ năng / hội thoại.

**Gửi sau commit (thêm khi làm nửa 2):** email kiểm duyệt không gửi trong request. Thay đổi của `Review` ghi một dòng `review_notices` (`requested` / `decided`) **trong cùng giao dịch** (migration 0017, chỉ thêm, RLS, `dw_app` không `DELETE`); giao dịch rollback thì không có dòng, không có thư. Job `review.notify` mỗi phút lặp công ty qua `app.review_notice_companies()` (`SECURITY DEFINER`, chỉ trả id công ty có dòng chưa gửi), đặt `app.company_id`, **đánh dấu `sent_at` trước** (`FOR UPDATE SKIP LOCKED`) rồi gửi sau commit: gửi lỗi → log (không địa chỉ), không gửi lại (#129). Người nhận lấy lúc gửi, chỉ thành viên đang hoạt động. Đã cân nhắc: gửi job pg-boss với `tx` của giao dịch — phải truyền queue qua mọi service tạo / quyết `Review`; bảng outbox gọn hơn và không phụ thuộc pg-boss.

**Ngày Chính thức trong 7 ngày trước (D12, review #87):** một ngày là ngày Chính thức nếu worker ở `active` vào một lúc nào đó trong ngày (theo khoảng giữa các `worker_status_events`), nên ngày Tạm nghỉ giữa tuần không tính. Trung bình chi phí = tổng chi phí **các ngày Chính thức đó** / số ngày đó (≥ 3; ít hơn → so với ngân sách), không chia cho 7. Worker không có sự kiện trạng thái nào (dữ liệu rất cũ) được coi là đủ 7 ngày.

## Risks / Trade-offs

- [Bộ quét bắt nhầm nhiều (link Google, số điện thoại trong mẫu)] → mức trung bình không chặn duyệt nhanh; chỉ `Review` mức cao mới cần xác nhận. Đo trên 10 kỹ năng mẫu (FR-03-04): kỹ năng mẫu không được có phát hiện mức cao (test).
- [Bộ quét bỏ sót (ký tự đồng hình, câu lừa diễn đạt khác)] → bộ quét là công cụ hỗ trợ; chặn thật vẫn là quyền + `Approval` kiểm trong code (#010, #184, #221). Thêm quy tắc theo D3 khi gặp mẫu mới.
- [Quy tắc quyền thừa hiểu sai câu tiếng Việt] → test bằng câu thật của 3 mẫu worker; hậu quả chỉ là thêm / thiếu một dòng xác nhận.
- [Duyệt đầy đủ lặp lại cho kỹ năng rủi ro cao ở mỗi worker] → chấp nhận (D5); 11b có thể gom.
- [Web hiện tại hiện lỗi chung cho rủi ro cao tới 11b] → chỉ staging; ghi trong PR; 11b làm ngay sau.
- [Ngưỡng theo dõi chưa có số liệu thật] → hằng số một chỗ, chỉnh bằng quyết định mới.
- [Quét đồng bộ làm chậm "gửi duyệt"] → gói đã giới hạn kích thước; test hiệu năng D10.

## Migration Plan

1. Migration 0016 (chỉ thêm): 4 bảng mới + RLS + chép đề nghị đang chờ (D9).
2. Deploy api + runner cùng lúc; job `monitor` đăng ký khi runner khởi động.
3. Rollback (`deploy.sh --rollback`): bản trước bỏ qua bảng mới, đọc lại `worker_promotion_requests` (đã được đóng đồng bộ, D9). `Review` tạo sau khi deploy mất tác dụng ở bản trước — chấp nhận.

## Open Questions

- Danh sách thư viện Python được phép trong script (D3 `script_import`) chốt lại ở change 15 theo sandbox thật của nhà cung cấp; ở change này chỉ ảnh hưởng mức của phát hiện (đằng nào script cũng cao).
