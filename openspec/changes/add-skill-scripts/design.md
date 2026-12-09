## Context

Xem proposal.md (Why). Hiện trạng liên quan:

- **Gói kỹ năng** (change 3): `scripts/*.py` được nhận và lưu trong `skill_version_files` + `skill_blobs` (nội dung trong DB). Kỹ năng có script luôn rủi ro cao (#056). `read_skill_file` của runtime từ chối đọc `scripts/` (`apps/runner/src/runtime/skill-tools.ts`).
- **Bộ quét** (change 11, `packages/scanner/src/rules/scripts.ts`) đã có luật script: `script_shell`, `script_eval`, `script_network`, `script_env`, `script_path` và `script_import`. Hiện `script_import` ở mức cao, dùng danh sách `ALLOWED_IMPORTS` tạm, có ghi chú "danh sách cuối chốt ở change 15".
- **Kiểm duyệt** (change 11): `checkApproval` (`packages/core/src/review/decision.ts`) kiểm 3 điều của duyệt đầy đủ: đã mở (`review_views`), xác nhận phát hiện, ghi chú. `scanRevision` chống duyệt trên kết quả quét cũ (409 `review_changed`). Giao kỹ năng có script cho worker Chính thức / Tạm nghỉ đang bị chặn 409 (#088, #238). Duyệt version có script thì Tạm khoá phần giao Chính thức (#115).
- **Cổng mô hình** (`packages/llm/src/gateway.ts`): giá → số dư → key → gọi → token → `CostEntry` + trừ credit. Chỉ `packages/llm` được import `ai` / `@ai-sdk/*`. `cost_entries.price_id` NOT NULL, tham chiếu `model_prices`, và có 4 cột token NOT NULL.
- **Runtime** (`apps/runner/src/runtime/loop.ts`): tool khai báo không kèm `execute`; runtime tự chạy tool trong ngữ cảnh công ty của `Task`. Giới hạn #123: 12 bước, 180 giây, 8.000đ. Trình tạo kỹ năng (change 14) đã tách `LoopSink` (`TaskSink` / `TrialSink`).
- **Kênh chat** chưa nhận file (Telegram / Zalo trả câu "chưa đọc được file"), và chưa gửi được file. Chưa có màn chi tiết `Task`.
- **Tài liệu Anthropic** (đọc ngày 2026-12-09):
  - Code execution chạy trong container không có mạng: 5 GiB RAM, 5 GiB đĩa, 1 CPU, có sẵn pandas, numpy, openpyxl, xlsxwriter, python-docx, reportlab, pypdf, pdfplumber, pillow, matplotlib…, không cài thêm thư viện được.
  - Giá: **0,05 USD / giờ / container, tối thiểu 5 phút**. Mỗi tổ chức có 1.550 giờ miễn phí / tháng. Có file trong yêu cầu thì vẫn tính giờ, dù tool không được gọi.
  - Skills API: `POST /v1/skills` (nhiều file, `SKILL.md` ở gốc) trả `skill_id` + version. Messages nhận `container.skills: [{type:'custom', skill_id, version}]` cùng tool code execution.
  - File vào: Files API, rồi trong tin dùng khối `container_upload`. File ra: lấy `file_id` trong kết quả `bash_code_execution_tool_result`, tải về bằng `GET /v1/files/{id}/content`.
  - Container tự hết hạn sau 30 ngày.
  - AI SDK có sẵn `anthropic.tools.codeExecution_*`, `providerOptions.anthropic.container.skills` và `uploadFile({ api: anthropic.files() })` + `containerUpload`.
- **Bản vẽ** `review-script.html` và 8 điểm Harry chốt ngày 09/12. Design này giữ nguyên 8 điểm đó.

## Goals / Non-Goals

**Goals:**
- Script không bao giờ chạy trên máy chủ platform; mọi đường tới sandbox đi qua `packages/llm`, có test chặn.
- Giới hạn thời gian / dung lượng / số lần kiểm trong code, phía máy chủ; quá thời gian chỉ tính phần đã dùng.
- Dữ liệu khách ở nhà cung cấp tồn tại ngắn nhất có thể: xoá ngay sau mỗi lần chạy.
- Hai điều kiện script của duyệt đầy đủ kiểm trong `checkApproval`, không dựa vào web.
- Mọi API mới có test tách công ty; mọi test dùng sandbox giả, không gọi Anthropic thật.

**Non-Goals:**
- Màn hình (change 15b `add-skill-scripts-ui`): trình xem script, khối chạy thử, ô "Duyệt đầy đủ" năm điều, các lần chạy trong chi tiết việc.
- OpenAI (Code Interpreter): để sau MVP (Harry chốt 7). Thiết kế `Sandbox` vẫn tách theo nhà cung cấp.
- Nhận file từ Telegram / Zalo / web chat, và gửi file thẳng qua kênh chat.
- Chạy script trong trình tạo kỹ năng (Harry chốt 8).
- Giữ container giữa các lần chạy, hoặc giữa các bước của một `Task`.

## Decisions

### D1. Một lần chạy = một chuỗi gọi riêng tới Anthropic (`packages/llm/src/sandbox.ts`)

`createSandbox(deps).run(request)` là cửa duy nhất. `request` gồm `companyId`, `workerId?`, `taskId?`, `reviewId?`, version kỹ năng (danh sách `{ path, bytes }`), `script`, file vào, `instruction`, `deadline` (Date) và `abortSignal`. Các bước:

1. **Kiểm trước**: có giá sandbox hiện hành; có giá cho mô hình; số dư > 0; file vào ≤ 5 file / 10 MB (D4). Thiếu một điều thì dừng, chưa gửi gì đi.
2. **Tải kỹ năng lên**: `POST /v1/skills`, multipart, các file của version đặt trong thư mục `dw-<runId>/`. Workspace của platform dùng chung cho mọi công ty, nên tên tải lên (thư mục, `name`) **duy nhất theo `runId`**. Không gửi `display_title` (trường của bản beta cũ) hay `display_name`: Skills API bản không beta tự lấy tên hiển thị từ `name` trong `SKILL.md`, đã duy nhất. Skills API có luật riêng cho frontmatter: `name` ≤ 64 ký tự `a-z0-9-`, không có từ dành riêng `anthropic` / `claude`, không thẻ XML; `description` ≤ 1.024 ký tự, không thẻ XML. Luật `skill-package` của mình chưa chặn từ dành riêng và thẻ XML, nên **chỉ bản tải lên** được viết lại frontmatter: `name = dw-<runId>`, `description` = mô tả gốc bỏ `<` / `>` (rỗng thì câu cố định). Thân `SKILL.md`, `scripts/` và mọi file khác giữ nguyên từng byte. Không chặn khi gửi duyệt: tên khách đặt không bao giờ tới nhà cung cấp. Ghi `skill_id` + version vào `skill_runs.provider_refs`.
3. **Tải file vào lên**: `POST /v1/files`. Ghi `file_id` vào `provider_refs`.
4. **Gọi Messages** (`POST /v1/messages`, bằng `fetch`, xem phương án (c)): tool `code_execution_20250825`, `container.skills = [{ type: 'custom', skill_id, version: 'latest' }]`, các file vào dạng khối `container_upload`. Prompt hệ thống cố định (tiếng Việt, trong file i18n) yêu cầu: chạy đúng `python dw-<runId>/scripts/<script> <đường dẫn file vào…> <thư mục ra>`, không sửa script, không viết code khác ngoài việc chạy lệnh và liệt kê file ra. Yêu cầu của worker Chính thức / người chạy thử vào tin người dùng, bọc `<data source="script_request">`. Worker Thử việc không có `request`: tin người dùng là câu lệnh cố định (D5). `max_tokens` 2.048.
   - Gặp `pause_turn` thì gọi tiếp, tối đa 4 lượt.
   - Giờ sandbox tính từ lúc gửi lần gọi Messages đầu tiên **được trả lời** (hoặc bị cắt vì hết hạn / Dừng, lúc đó container đang chạy). Lần gọi đầu bị từ chối (4xx) thì chưa có container, không tính sandbox.
   - Lỗi khác của tool (`bash_code_execution_tool_result_error`) không làm hỏng lần chạy: `execution_time_exceeded` ghi đúng mã đó (D2); mã khác ghi `error_code = 'tool_error'`, mã gốc của nhà cung cấp nằm trong `log_tail`.
   - **Mỗi lượt xong ghi ngay `CostEntry` token** (dùng chung `recordUsage` với cổng), nên lượt nào đã xong đều được tính.
5. **Tải file ra về**: lấy `file_id` từ các khối kết quả. Đọc metadata (cỡ) trước; tổng > 20 MB hoặc > 10 file thì không tải file nào (D4). Lưu vào `skill_run_files`.
6. **Ghi tiền sandbox** (D3).
7. **Dọn ở nhà cung cấp**: `DELETE /v1/skills/{id}` (kèm version), `DELETE /v1/files/{id}` cho file vào và file ra. Lỗi thì ghi `skill_runs.cleanup_pending = true`; job `skill-script.cleanup` thử lại mỗi 15 phút (đọc `provider_refs`).

Mọi lệnh gọi (Skills API, Files API, Messages, tải về, xoá) dùng `fetch` trong `packages/llm`, dùng key lấy từ `ProviderKeyStore` (#016). Test chặn import mở rộng thêm: chỉ `packages/llm` chứa chuỗi `api.anthropic.com`.

**Phương án đã cân nhắc:**
- (a) Gắn code execution thẳng vào vòng lặp của worker. Bỏ: mô hình sẽ có code execution trên toàn bộ ngữ cảnh `Task`, không kiểm được file nào vào sandbox (FR-14-02); tool phía nhà cung cấp chạy ngay trong lượt gọi, nên runtime không kiểm được luật Thử việc / Chính thức trước khi chạy.
- (b) Giữ skill đã tải lên theo version (bảng ánh xạ) để khỏi tải lại mỗi lần. Bỏ trong MVP: skill nằm lâu ở nhà cung cấp, và workspace của platform là chung cho mọi công ty. Tải lại mỗi lần chỉ tốn khoảng 1–2 giây.
- (c) **Đã chọn lúc apply**: gọi Messages bằng `fetch` cho đồng bộ với phần Skills API. AI SDK `generateText` được cân nhắc trước (đã hỗ trợ container skills và `containerUpload`), nhưng cần `file_id` của file ra và `container.id` để gọi tiếp `pause_turn`; dùng `fetch` thì một lớp HTTP cho cả chuỗi, giao diện `Sandbox` không đổi.

### D2. Hạn chót và quá thời gian

`deadline = min(bắt đầu + 120 s, hạn của Task)`. Một `AbortController` huỷ mọi lệnh `fetch` đang chạy khi tới hạn, hoặc khi có người bấm Dừng (chạy thử, D9). Khi bị huỷ:

- `SkillRun.status = 'timed_out'` hoặc `'stopped'`; không tải file ra.
- **Token**: chỉ các lượt đã xong có `CostEntry`; lượt đang dở không có số token nên không tính (giống luật "chỉ tính tiền khi có kết quả" của `llm-gateway`).
- **Sandbox**: tính theo thời gian từ lúc tải lên tới lúc huỷ, làm tròn lên giây, rồi áp tối thiểu (D3). Nếu container chưa từng được tạo (huỷ trước bước 4) thì không tính sandbox.
- Vẫn dọn ở nhà cung cấp (D1.7).
- Trong `Task`: tool trả `{ ok: false, fatal: 'script_timeout' }`, vòng lặp kết thúc `Task` Lỗi với lý do `script_timeout` (FR-14-03), câu báo tiếng Việt trong file i18n.
- Code execution của Anthropic có giới hạn thời gian riêng cho mỗi lần gọi tool (`execution_time_exceeded`). Lỗi này trả về như kết quả của script (`status = 'succeeded'`, log có lỗi), vì sandbox vẫn chạy xong trong hạn của mình; ghi thêm `error_code = 'execution_time_exceeded'` để 15b phân biệt với lần chạy sạch.

### D3. Giá sandbox và `CostEntry` loại sandbox

Bảng `sandbox_prices` (toàn platform, không RLS công ty, quyền như `model_prices`): `provider`, `micro_usd_per_hour`, `min_seconds`, `effective_from`. Migration gieo một dòng Anthropic: 50.000 micro-USD / giờ, tối thiểu 300 giây. Platform admin sửa bằng SQL / route platform ở change sau (nêu trong 15b).

`cost_entries` thêm `kind` (`'model' | 'sandbox'`, mặc định `'model'`), `sandbox_price_id` (null được), `sandbox_seconds` (null được). `price_id` nới thành null được. Dòng sandbox ghi `provider = 'anthropic'`, `model = 'code_execution'` (hai cột này đang NOT NULL, giữ nguyên). CHECK: `kind = 'model'` thì `price_id NOT NULL`; `kind = 'sandbox'` thì `sandbox_price_id` và `sandbox_seconds NOT NULL`, các cột token = 0. Cách này chỉ thêm, nên bản đang chạy (luôn ghi `price_id`) vẫn chạy được trên schema mới (`deploy.sh --rollback`).

`packages/billing` thêm `recordSandboxUsage({ companyId, workerId, taskId, price, seconds, at })`:
- `giây tính = max(seconds, min_seconds)`;
- `chi phí thật (micro-đồng) = micro_usd_per_hour × giây tính × vnd_per_usd / 3600`, tính bằng BigInt, làm tròn một lần;
- tiền bán × hệ số theo phần nghìn;
- đi cùng sổ cái, cộng dồn phần lẻ (#097) và sự kiện số dư như `recordUsage`.

Bảng lương (#262) cộng `charge_microvnd`, nên tự có tiền sandbox; không phải sửa truy vấn.

Không trừ 1.550 giờ miễn phí mỗi tháng của Anthropic cho khách: đó là quota chung của platform, không chia đều được cho từng công ty. Phần đó coi như biên lợi nhuận; nêu trong PR để Harry chốt (#290).

### D4. Giới hạn (Harry chốt 2) và hằng số

Các hằng số trong `packages/core/src/skills/script-limits.ts`:

| Hằng số | Giá trị |
|---|---|
| `SCRIPT_RUN_MAX_MS` | 120.000 |
| `SCRIPT_INPUT_MAX_FILES` | 5 |
| `SCRIPT_INPUT_MAX_BYTES` | 10 MB |
| `SCRIPT_OUTPUT_MAX_FILES` | 10 |
| `SCRIPT_OUTPUT_MAX_BYTES` | 20 MB |
| `SCRIPT_LOG_TAIL_BYTES` | 4 KB |
| `SCRIPT_RUNS_PER_TASK` | 3 |
| `SCRIPT_TRIALS_PER_REVIEW` | 10 |
| `SCRIPT_REQUEST_MAX_CHARS` | 2.000 |

Không đưa ra biến môi trường: đây là luật sản phẩm, đổi thì sửa spec. Ngoài ra, `Task` có chạy script vẫn chịu đủ giới hạn #123 (180 giây, 8.000đ). Tiền của lần chạy được cộng vào `chargeVnd` của `Task` trước bước kế tiếp. Lần chạy tự nó không kiểm trần 8.000đ ở giữa chừng: vượt tối đa một lần chạy, như luật "vượt tối đa một lần gọi" của #123.

### D5. Tool `run_skill_script` (runtime)

Khai báo trong `skill-tools.ts`, dựng theo luật `skill-scripts`:
- **Có trong danh sách** khi: có ≥ 1 kỹ năng hiệu lực có script; `provider` của mô hình worker là `anthropic`; và (worker Thử việc) hoặc (version có `script_reviewed_at`). Tạm nghỉ không nhận việc, nên không cần xét.
- **Tham số** (Zod strict):

  ```ts
  { name: string,
    script: string,                      // "scripts/x.py"
    request?: string,                    // ≤ 2.000 ký tự; chỉ Chính thức
    packageInputs?: string[],            // đường dẫn file trong gói
    inputs?: { filename: string, content: string }[] }   // chỉ Chính thức; văn bản UTF-8
  ```

  `filename` theo luật tên an toàn của `skill-package`, chỉ đuôi `.csv .tsv .json .txt .md`.
- **Kiểm trong code**, theo thứ tự:
  1. kỹ năng có trong danh sách hiệu lực;
  2. script có trong version;
  3. luật trạng thái (Thử việc có `inputs` hoặc `request` → lỗi; Chính thức mà version chưa `script_reviewed_at` → lỗi);
  4. số lần chạy trong `Task` < 3;
  5. giới hạn dung lượng.

  Vi phạm thì trả lỗi cho mô hình (không dừng `Task`), câu tiếng Việt cố định. Riêng quá thời gian và hết credit thì dừng `Task` (D2, spec).
- **`packageInputs`**: worker Thử việc chỉ dùng được đường dẫn này. Mọi file của gói đã nằm trong skill được tải lên; `packageInputs` chỉ cho biết file nào truyền làm đối số. Vì vậy "dữ liệu mẫu" = file đi kèm của version đã duyệt (FR-14-04; #292). Thử việc cũng không có `request`: nếu có, mô hình có thể chép tin của khách vào đó, rồi mô hình trong sandbox ghi lại thành file cho script (lách FR-14-04, mà version cho Thử việc chưa qua kiểm duyệt script). Tin người dùng của lần chạy Thử việc là câu cố định trong file i18n: "Chạy script với các file mẫu đã chọn."
- **`inputs` của Chính thức**: là văn bản do mô hình viết. Mô hình chỉ có trong ngữ cảnh những gì worker được đọc (tool connector đã kiểm `WorkerGrant`, tin của người giao việc), nên điều kiện "chỉ dữ liệu worker có quyền đọc" (FR-14-02) được giữ: tool không có đường nào để đọc thêm dữ liệu.
  - Đã cân nhắc: cho tham chiếu kết quả tool trước (`fromToolCall`). Bỏ trong MVP: phức tạp hơn mà không chặn thêm được gì.
- **Visibility**: `run_skill_script` là `private` (như `read_skill_file`), nên trong nhóm thì kết quả đi theo luật gửi riêng (#160).
- **Kết quả trả mô hình**: trạng thái, danh sách file ra, nội dung file văn bản (cắt 32 KB, `truncateUtf8`), log 4 KB cuối, tất cả trong `wrapData('script:<run id>/…')`. Thêm dòng hướng dẫn cố định: "Gửi link tải cho người giao việc bằng `[[file:<id>]]`". Khi gửi tin, sink thay chỗ đó bằng link web tuyệt đối tới trang `/files/<run>/<file>`. Trang này chưa đăng nhập thì chuyển sang `/login?redirect=…` (chỉ nhận đường dẫn trong site), rồi tải file qua `GET /api/skill-runs/<run>/files/<file>` và báo bằng tiếng Việt khi file đã dọn / không có quyền (một người chỉ thuộc một công ty nên không có trường hợp đổi công ty). Mô hình không tự bịa được link: id lạ thì bị bỏ.
- `load_skill` của kỹ năng có script ghi thêm danh sách script và câu "dùng `run_skill_script`", hoặc câu "chưa chạy được với mô hình hiện tại" / "chưa qua kiểm duyệt script".

### D6. `SkillRun` và file (`packages/db`)

- **`skill_runs`** (RLS theo `company_id`):
  - liên kết: `id`, `company_id`, `skill_id`, `skill_version_id`, `worker_id?`, `task_id?`, `review_id?`, `started_by_member_id?`, `script`;
  - kết quả: `status` (`running | succeeded | timed_out | stopped | output_too_large | failed`), `error_code?`, `started_at` (lúc tạo dòng), `claimed_at?` (lúc job giành, D9), `ended_at?`, `scan_revision?` (chạy thử), `charge_microvnd` (tổng), `log_tail` (≤ 4 KB, che bí mật bằng `mask`);
  - phía nhà cung cấp: `provider`, `provider_refs` (jsonb: id skill / file ở nhà cung cấp, không có nội dung), `cleanup_pending`, `stop_requested`.

  CHECK: có `task_id` thì có `worker_id`; có `review_id` thì có `started_by_member_id`; đúng một trong hai: `task_id` hoặc `review_id`. Unique một dòng `running` cho mỗi `review_id` (chỉ mục từng phần), dùng cho luật "mỗi lúc 1 lần chạy thử".
- **`skill_run_files`**: `company_id`, `run_id`, `direction` (`in | out`), `filename`, `media_type`, `size`, `sha256`, `content bytea null` (null khi đã dọn), `purged_at?`.
  - File vào được lưu để `SkillRun` ghi đúng thứ đã gửi đi.
  - Nội dung nằm trong DB như `skill_blobs`. Tổng tối đa 30 MB / lần chạy; dọn 90 ngày (D11).
  - Đã cân nhắc lưu object storage: chưa có trong hạ tầng (#029), để sau.
- **`skill_versions.script_reviewed_at`**, `script_review_id` (null được).
- **`review_script_views`** (`company_id`, `review_id`, `member_id`, `path`, `scan_revision`, `viewed_at`): khoá chính gồm cả `scan_revision`, nên quét lại tự làm dấu cũ hết hiệu lực.
- **`review_trial_files`** (`company_id`, `review_id`, `filename`, `media_type`, `size`, `content`, `uploaded_by`, `uploaded_at`): tên theo luật tên an toàn; loại file như #089, trừ `.py`.

Mọi FK có `company_id` hai cột như các bảng khác. Migration chỉ thêm.

### D7. Kiểm duyệt: hai điều kiện script trong `checkApproval`

`ApprovalInput` thêm `script?: { required: boolean; files: string[]; viewedByApprover: string[]; succeededTrial: boolean }`. `ApprovalMissing` thêm `'scripts_viewed' | 'trial_run'`. Khi `script.required`:
- duyệt nhanh luôn bị từ chối (rủi ro đã là cao);
- thiếu file chưa xem → `scripts_viewed`, kèm danh sách file chưa xem;
- không có `SkillRun` `succeeded` cùng `review_id` và `scan_revision` hiện tại → `trial_run`.

`required` tính trong service:
- `kind = 'skill_version'` và version có script → true;
- `kind = 'skill_assignment'`, version có script, `script_reviewed_at` null → true;
- `promotion` không có điều kiện script. Kỹ năng chưa kiểm duyệt script sẽ Tạm khoá khi lên chính thức (spec `worker-skills`).

Duyệt thành công (cùng giao dịch):
- ghi `skill_versions.script_reviewed_at`, `script_review_id`;
- ghi `AuditEvent review.approved` kèm `details.trialRunId`;
- xoá file giả và file ra của các lần chạy thử (D11).

Lý do để Owner xem script còn Admin chạy thử vẫn tính đủ: điều "đã xem" là trách nhiệm của người ký (giống điều "đã mở chi tiết"), còn kết quả chạy thử là sự thật về script, ai chạy cũng như nhau.

Đã cân nhắc bắt chính người duyệt phải tự chạy thử. Bỏ: tốn tiền gấp đôi, mà không có thêm thông tin gì.

### D8. API (`apps/api`)

| Route | Ai | Ghi chú |
|---|---|---|
| `GET /api/reviews/:id/scripts` | người xem được `Review` | danh sách file `scripts/`, số dòng, cỡ, đã xem (của người gọi) |
| `GET /api/reviews/:id/scripts/*path` | người xem được | nội dung + số dòng + cờ của bộ quét theo dòng + diff với version đang dùng (diff dòng tự viết, không thêm thư viện); Owner / Admin gọi thì ghi `review_script_views` |
| `PUT /api/reviews/:id/trial-files/:filename` | Owner / Admin | thân thô (như file đi kèm của change 14), kiểm loại / cỡ / tổng 5 file 10 MB; chỉ `Review` đang chờ có điều kiện script |
| `DELETE /api/reviews/:id/trial-files/:filename` | Owner / Admin | |
| `POST /api/reviews/:id/trial-runs` | Owner / Admin | `{ script, request, inputs: filename[], scanRevision }`; kiểm: đang chờ, `scanRevision` khớp (409 `review_changed`), < 10 lần, không có lần đang chạy (409), số dư > 0 (402), `WORKER_MODEL` là Anthropic (409 `sandbox_unavailable`); tạo `skill_runs` `running` rồi đưa job `skill-script.trial`; trả 202 + id |
| `POST /api/reviews/:id/trial-runs/:runId/stop` | Owner / Admin | đặt `stop_requested` |
| `GET /api/reviews/:id` | (đã có) | thêm phần script theo spec "Dữ liệu hiển thị" |
| `GET /api/skill-runs/:id/files/:fileId` | người giao việc, Owner / Admin, Trưởng phòng của phòng worker; chạy thử: người xem được `Review` | `Content-Disposition: attachment`, `X-Content-Type-Options: nosniff`, loại `application/octet-stream` với file không phải PDF / ảnh / xlsx / docx / csv |

Người không có quyền nhận 403 kèm `AuditEvent` ở các route quyết, và 404 ở route tải file (spec). Id của công ty khác thì 404. Mọi thân đều qua Zod.

15b sẽ hỏi lại `GET` để cập nhật tiến trình (mỗi 2 giây khi có lần chạy đang chạy). Không thêm kênh WebSocket ở change này.

### D9. Job chạy thử `skill-script.trial` (runner)

Job chỉ chở `runId` (không có nội dung trong hàng đợi, đúng spec `worker-tasks`). Runner đọc `skill_runs` + file giả + file của version, rồi gọi `sandbox.run`:
- `workerId = null`, `taskId = null`, nên tiền vào "Chi phí chung";
- mô hình là `WORKER_MODEL`;
- tín hiệu huỷ nối với việc hỏi `stop_requested` mỗi 2 giây.

Job **giành dòng** trước khi làm gì: `UPDATE skill_runs SET claimed_at = now() WHERE id = … AND status = 'running' AND claimed_at IS NULL`. Không giành được (dòng đã kết thúc, hoặc lần giao job khác đã giành) thì bỏ qua.

Job chết giữa chừng (deploy): dòng `running` có `claimed_at` quá 5 phút thì job dọn chuyển `failed` / `interrupted`, và vẫn dọn ở nhà cung cấp. Dòng chưa ai giành quá 5 phút kể từ `started_at` (hàng đợi kẹt) cũng `failed` / `interrupted`, chưa có gì ở nhà cung cấp; job tới muộn không giành được nữa. Đo từ `claimed_at` nên hàng đợi chậm (chờ 4 phút, chạy 2 phút) không làm job dọn dừng một lần chạy đang chạy. Không chạy lại tự động, để không tính tiền hai lần.

### D10. Bộ quét (`packages/scanner`)

- `ALLOWED_IMPORTS` = thư viện chuẩn an toàn (`csv json math decimal datetime re statistics collections itertools functools string textwrap unicodedata os os.path pathlib sys argparse io zipfile typing dataclasses enum fractions random uuid hashlib base64 calendar locale copy operator heapq bisect time`) + thư viện có sẵn trong sandbox theo tài liệu (`pandas numpy scipy sklearn statsmodels matplotlib seaborn pyarrow openpyxl xlsxwriter xlrd PIL pptx docx pypdf pdfplumber pypdfium2 pdf2image pdfkit tabula reportlab img2pdf sympy mpmath tqdm dateutil pytz joblib`).
  - `os` và `sys` được phép, vì các luật `script_shell` / `script_env` / `script_path` đã bắt phần nguy hiểm của chúng.
- `script_import` → mức **trung bình**, câu "Thư viện không có sẵn trong sandbox: {module}. Sandbox không có mạng nên không cài thêm được."
- `script_eval` mở rộng: `importlib`, `ctypes`, `pickle.load(s)`, `marshal`, `__builtins__`.
- `script_path` mở rộng: `os.remove|unlink|rename|replace|rmdir|removedirs`, `shutil.*`, `Path(...)` với đường dẫn tuyệt đối, `~` hoặc `..`.
- `SCANNER_VERSION` tăng 1. Theo luật "kết quả giữ phiên bản lúc quét", `Review` cũ không tự quét lại.
- `requirements.txt` trong `scripts/` vẫn bị từ chối (#089). Bản vẽ có gắn cờ ở `requirements.txt`, nhưng thư viện thiếu đã được bắt từ dòng `import` (#294).

### D11. Dọn dữ liệu

Việc dọn hằng đêm (`data-retention`) thêm 3 bước:
1. `skill_run_files.content = null, purged_at = now()` khi quá 90 ngày;
2. file giả của `Review` còn chờ quá 30 ngày;
3. `skill_runs.cleanup_pending` còn sót thì thử xoá lại ở nhà cung cấp.

Khi `Review` được quyết hoặc chuyển "Đã thay", file giả và file ra của chạy thử bị xoá ngay trong cùng giao dịch.

### D12. Mở khoá giao kỹ năng có script

`assignment-rules.ts`:
- bỏ nhánh 409 "cần kiểm duyệt script";
- Chính thức / Tạm nghỉ + có script → luôn `Review` mức cao (không bao giờ duyệt nhanh, kể cả Owner giao);
- khi chính thức hoá, chỉ Tạm khoá phần giao có script mà version chưa `script_reviewed_at`;
- khi duyệt version có script (luôn kèm điều kiện script) thì không Tạm khoá phần giao Chính thức nữa (thay #115 cho trường hợp này).

Phần giao đang Tạm khoá từ trước giữ nguyên, muốn dùng lại thì gỡ rồi giao lại.

### D13. Sandbox giả cho test

`@dw/llm/testing` thêm `fakeSandbox({ script: (input) => ({ files, log, delayMs, outputBytes }) })`. Sandbox giả mô phỏng được: chạy vô hạn (chờ tới khi bị huỷ), file ra 25 MB, lượt thứ hai bị huỷ, lỗi khi xoá, `pause_turn`. Sandbox thật được kiểm bằng test hợp đồng với `fetch` giả: đúng đường dẫn, multipart, header beta, thứ tự gọi, có xoá. Test tích hợp chặn mọi kết nối mạng ra ngoài.

## Risks / Trade-offs

- **[Trần tiền mỗi `Task` (#123) chỉ kiểm trước lượt gọi mô hình]** → một lần chạy script (tối đa 120 giây sandbox + các lượt mô hình trong đó) có thể làm `Task` vượt trần một chút; lượt gọi tiếp theo mới dừng. Chấp nhận vì lần chạy đã bị giới hạn thời gian và 3 lần / `Task`.
- **[API Skills / code execution còn beta, có thể đổi]** → mọi chi tiết gói gọn trong `sandbox.ts`. Bộ test hợp đồng ghi lại đúng dạng gọi. Lúc apply, đọc lại tài liệu và ghi phiên bản tool / header vào PR.
- **[Mô hình trong sandbox không chạy đúng lệnh, tự viết code khác]** (bản vẽ: "tự vẽ mã QR") → vẫn nằm trong sandbox không mạng, bị giới hạn 120 giây và 4 lượt. Người duyệt thấy log khi chạy thử. Không có cách ép tuyệt đối trừ khi bỏ mô hình, mà Anthropic không có API chạy code không qua mô hình.
- **[Dữ liệu ra nước ngoài]** → chỉ file được chọn đi ra, xoá ngay sau mỗi lần chạy. Luồng này nằm trong điều khoản NFR-04 (như gọi mô hình). Ghi thêm "file gửi vào sandbox" vào `architecture.md` mục 8.
- **[Tính tiền lệch so với hoá đơn nhà cung cấp]** (giờ miễn phí, cách làm tròn) → luôn tính tối thiểu 5 phút theo bảng giá công bố. Sai lệch có lợi cho platform; nêu trong PR (#290).
- **[Script chạy lâu làm `Task` vượt 180 giây]** → hạn của lần chạy lấy theo thời gian còn lại của `Task` (D2).
- **[File lớn trong PostgreSQL]** → tối đa 30 MB / lần chạy, 3 lần / `Task`, dọn sau 90 ngày. Theo dõi cỡ DB ở staging; chuyển sang object storage khi có (#029).
- **[Huỷ chỉ cắt HTTP]** → `AbortController` dừng lệnh gọi của mình, nhưng container phía Anthropic có thể vẫn chạy và tính giờ tới khi lệnh trong đó xong. Tiền sandbox của mình tính tới lúc huỷ (tối thiểu 5 phút), nên phần chạy thêm (tối đa thêm giới hạn của một lần gọi tool) là chi phí của platform. Bước staging (7.2) đối chiếu giờ container trên trang usage của Anthropic với `sandbox_seconds` của lần chạy bị huỷ; lệch nhiều thì tính tiền theo hạn của tool thay vì lúc huỷ.
- **[Version có script đã duyệt trước change 15]** → coi như chưa kiểm duyệt script: worker Chính thức không chạy được cho tới khi có `Review` giao (hoặc version mới) có đủ điều kiện script. Không có migration nào tự đánh dấu đã kiểm duyệt.

## Migration Plan

Apply làm hai nửa, mỗi nửa một PR:
- **Nửa 1**: bảng và cột mới, giá sandbox, `sandbox.ts` + sandbox giả, `recordSandboxUsage`, bộ quét, điều kiện duyệt, API script / file giả / chạy thử, job chạy thử.
- **Nửa 2**: tool `run_skill_script` trong runtime, mở khoá giao kỹ năng, link tải file, dọn dữ liệu.

Rollback: migration chỉ thêm. Bản trước vẫn ghi được `cost_entries` (luôn có `price_id`, `kind` mặc định `'model'`) và không đọc các bảng mới.

## Open Questions

Không còn câu hỏi chặn. Các quyết định đề xuất cần Harry chốt nằm ở 0.2 #286–#298 và trong mô tả PR.
