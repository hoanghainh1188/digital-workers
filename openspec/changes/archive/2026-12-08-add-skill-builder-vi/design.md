## Context

Xem proposal.md (Why). Hiện trạng liên quan:

- `packages/skills` đã có bộ đọc `SKILL.md` an toàn (`skill-md.ts`), luật tên (`names.ts`), giới hạn gói (#089) và bộ kiểm tra gói dùng khi nhập `.zip`. 10 kỹ năng mẫu theo khung "Khi nào dùng / Các bước / Không làm / Đầu ra".
- Thư viện kỹ năng (change 3, 11): tạo kỹ năng (v1 nháp), sửa ghi vào bản nháp duy nhất, chống ghi đè bằng `revision`, gửi duyệt tạo `Review` có quét và mức rủi ro sàn (#231).
- Runtime worker (`apps/runner/src/runtime/loop.ts`): vòng lặp mô hình ⇄ tool gắn chặt với `Task` (`recordStep`, `recordTaskSkill`, `bumpActivity`, hành động / `Approval`, connector có `WorkerGrant`). Giới hạn #123: 12 bước, 180 giây, 8.000đ, kiểm trước mỗi lần gọi.
- Cổng `packages/llm`: `generate({ companyId, workerId?, taskId?, model, … })` ghi `CostEntry` và trừ credit. `cost_entries.worker_id`, `task_id` đã cho phép null; bảng lương gom dòng không worker vào "Chi phí chung" (#263).
- Web chat: runner ghi DB → `pg_notify('chat_events')` → listener của API → hub WebSocket.
- Mô hình worker: một mô hình chung `WORKER_MODEL` (#131). Chưa có cài đặt platform nào ngoài giá, tỉ giá, hệ số, key.

Harry đã chốt 6 điểm trên PR #105. Design này giữ nguyên 6 điểm đó và chỉ thêm phần cách làm.

## Goals / Non-Goals

**Goals:**
- Đầu ra luôn là `SKILL.md` hợp lệ, kiểm bằng test với mô hình giả.
- Trần chi phí và trần số lần chạy thử được kiểm trong code, phía máy chủ.
- Chạy thử dùng đúng vòng lặp runtime của worker, chỉ thay phần chạm hệ thống thật bằng giả lập.
- Mọi API mới có test tách công ty và tách người.

**Non-Goals:**
- Màn hình (change 14b `add-skill-builder-ui`).
- Chạy script khi chạy thử (change 15).
- Tạo / sửa file đi kèm hay `scripts/` bằng trò chuyện. Phiên sửa chỉ đổi `SKILL.md`.
- Mở lại phiên dở, chia sẻ phiên.
- Chọn mô hình theo từng công ty.

## Decisions

### D1. Khung `SKILL.md`: mô hình trả dữ liệu, code ghép file

Mỗi lượt trợ lý gọi `generate` với một tool duy nhất, `reply`, mà mô hình bắt buộc gọi. Tham số của tool theo Zod schema `BuilderReply`:

```ts
{
  understood: string,               // ≤ 600 ký tự, "Mình hiểu là: …"
  questions: string[],              // code cắt còn ≤ 3, bỏ khi hết lượt / viết luôn
  draft?: {
    name: string, title: string, description: string,   // description ≤ 1024
    whenToUse: string[], needs: string[], steps: string[],
    mustNot: string[], output: string[],
    missing: { section: SectionKey, question: string }[]
  },
  testData?: { label: string, input: string, toolData: string }[]   // ≤ 2 khi trợ lý tự tạo
}
```

`renderSkillMd(draft)` (thuộc `packages/skills`) ghép file: frontmatter (`name`, `description`), `# <title>`, rồi đúng 5 mục `## Khi nào dùng`, `## Cần có`, `## Các bước` (danh sách đánh số), `## Không được làm`, `## Kết quả trả về`. Mỗi `missing` thành dòng `[CẦN BỔ SUNG: <question>]` ở cuối mục của nó; mục rỗng thì có một dòng như vậy. Sau đó code chạy `parseSkillMd` và kiểm tra kích thước như khi nhập `.zip`.

Sửa lỗi theo thứ tự: `name` sai luật → `suggestName(title)`, phiên sửa thì luôn ép về `name` cũ; mô tả quá dài thì cắt ở 1024 ký tự; mục quá dài thì cắt sao cho cả file ≤ 200 KB. Tham số không qua schema, hoặc kết quả vẫn không qua kiểm tra, thì **giữ bản nháp trước** và báo lỗi cho lượt đó (lượt vẫn tính tiền vì mô hình đã chạy). Bản nháp rỗng ban đầu là khung 5 mục toàn `[CẦN BỔ SUNG]` với `name` lấy từ dòng đầu của đoạn kể, nên ngay cả lượt đầu lỗi vẫn có `SKILL.md` hợp lệ. Test thuộc tính (property-based, tự viết bằng bộ sinh ngẫu nhiên có seed, không thêm thư viện) chạy 500 đầu ra giả và kiểm tra mọi bản nháp qua `parseSkillMd`.

Phương án đã cân nhắc: cho mô hình viết thẳng Markdown rồi kiểm tra và hỏi lại khi lỗi. Bỏ vì không bảo đảm được "luôn hợp lệ", tốn thêm lượt gọi, và mô hình hay trộn thêm mục.

**Sửa tay:** người dùng gửi cả `SKILL.md`. Code chỉ kiểm bằng `parseSkillMd` + giới hạn, không ép về khung 5 mục (người dùng được thêm mục). Lượt trợ lý sau sửa tay sẽ đọc file hiện tại làm dữ liệu và trả `draft` mới; mục lạ không nằm trong khung thì giữ ở cuối file dưới tiêu đề cũ (code tách theo `## `).

### D2. Lượt hỏi

Trạng thái phiên có `questionRound` (0–3) và `writeNow`. Prompt hệ thống ghi rõ số lượt còn lại. Code quyết định cuối cùng: khi `questionRound = 3` hoặc `writeNow`, mọi `questions` bị bỏ và `missing` phải được đưa vào bản nháp. Lượt 1 luôn trả `understood` + câu hỏi + bản nháp đang viết dần, đúng như bản vẽ. Sau khi hết lượt hỏi, người dùng vẫn nhắn được để **sửa** ("thêm bước…"), và mỗi tin như vậy là một lượt sửa, không phải lượt hỏi.

### D3. Phiên giữ ở máy chủ, chỉ để làm việc

Bảng `skill_builder_sessions` (`company_id`, `member_id`, `mode` create | edit, `skill_id?`, `base_version_id?`, `skill_md`, `draft_revision`, `question_round`, `write_now`, `transcript` jsonb (≤ 40 tin), `test_data` jsonb, `spent_micro_vnd`, `trial_count`, `busy_token?`, `busy_since?`, `busy_until?`, `last_active_at`) và bảng `skill_builder_files` (file đi kèm của phiên tạo mới, bytea). Cả hai có `company_id NOT NULL` + RLS. Người của phiên là `member_id` (FK hai cột `(company_id, member_id)` → `members`, cùng cách đặt tên `created_by_member_id` của kỹ năng); mọi truy vấn lọc thêm `member_id` của người gọi. Có unique `(company_id, member_id)`: mở phiên mới thì kết thúc phiên cũ (D9b) trong cùng giao dịch.

Bảng `skill_builder_usage (company_id, member_id, day date, spent_micro_vnd bigint, sessions int)`, khoá chính ba cột đầu, RLS. Đây là bộ đếm bền cho hạn mức ngày (D7): **không** xoá theo phiên. `day` là ngày giờ VN của lần gọi (dùng lại hàm ngày giờ VN của `report-period.ts`). Giữ 400 ngày như các bảng đếm khác; job dọn xoá dòng cũ hơn.

Lý do không để trình duyệt giữ toàn bộ phiên (đúng nghĩa đen của "không lưu phiên dở"): khi đó trần 20.000đ / 10 lần chạy thử, số lượt hỏi và bản gốc của phiên sửa đều do client tự báo, nên không kiểm được trong code. Hiểu điểm 4 của Harry là: **người dùng không mở lại được phiên dở**, và không giữ gì lâu dài ngoài thứ đã bấm Lưu. Job `skill-builder.sweep` chạy mỗi 10 phút, xoá phiên có `last_active_at` cũ hơn 2 giờ. `CostEntry` không trỏ vào phiên, nên vẫn còn sau khi xoá.

### D4. Chạy ở runner, đẩy kết quả qua WebSocket

API nhận lệnh (gửi tin, viết luôn, tạo dữ liệu giả, chạy thử), kiểm quyền và trần, rồi trong một câu `UPDATE … SET busy_token = $new, busy_since = now(), busy_until = NULL WHERE id = $id AND member_id = $me AND (busy_token IS NULL OR busy_until < now())` giữ chỗ phiên. Không có dòng nào được cập nhật nghĩa là phiên đang bận, trả 409. Sau đó API đưa job `skill-builder.turn` hoặc `skill-builder.trial` vào pg-boss, mang theo `busy_token`.

**Giành phiên ở runner:** job mở đầu bằng `UPDATE … SET busy_until = now() + 240 s WHERE id = $id AND busy_token = $token AND busy_until IS NULL RETURNING …`. Không khớp (lệnh đã bị thay, hoặc một job trùng đã giành trước) thì job kết thúc ngay, không gọi mô hình. Thời hạn 240 s tính **từ lúc job bắt đầu chạy**, không phải lúc xếp hàng, nên pg-boss dồn việc lâu không làm lệnh thứ hai lọt qua. Job xong thì đặt `busy_token = NULL` với điều kiện token còn khớp. Job chết giữa chừng thì `busy_until` hết hạn và lệnh sau được nhận. API chỉ thay một token chưa được giành khi token đó đã cũ hơn 10 phút (job bị mất trong hàng đợi): điều kiện thêm `OR (busy_until IS NULL AND busy_since < now() - 10 min)`.

Runner chạy job, ghi kết quả vào phiên, rồi `pg_notify('skill_builder_events', {sessionId, memberId, kind})`. API mở thêm một `LISTEN`, đẩy frame `{type: 'builder', …}` tới đúng người qua cùng hub WebSocket của web chat (client đăng ký `builder:<sessionId>`, hub kiểm `member_id` của phiên). Client tải lại trạng thái phiên bằng `GET /api/skill-builder/sessions/:id` sau mỗi frame, giống mẫu "đồng bộ sau đăng ký" của web chat. Payload notify chỉ có id, nên không đụng giới hạn 8 KB.

Phương án đã cân nhắc: API gọi cổng mô hình ngay trong request. Bỏ vì chạy thử cần vòng lặp runtime (nằm ở runner) dài tới 180 giây, và tách hai đường gọi (API và runner) thì trần chi phí phải kiểm ở hai nơi.

### D5. Chạy thử: tách phần ghi `Task` của vòng lặp

`runLoop` nhận thêm một tham số `sink: LoopSink` thay cho các lệnh ghi `Task` đang gọi thẳng: `recordStep`, `onSkillLoaded`, `onConnectorCall` (bump activity), `onActionEnd`, và `runtimes` (connector, action, skill files). `TaskSink` là đúng code hiện tại, chuyển nguyên sang. `TrialSink` dùng cho chạy thử:

- `load_skill` / `read_skill_file`: đọc `SKILL.md` của phiên. File đi kèm (file thật, cắt 32 KB như #138) lấy từ `skill_builder_files` với phiên tạo mới, và từ file của `base_version_id` với phiên sửa (phiên sửa không có file tải lên). Danh sách kỹ năng của worker giả chỉ có bản nháp này.
- Connector: khai báo đủ tool của mọi connector trong danh sách code, mức `write`, để mô hình thấy như một worker có quyền đầy đủ. Mọi lần gọi trả `toolData` của bộ giả trong `<data source="giả lập:<tên tool>">`; tool ghi hoặc gửi trả "Đã giả lập <hành động>, không có gì được ghi hay gửi". Không có `WorkerGrant` hay `Approval`, không có lệnh mạng.
- Không có `Task`: `taskId`, `workerId` là null khi gọi cổng; `recordStep` chỉ cộng tiền vào phiên.
- Giới hạn bước, thời gian, chi phí dùng đúng `checkTaskLimits` và biến môi trường của #123.
- Prompt hệ thống: dùng `buildSystemPrompt` (`packages/core/src/runtime/prompt.ts`) của worker với hồ sơ giả "Nhân viên số chạy thử" (Chính thức, không phòng ban), để hành vi giống worker thật nhất.

Kết quả lưu vào phiên: các bước (tên tool, giả lập hay không, thời gian), câu trả lời, lý do dừng, chi phí. Mỗi bộ dữ liệu chỉ giữ kết quả lần chạy gần nhất.

Phương án đã cân nhắc: viết một vòng lặp riêng cho chạy thử. Bỏ vì Harry chốt "runtime thật"; vòng lặp riêng sẽ lệch dần khỏi runtime (cách nạp kỹ năng, prompt, giới hạn). Rủi ro của việc tách sink được giữ bằng bộ test runtime hiện có, phải xanh mà không sửa test.

**Kỹ năng có `scripts/` (phiên sửa):** chưa có tool chạy script (change 15). Chạy thử ghi một dòng "Chạy script chưa hỗ trợ khi chạy thử" trong kết quả.

### D6. Dữ liệu giả

Sau lượt đầu tiên mà bản nháp có mục "Cần có" không rỗng, job yêu cầu `testData` (2 bộ). Bộ do trợ lý tạo có nhãn `assistant`, bộ người dùng viết có nhãn `user`. Mỗi bộ `{id, label ≤ 80, input ≤ 2.000, toolData ≤ 6.000}`, tổng ≤ 8 KB, tối đa 5 bộ. Có các route sửa / xoá / thêm. Người dùng cũng nhờ được trợ lý tạo lại, và lần đó tính như một lượt sửa. Dữ liệu giả không bao giờ ra khỏi phiên.

### D7. Chi phí và trần

- Mọi lần gọi của phiên: `gateway.generate({ companyId, workerId: null, taskId: null })`, nên thành "Chi phí chung" (#263) mà không đổi bảng lương hay báo cáo sáng.
- **Hạn mức ngày mỗi người** (0.2 #285): 100.000đ / người / ngày giờ VN, `SKILL_BUILDER_MAX_VND_PER_DAY`. Sau mỗi lần gọi, cộng `chargeMicroVnd` vào **cả** phiên và `skill_builder_usage` trong cùng giao dịch ghi kết quả bước. Mở phiên cần phần còn lại của ngày > 0 (409). Lý do: trần phiên không chặn được việc mở phiên mới liên tục, và `cost_entries` không ghi người.
- Trước mỗi lần gọi (mỗi lượt, mỗi bước của chạy thử): `spent ≥ 20.000đ` của phiên **hoặc** tổng ngày của người ≥ hạn mức ngày thì dừng. Như #123, một phiên vượt trần tối đa một lần gọi (≤ 2.048 token ra). API cũng từ chối ngay (409) khi đã chạm trần, khi `trial_count ≥ 10`, hoặc khi phiên đang bận.
- Mỗi lượt trợ lý tối đa 4.096 token ra (đủ cho bản nháp 5 mục), mỗi bước chạy thử 2.048 như worker.
- Hết credit (`CreditExhaustedError`) → lượt dừng với "Công ty đã hết credit"; sửa tay và lưu vẫn được.
- Mở phiên cần số dư > 0 (402). Ước lượng 3.000–8.000đ / phiên trên bản vẽ là lời hứa giao diện, không kiểm trong code.

Trần 20.000đ và 10 lần đọc từ biến môi trường của runner và API (`SKILL_BUILDER_MAX_VND`, `SKILL_BUILDER_MAX_TRIALS`), mặc định như đã chốt.

### D8. Mô hình của trợ lý

Bảng `platform_settings` (một dòng, không thuộc công ty, như `model_prices`) có `skill_builder_provider`, `skill_builder_model`. Route `PUT /api/platform/settings/skill-builder-model` kiểm mô hình có giá hiện hành, ghi `platform_audit_events`. Runner đọc cài đặt ở **mỗi lượt** (không cache), null thì dùng `WORKER_MODEL`. Chạy thử luôn dùng `WORKER_MODEL`: nó giả lập worker, nên phải chạy bằng mô hình worker thật dùng. Màn `/platform/prices` thêm một ô chọn. Phần giao diện nhỏ này làm luôn ở change này vì nằm trên màn platform đã có.

### D9. Lưu

- **Tạo mới:** gọi `createSkill` (`apps/api/src/skills/create.ts`) với gói gồm `SKILL.md` + `skill_builder_files` và nguồn mới `'skill.created_from_builder'` (thêm vào `CreateSource`, cạnh `skill.created_from_template`, `skill.imported`), trong cùng giao dịch xoá phiên. Trùng tên → 409, phiên giữ nguyên. Kết quả là kỹ năng Nháp, v1 nháp, nên luật "Chỉ giao kỹ năng đã duyệt" của `worker-skills` chặn việc giao mà không cần code mới.
- **Sửa:** gọi `saveDraft` (`apps/api/src/skills/versions.ts`), hàm này tạo version nháp kế tiếp nếu chưa có và ghi `skill.version_created` như hiện nay, với `SKILL.md` mới; file đi kèm của bản gốc giữ nguyên. Chống ghi đè: so `base_version_id` + revision bản nháp lúc mở phiên với hiện tại, lệch thì 409. Thêm một `AuditEvent` `skill.draft_edited_from_builder`.
- Cả hai sự kiện của trình tạo có `details: { trials, spentVnd }`.

### D9b. Phiên kết thúc không lưu

Bỏ phiên, phiên bị thay bằng phiên mới, và phiên hết hạn đều đi qua một hàm `endSession(tx, session, reason)`. Nếu `spent_micro_vnd > 0`, hàm ghi `AuditEvent` `skill_builder.session_ended` (`actor` = người của phiên, `details: { reason: 'discarded' | 'replaced' | 'expired', spentVnd, trials, mode, skillId? }`), rồi xoá phiên và file. Job dọn chạy trong ngữ cảnh công ty của từng phiên (`withCompany`), nên sự kiện rơi đúng công ty. Phiên chưa tiêu gì thì không ghi, tránh nhiễu nhật ký.

### D10. Chặn gửi duyệt khi còn `[CẦN BỔ SUNG`

Hàm `findMissingMarkers(skillMd)` trong `packages/skills` đếm chuỗi `[CẦN BỔ SUNG` (so sau chuẩn hoá NFC). Route gửi duyệt version gọi nó trước khi tạo `Review` và trả 422 `{ code: 'missing_sections', count, sections: ['Các bước', …] }`. Tên mục là tiêu đề `## ` gần nhất phía trên dấu (dấu nằm trên mọi tiêu đề thì là "Đầu file"), để 14b chỉ đúng chỗ. Áp dụng cho mọi kỹ năng. Kỹ năng mẫu và kỹ năng đã có không chứa chuỗi này (test kiểm 10 mẫu).

### D11. API

| Route | Việc |
|---|---|
| `POST /api/skill-builder/sessions` | JSON: mở phiên tạo mới (`{ story }`) hoặc sửa (`{ skillId }`) → 201; chưa gọi mô hình |
| `PUT / DELETE …/:id/files/*` | thêm / thay / xoá một file đi kèm, thân thô như `PUT /api/skills/:id/draft/files/*` (dùng lại `addContentTypeParser` và bộ kiểm tra `skill-package`); phiên sửa → 422 |
| `POST …/:id/start` | bắt đầu lượt 1 (sau khi thêm file) → 202 |
| `GET /api/skill-builder/sessions/:id` | trạng thái phiên: bản nháp, revision, kiểm tra, lượt, dữ liệu giả, kết quả chạy thử, chi phí |
| `POST …/:id/messages` `{ text, clientMessageId }` | lượt trả lời / sửa → 202 |
| `POST …/:id/write-now` | viết luôn → 202 |
| `PUT …/:id/draft` `{ skillMd, revision }` | sửa tay → 200 / 409 / 422 |
| `POST / PUT / DELETE …/:id/test-data[/:dataId]` | dữ liệu giả |
| `POST …/:id/trials` `{ testDataId }` | chạy thử → 202 |
| `POST …/:id/save` `{ revision }` | lưu → 201 (kỹ năng) / 200 (version) |
| `DELETE …/:id` | bỏ phiên → 204 |
| `PUT /api/platform/settings/skill-builder-model` | D8 |

Phiên không thuộc người gọi → 404. `clientMessageId` chống gửi trùng như web chat. Không dùng `@fastify/multipart` hay `@fastify/rate-limit` (chưa có trong repo). Giới hạn 30 lệnh tạo lượt / phút / người dùng `perKeyLimit` theo `memberId` (`apps/api/src/plugins/request-guards.ts`), cùng cách giới hạn 20 tin / phút của web chat (#133). Giới hạn này đếm trong bộ nhớ của mỗi tiến trình API; nó chỉ để chặn bấm dồn. Các giới hạn có tiền (trần phiên, hạn mức ngày, 10 lần chạy thử) và "một việc đang chạy mỗi phiên" đều đếm trong DB nên vẫn đúng khi có nhiều tiến trình API.

### D12. Nội dung là dữ liệu

Prompt hệ thống của trợ lý ở dạng hằng trong code. Đoạn kể, các câu trả lời, `SKILL.md` hiện tại và file text đi kèm (≤ 32 KB mỗi file, tối đa 64 KB tổng mỗi lượt) đi vào tin `user` dưới dạng `<data source="user_story|user_answer|current_draft|file:<đường dẫn>">`. File không phải text (xlsx, docx, pdf, ảnh) chỉ nêu tên và kích thước. Trợ lý không có tool nào khác ngoài `reply`. Bản nháp sinh ra có thể chứa câu lừa do đoạn kể đưa vào; chỗ đó do bộ quét của `Review` bắt khi gửi duyệt, như mọi kỹ năng.

## Risks / Trade-offs

- [Tách `LoopSink` chạm vào đường chạy chính của worker] → chuyển nguyên code thành `TaskSink`; toàn bộ test runtime, Telegram, Zalo, duyệt việc và connector phải xanh mà không sửa assertion; làm thành một PR riêng (nửa 1) trước phần trình tạo.
- [Trợ lý thấy tool connector của mọi connector, mô hình có thể "thích" gọi tool] → đó cũng là hành vi của worker thật có quyền; chạy thử cho người dùng thấy rõ từng tool đã gọi để chỉnh "Không được làm".
- [Phiên giữ ở DB trái tinh thần "không lưu phiên dở"] → chỉ giữ tối đa 2 giờ, xoá khi lưu / bỏ, không có API liệt kê phiên, không mở lại được. Ghi rõ ở 0.2 #281 để Harry chốt.
- [`[CẦN BỔ SUNG` có thể xuất hiện hợp lệ trong nội dung kỹ năng] → khả năng rất thấp; thông báo 422 nói rõ chỗ còn dấu để người dùng sửa.
- [Đổi mô hình trợ lý sang mô hình yếu làm khung trả sai nhiều] → D1 giữ bản nháp cũ khi lỗi; platform admin đổi lại được ngay.
- [Chi phí một lượt viết bản nháp lớn hơn một bước worker] → trần 4.096 token ra mỗi lượt, trần 20.000đ / phiên và 100.000đ / người / ngày.
- [Giới hạn 30 lệnh / phút đếm trong bộ nhớ, lệch khi có nhiều tiến trình API] → chấp nhận như web chat (#133); mọi giới hạn có tiền đếm trong DB.

## Migration Plan

Migration chỉ thêm: `platform_settings`, `skill_builder_sessions`, `skill_builder_files`, `skill_builder_usage` kèm RLS và index. Không đổi cột cũ. Rollback bằng `deploy.sh --rollback`: bản cũ không đọc các bảng mới; phiên dở mất (chấp nhận được, phiên vốn tạm). Đăng ký job `skill-builder.sweep` lúc runner khởi động.

Chia apply thành hai nửa (như change 13):
1. Nửa 1: `packages/skills` (khung, ghép, dấu thiếu), chặn gửi duyệt, cài đặt mô hình platform, tách `LoopSink`.
2. Nửa 2: bảng phiên, route, job lượt / chạy thử / dọn, WebSocket.

## Open Questions

- Ước lượng "3.000 – 8.000đ / phiên" trên màn Bắt đầu: đo lại sau khi có số liệu thật từ staging rồi chỉnh chữ ở 14b. Không đổi spec.
