# Tasks: add-approval-inbox (change 7)

> Nửa 1 (nhóm 1–6): dữ liệu, engine, runtime, API, Telegram, hạn — test bằng API + Telegram giả.
> Nửa 2 (nhóm 7–9): giao diện + kiểm tra toàn bộ. Mỗi nửa vừa một buổi.
> Test dùng mô hình giả (`packages/llm` testing) và kênh giả; không gọi API thật.

## 1. Tài liệu và quyền

- [x] 1.1 Ma trận quyền mục 1 trong `docs/requirements.md`: thêm hàng "Sửa quy tắc duyệt của worker" (#185) (Owner ✓, Admin ✓, Trưởng phòng ✓ phòng mình, Nhân viên —); thêm `approvalRule.manage` vào `packages/core/src/access/permissions.ts`. Kiểm: test ma trận (`pnpm test` — permissions.test.ts) khớp bảng.
- [x] 1.2 `docs/architecture.md`: Task `waiting_approval`, `decide`, job `approval.notify|execute|sync`, `sendApproval` trên `ChannelAdapter`, quét hạn trong `reap`. Kiểm: đọc lại khớp design D5–D11.
- [x] 1.3 `runtime-config`: biến `DEMO_ACTIONS` (runner + api), lỗi cấu hình khi bật cùng `NODE_ENV=production`; thêm vào `.env.example` với ghi chú "chỉ staging". Kiểm: unit test cấu hình (bật ở production → lỗi gom một lần, không in giá trị).

## 2. Dữ liệu (`packages/db`)

- [x] 2.1 Migration A (riêng): `task_status` thêm `waiting_approval`; `task_message_role` thêm `approval`. Migration B **không** nhắc tới hai giá trị này (migrator chạy mọi migration chờ trong một giao dịch). Kiểm: `pnpm test:int` migrate A + B **một lần** từ schema của `main` thành công.
- [x] 2.2 Migration B: bảng `approval_rules`, `approvals`, `approval_requirements`, `approval_notifications` (company_id NOT NULL, khoá ngoại ghép, RLS ENABLE + FORCE, unique mã đang chờ, unique một quy tắc Bắt buộc / hành động / worker, unique một phần `(company_id, worker_id, assigner_member_id, dedupe_key)` khi `pending | approved | executing`); `task_messages.approval_id` nullable; CHECK `tasks_stop_reason_known` thêm `approval_rejected`, `approval_expired`. Kiểm: test tích hợp RLS — ngữ cảnh công ty B không đọc / sửa được dòng công ty A ở cả 4 bảng.
- [x] 2.3 Truy vấn qua `withCompany`: CRUD quy tắc, tạo `Approval` + requirements + `Task → waiting_approval` trong một giao dịch, `lockApproval` (`FOR UPDATE`), danh sách hộp duyệt (3 hộp, cursor), đếm việc chờ, quét `remind_at` / `expires_at` theo `now()` của PostgreSQL. Kiểm: test tích hợp cho từng truy vấn, gồm tách công ty.
- [x] 2.4 Đẩy việc kế tiếp trong cuộc trò chuyện coi `waiting_approval` như đã xong (D5). Kiểm: test tích hợp "Việc trước đang chờ duyệt → việc mới chạy ngay".
- [x] 2.5 Job dọn 90 ngày xoá `proposed_payload`, `approved_payload`, `reject_reason`, `result_text`. Kiểm: test tích hợp "Approval cũ" giữ trạng thái, mất nội dung.

## 3. Engine (`packages/core/src/approvals`, hàm thuần)

- [x] 3.1 `actions.ts`: kiểu `ActionDefinition`, danh mục, `demo.send` (Zod tham số, điều kiện, `mandatoryConditions`, `editable`, `summarize`, `execute` không gửi gì). Kiểm: unit test tham số hợp lệ / sai, `summarize` ≤ 600 ký tự.
- [x] 3.2 `conditions.ts`: `always`, `external_recipient` (so email thành viên đang hoạt động, không phân biệt hoa thường), `table`, `amount_gt` (số nguyên, "lớn hơn" chặt). Kiểm: unit test biên (bằng ngưỡng không khớp; email thành viên đã khoá = ngoài công ty).
- [x] 3.3 `rules.ts`: Zod quy tắc theo hành động, quy tắc Bắt buộc ảo, luật sửa / xoá Bắt buộc (#184), tối đa 20. Kiểm: unit test điều kiện không thuộc hành động → lỗi; xoá Bắt buộc → lỗi; thu hẹp gửi ra ngoài được, ghi dữ liệu không.
- [x] 3.4 `evaluate.ts`: Nháp / Thử việc → người quản lý (#183); Chính thức → quy tắc khớp, gộp nhóm (#176). Kiểm: unit test đủ các kịch bản của spec `approval-rules` "Quyết định cần duyệt trong code", "Nhiều quy tắc cùng khớp", "Worker Nháp và Thử việc…".
- [x] 3.5 `eligibility.ts`: `isEligible` theo dữ liệu hiện tại, nhóm rỗng → Owner hoặc Admin, người bị khoá không bao giờ đủ, Owner / Admin không duyệt thay (#177). Kiểm: unit test kịch bản "Người quản lý đổi trong lúc chờ", "Owner bấm việc của người quản lý", "Worker chưa có người quản lý".
- [x] 3.6 `sentence.ts` + `notices.vi.ts`: câu quy tắc, câu báo chờ duyệt / đã đồng ý / từ chối / hết hạn / huỷ, từ i18n. Kiểm: snapshot test câu tiếng Việt.

## 4. Runtime và job (`apps/runner`)

- [x] 4.1 `runActionTool` trong `loop.ts`: Zod → `evaluate` → chạy ngay hoặc tạo `Approval`, kết thúc vòng lặp, bỏ lời gọi còn lại trong bước; tool `demo_send` chỉ khi `DEMO_ACTIONS`. Kiểm: **test bắt buộc** "hành động có quy tắc không chạy trước khi duyệt" — mô hình giả gọi `demo_send` ngoài công ty → `execute` không được gọi, `Task` `waiting_approval`, không có lần gọi mô hình thứ hai, người giao việc nhận câu chờ duyệt.
- [x] 4.1b Chống `Approval` trùng (#194): `dedupe_key`, kiểm trước khi tạo + bắt lỗi unique khi chạy đua, tool trả "đã có yêu cầu duyệt <mã>" và vòng lặp tiếp; nạp `Task` thêm khối `<data source="approvals:pending">` (mã + tóm tắt, tối đa 5). Kiểm: test tích hợp — `Task` thứ hai gọi lại `demo_send` cùng tham số khi việc đầu còn chờ → vẫn một `Approval`, `execute` không gọi; tham số khác → `Approval` mới; hai `Task` tạo cùng lúc → một `Approval`; ngữ cảnh `Task` mới có mã việc đang chờ.
- [x] 4.2 `decide` (dùng chung api + webhook): khoá dòng, quyền lúc bấm, lần bấm đầu thắng, sửa + đánh giá lại, từ chối huỷ `Task`, đủ đồng ý → job `approval.execute` trong cùng giao dịch, `AuditEvent` với `via`. Kiểm: test tích hợp hai lần bấm đồng thời → một lần thắng, một lần `AlreadyDecided`; bản sửa vượt ngưỡng → 409; sửa sau khi một nhóm đã đồng ý → 409 (#193), `approved_payload` vẫn NULL. Sau khi sửa, `approval_requirements` **thay bằng kết quả `evaluate` trên bản sửa** — thêm nhóm (409 nếu người sửa không thuộc) và **bớt nhóm**; test: hạ số tiền dưới ngưỡng → bỏ nhóm "Owner hoặc Admin", người quản lý đồng ý một lần là đủ (re-review PR #64).
- [x] 4.3 Job `approval.execute`: `approved → executing` có điều kiện, kiểm lại trạng thái worker, `execute`, `Task` Xong + câu cố định; lỗi → Lỗi, không chạy lại; `executing` quá 5 phút → `failed` trong `reap`. Kiểm: test tích hợp chạy đúng một lần khi job giao hai lần; không có `CostEntry`.
- [x] 4.4 Quét hạn trong `reap`: nhắc 24 giờ một lần, hết hạn 72 giờ → `Task` Đã huỷ + báo người giao việc và người duyệt. Kiểm: **test bắt buộc** "quá 72 giờ → Task bị hủy, người giao việc được báo" — dời giờ bằng cách đặt `created_at / remind_at / expires_at` lùi trong DB; kiểm lời nhắc chỉ một lần dù quét nhiều lần.
- [x] 4.5 Worker Tạm nghỉ / Nghỉ việc huỷ `Approval` `pending | approved` trong cùng giao dịch chuyển trạng thái (D10). Kiểm: test tích hợp kịch bản "Tạm nghỉ khi đang chờ".

## 5. Kênh báo (`packages/channels`, `packages/mail`)

- [x] 5.1 `ChannelAdapter.sendApproval` / `updateApproval`: Telegram (inline keyboard `ap:<uuid>:a|r` + URL, `editMessageText` bỏ nút), web (tin `role = approval` + sự kiện `approval` qua `pg_notify`); kênh giả ghi lại. Kiểm: unit test dữ liệu nút ≤ 64 byte, không chứa nội dung; kênh giả.
- [x] 5.2 Job `approval.notify` / `approval.sync`: chọn đường theo D8 (Telegram → email khi 403 / không đủ điều kiện; thẻ web khi người giao việc là người duyệt; nhóm chỉ câu chung), ghi `approval_notifications`. Kiểm: test tích hợp "Worker Thử việc → email", "Bot không nhắn được → email, nhắc cũng email", "Việc giao trong nhóm → nhóm không có nội dung".
- [x] 5.3 Email báo / nhắc duyệt (`packages/mail`): chỉ worker, loại hành động, mã, link. Kiểm: unit test nội dung email không chứa tham số hành động.

## 6. API (`apps/api`)

- [x] 6.1 Route quy tắc: `GET|POST /api/workers/:id/approval-rules`, `PATCH|DELETE …/:ruleId`, `GET /api/approval-actions?workerId=`; quyền `approvalRule.manage`; `AuditEvent` không chứa ngưỡng / tên bảng. Kiểm: test tích hợp 403 cho Nhân viên quản lý, Trưởng phòng phòng khác; 404 công ty khác; 409 xoá Bắt buộc.
- [x] 6.2 Route hộp duyệt: `GET /api/approvals?box=`, `GET /api/approvals/count`, `GET /api/approvals/:id` (404 cho người không liên quan, kể cả Owner), `POST …/approve {edited?}`, `POST …/reject {reason?}`, giới hạn 30 / phút / người bằng `perKeyLimit` có sẵn (không thêm `@fastify/rate-limit`). Kiểm: **test bắt buộc** "người không có quyền bấm duyệt → bị từ chối" (403 + `AuditEvent`, `Approval` vẫn chờ, `execute` không gọi); test tách công ty cho mọi route.
- [x] 6.3 Webhook Telegram: nhánh `callback_query` (chỉ chat riêng, `ap:<uuid>:a|c|x|r`, tra người bấm trong công ty của bot, `answerCallbackQuery`, chống trùng bằng `channel_updates`); `a` chỉ sửa tin thành bước xác nhận `Gửi` / `Thôi`, `c` gọi `decide`, `x` trả tin về 3 nút, `r` gọi `decide` từ chối (#192). Kiểm: test tích hợp với Telegram giả — bấm `a` **không** gọi `decide` và `Approval` vẫn chờ, bấm `c` mới duyệt; `x` trả 3 nút; `c` sau khi đã quyết trên web → "đã được xử lý"; tài khoản chưa ghép bị từ chối; id `Approval` công ty khác → "không có quyền".
- [x] 6.4 DTO tin web chat: `role = approval` kèm trạng thái `Approval` và `canDecide` theo người xem; `noticeKind` cho câu báo từ chối / hết hạn / huỷ = `warn`, lỗi thực hiện = `stop`. Kiểm: test tích hợp API đọc tin.

## 7. Giao diện — hộp duyệt (`apps/web`)

- [ ] 7.1 `lib/approvals.ts` (TanStack Query, refetch 30 giây + khi focus), `i18n/approvals.vi.ts`; mục "Hộp duyệt việc" + số việc chờ ở `AppShell`. Kiểm: unit test hook; số hiện khi > 0.
- [ ] 7.2 Trang `/approvals` và `/approvals/$id` theo `approval-inbox.html`: ba danh sách, trống, chi tiết (vì sao cần duyệt, việc được giao, nội dung, thanh hạn 72 giờ có vạch 24 giờ, lịch sử), người không có quyền, đã xử lý ở nơi khác, quá hạn. Kiểm: Playwright theo kịch bản spec `approval-inbox`.
- [ ] 7.3 Nút Từ chối (hộp thoại lý do không bắt buộc), Sửa (trường `editable`, đếm chỗ sửa, Bỏ sửa, Đồng ý bản đã sửa), Đồng ý (câu "không lấy lại được"). Ẩn Sửa khi đã có nhóm đồng ý (#193). Kiểm: Playwright — sửa rồi đồng ý → `approved_payload` là bản sửa; bản sửa vượt ngưỡng hiện lỗi 409; `Approval` hai nhóm sau khi nhóm đầu đồng ý → không có nút Sửa.

## 8. Giao diện — quy tắc và web chat

- [ ] 8.1 Tab "Quy tắc duyệt" trên `worker-profile` (`?tab=rules`): danh sách câu, nhãn Bắt buộc, banner Nháp / Thử việc, "Duyệt diễn ra thế nào", trạng thái trống khi chưa có hành động; Nhân viên chỉ xem. Kiểm: Playwright theo vai trò.
- [ ] 8.2 Hộp thoại Thêm / Sửa quy tắc: ba ô (hành động / điều kiện / người duyệt), câu xem trước, Bắt buộc chỉ cho điều kiện được thu hẹp, không có nút xoá. Kiểm: Playwright thêm quy tắc ngưỡng → câu hiện đúng.
- [ ] 8.3 Thẻ duyệt trong web chat (`components/chat`): mã, tóm tắt, nút khi `canDecide`, Sửa mở `/approvals/$id`, cập nhật qua WebSocket. Kiểm: Playwright — người quản lý giao việc cho worker Thử việc (mô hình giả gọi `demo_send`) → thẻ → Đồng ý → câu "đã đồng ý".

## 9. Kiểm tra toàn bộ

- [ ] 9.1 `pnpm lint && pnpm typecheck && pnpm test && pnpm test:int && pnpm e2e` xanh; `openspec validate add-approval-inbox --strict` hợp lệ.
- [ ] 9.2 Ảnh chụp 320 / 768 / 1024 / 1440 cho `/approvals` và tab quy tắc; axe không có lỗi nghiêm trọng; không tràn ngang. Kiểm: Playwright snapshot + `@axe-core/playwright`.

## Workflow follow-up

- Bước 9 của issue #8 (kiểm tra tay trên staging với `DEMO_ACTIONS=1`): ba test bắt buộc + duyệt trên Telegram thật.
- Archive: `/opsx:archive add-approval-inbox`.
