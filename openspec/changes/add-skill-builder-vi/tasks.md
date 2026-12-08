# Tasks: add-skill-builder-vi (change 14)

Change này chỉ có API + job + ô chọn mô hình ở màn platform. Màn trình tạo là change 14b `add-skill-builder-ui`. Mọi test dùng mô hình giả (`packages/llm/src/testing.ts`); không gọi API thật. Apply làm hai nửa, mỗi nửa một PR (design Migration Plan).

## 1. Nửa 1: Khung SKILL.md trong `packages/skills`

- [ ] 1.1 `builder.ts` (D1): Zod schema `BuilderDraft` (5 mục, `missing`), `renderSkillMd(draft, { fixedName? })` ghép frontmatter + `# tiêu đề` + 5 mục đúng thứ tự + dòng `[CẦN BỔ SUNG: …]`, sửa `name` bằng `suggestName`, ép `name` khi có `fixedName`, cắt mô tả 1.024 ký tự và cả file ≤ 200 KB; `skeletonDraft(story)`; `findMissingMarkers(skillMd)` (chuẩn hoá NFC). Xong khi unit test: bản đủ mục khớp snapshot; `name` "Xác Nhận Đơn!!" → `xac-nhan-don`; phiên sửa luôn giữ `name` cũ; mô tả 2.000 ký tự bị cắt; mục rỗng có dòng `[CẦN BỔ SUNG`; **test thuộc tính 500 đầu ra giả có seed (đúng khung, thiếu trường, sai kiểu, chuỗi rỗng, 300 KB, ký tự điều khiển) → mọi kết quả qua `parseSkillMd` không lỗi và ≤ 200 KB**; 10 kỹ năng mẫu không có dấu `[CẦN BỔ SUNG`.
- [ ] 1.2 `mergeManualEdit(current, draft)` (D1, sửa tay): giữ các mục lạ của người dùng ở cuối file khi trợ lý viết lại. Xong khi unit test: file có thêm `## Ghi chú` → sau lượt trợ lý vẫn còn mục đó, 5 mục khung được thay.

## 2. Nửa 1: Chặn gửi duyệt và mô hình trợ lý

- [ ] 2.1 `submitDraft` (D10, spec `skill-library` "Gửi duyệt version"): gọi `findMissingMarkers` trước khi quét, trả 422 `missing_sections` kèm `count`. Xong khi test tích hợp API: bản nháp có 2 dấu → 422 "Còn 2 chỗ cần bổ sung", không có `Review`, bản nháp vẫn Nháp; bỏ dấu rồi gửi → 201 như cũ; id kỹ năng công ty B → 404; các test gửi duyệt cũ xanh không sửa.
- [ ] 2.2 Migration chỉ thêm `platform_settings` (một dòng, khoá `id = 1` + CHECK, không RLS công ty, quyền như `model_prices`) và hàm đọc / ghi trong `packages/db` (D8). Route `GET/PUT /api/platform/settings/skill-builder-model` (Zod, mô hình phải có giá hiện hành, ghi `platform_audit_events`). Xong khi test tích hợp: chọn mô hình có giá → lưu + một dòng nhật ký platform; mô hình chưa có giá → 400, không đổi; Owner công ty gọi → 404 + `AuditEvent` truy cập không tìm thấy (spec `platform-admin`); chưa đăng nhập → 404.
- [ ] 2.3 Ô chọn "Mô hình trợ lý tạo kỹ năng" trên màn `/platform/prices` (chuỗi trong file i18n; danh sách = mô hình có giá; "Dùng mô hình chung của worker" khi chưa chọn). Xong khi e2e Playwright: platform admin chọn, tải lại trang vẫn còn; trạng thái lỗi 400 hiện câu tiếng Việt.

## 3. Nửa 1: Tách phần ghi `Task` khỏi vòng lặp runtime

- [ ] 3.1 `runLoop` nhận `sink: LoopSink` (D5): chuyển `recordStep`, `recordTaskSkill`, `bumpActivity`, `recordActionEnd`, xử lý `onDenied` sang `TaskSink`; nguồn file kỹ năng, connector và hành động đi qua `sink`. Không đổi hành vi. Xong khi `pnpm test` + `pnpm test:int` của `apps/runner`, `packages/channels`, `apps/api` xanh **mà không sửa assertion nào**, và `pnpm typecheck` xanh.
- [ ] 3.2 Kết thúc nửa 1: `pnpm ci:runner` xanh; PR "half 1 (change 14)" (Refs #15).

## 4. Nửa 2: Bảng phiên

- [ ] 4.1 Migration chỉ thêm `skill_builder_sessions` và `skill_builder_files` theo D3: `company_id NOT NULL`, FK hai cột tới `members`, `skills`, `skill_versions`; unique `(company_id, user_id)`; RLS theo `app.company_id`; chỉ mục `last_active_at`; CHECK `question_round` 0–3, `trial_count ≥ 0`, `spent_micro_vnd ≥ 0`. `packages/db/src/skill-builder.ts`: mở (xoá phiên cũ cùng người trong cùng giao dịch), đọc theo `(id, user_id)`, cập nhật có `draft_revision`, đặt / nhả `busy_until`, cộng chi phí và số lần chạy thử, xoá, dọn phiên > 2 giờ. Xong khi test tích hợp: tách công ty cho cả hai bảng; người B cùng công ty đọc phiên của A → không thấy; mở phiên thứ hai → phiên và file cũ mất; cập nhật với revision cũ → từ chối; dọn xoá đúng phiên 2 giờ 1 phút và giữ phiên 1 giờ 59 phút; `CostEntry` còn sau khi xoá phiên.

## 5. Nửa 2: Job của runner

- [ ] 5.1 Job `skill-builder.turn` (D1, D2, D6, D7, D12): đọc mô hình trợ lý (D8, mỗi lượt), dựng tin bọc `<data source=…>`, gọi cổng với tool `reply` bắt buộc, `workerId`/`taskId` null, tối đa 4.096 token ra; kiểm trần trước khi gọi; áp luật lượt hỏi (≤ 3 câu, bỏ câu hỏi khi hết lượt / viết luôn); ghép bản nháp bằng `renderSkillMd`, lỗi thì giữ bản cũ; tạo 2 bộ dữ liệu giả khi mục "Cần có" có nội dung lần đầu; ghi phiên + `pg_notify('skill_builder_events')`; luôn nhả `busy_until`. Xong khi test tích hợp với mô hình giả: lượt 1 có `understood` + ≤ 3 câu + bản nháp; mô hình trả 5 câu → 3; lượt 3 xong không còn câu hỏi, chỗ thiếu có dấu; viết luôn ở lượt 1; JSON hỏng → bản nháp cũ + lỗi, vẫn tính tiền; **mọi bản nháp qua `parseSkillMd`**; đoạn kể có câu lừa nằm trong `<data source="user_story">`; `CostEntry` không worker, không task, thuộc đúng công ty; trần 20.000đ chạm → không gọi mô hình; hết credit giữa lượt → lỗi "Công ty đã hết credit", phiên vẫn lưu được; chưa chọn mô hình → dùng `WORKER_MODEL`.
- [ ] 5.2 Job `skill-builder.trial` với `TrialSink` (D5): kỹ năng = bản nháp của phiên, file đi kèm thật (cắt 32 KB), connector đủ tool mức `write` trả `toolData` bọc `<data source="giả lập:…">`, tool ghi / gửi trả "Đã giả lập …", `checkTaskLimits` như #123, `WORKER_MODEL`; ghi các bước, câu trả lời, lý do dừng, chi phí, cộng `trial_count`. Xong khi test tích hợp: đọc sheet → dữ liệu bộ giả, bước "giả lập", **không có yêu cầu mạng nào tới Google / SMTP / Telegram (chặn mạng trong test)**; gửi email → "Đã giả lập gửi", không `Approval`, không `Task`, không `worker_activity`; vượt 12 bước → dừng đúng lý do; kỹ năng có `scripts/` → dòng "Chạy script chưa hỗ trợ khi chạy thử"; lần thứ 11 bị chặn ở job dù API bị vượt qua; bảng lương tháng có thêm đúng chi phí vào "Chi phí chung", không worker nào có thêm việc.
- [ ] 5.3 Job `skill-builder.sweep` mỗi 10 phút, đăng ký lúc runner khởi động; `SKILL_BUILDER_MAX_VND`, `SKILL_BUILDER_MAX_TRIALS` vào cấu hình runner và API (mặc định 20.000, 10; spec `runtime-config`). Xong khi test cấu hình: giá trị sai báo gộp một lần như các biến khác.

## 6. Nửa 2: API và WebSocket

- [ ] 6.1 `apps/api/src/routes/skill-builder.ts` theo D11 (Zod, công ty và người từ phiên đăng nhập, file theo luật `skill-package`, `@fastify/rate-limit` 30 lệnh / phút / người, 402 khi số dư ≤ 0, 409 khi bận / chạm trần / 10 lần chạy thử, `clientMessageId` chống trùng). `GET` trả bản nháp, revision, danh sách kiểm tra (gồm tên trùng + gợi ý tên mới, `[CẦN BỔ SUNG]`, số file, dung lượng, mức rủi ro gợi ý bằng hàm quét của `Review`), lượt, dữ liệu giả, kết quả chạy thử, chi phí / trần. Xong khi test tích hợp API: từng kịch bản của spec `skill-builder` (mở phiên, file `.exe` → 422, hết credit → 402, sửa kỹ năng có v3 chờ duyệt, sửa đổi `name` → 422, sửa tay trùng revision → 409, 6 bộ dữ liệu giả → 422, gửi khi bận → 409, trần tiền / trần lần chạy thử → 409); **Owner đọc phiên của Nhân viên → 404; người công ty A dùng id phiên / id kỹ năng công ty B → 404 và dữ liệu B không đổi**; tên trùng chỉ xét công ty mình.
- [ ] 6.2 Lưu (D9): tạo mới qua `createSkill` nguồn `skill.created_from_builder`; sửa qua `saveDraft` + `skill.draft_edited_from_builder`; cả hai trong một giao dịch với xoá phiên, `details` có số lần chạy thử và tiền. Xong khi test tích hợp: lưu → kỹ năng Nháp v1 có `SKILL.md` + file đi kèm, phiên mất; còn `[CẦN BỔ SUNG]` vẫn lưu được; tên trùng → 409, phiên còn; **giao kỹ năng vừa lưu cho worker Chính thức → bị từ chối vì chưa có version duyệt**; lưu phiên sửa từ v3 → v4 nháp với đúng file của v3, worker vẫn v2; người khác đã lưu bản nháp mới → 409; `AuditEvent` có nguồn trình tạo, 3 lần chạy thử, 6.420đ; mở / bỏ phiên không có `AuditEvent`.
- [ ] 6.3 WebSocket (D4): listener `LISTEN skill_builder_events` (dùng lại kết nối riêng của listener chat), hub nhận đăng ký `builder:<sessionId>` chỉ khi phiên thuộc người của kết nối, đẩy frame `{ type: 'builder', kind }`. Xong khi test tích hợp: người của phiên nhận frame sau lượt; người khác cùng công ty đăng ký → bị từ chối, không nhận gì; mất LISTEN thì `/health/ready` báo như listener chat.

## 7. Kiểm tra cuối

- [ ] 7.1 `openspec validate --all --strict`, `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm test:int` xanh; test import xác nhận chỉ `packages/llm` import SDK mô hình.
- [ ] 7.2 `pnpm ci:runner` xanh; PR "half 2 (change 14)" (Refs #15) kèm danh sách kịch bản đã có test.

## Workflow follow-up

- Archive change sau khi nửa 2 merge; đánh dấu ROADMAP dòng 14 ✅; mở issue cho 14b `add-skill-builder-ui`.
