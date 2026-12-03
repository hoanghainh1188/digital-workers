# Tasks: add-schedules (change 8)

> Nửa 1 (nhóm 1–5): dữ liệu, tính giờ, API, tick, báo lỗi, việc nền — test bằng API + đồng hồ giả.
> Nửa 2 (nhóm 6–8): giao diện + kiểm tra toàn bộ. Mỗi nửa vừa một buổi.
> Test dùng mô hình giả (`packages/llm` testing), kênh giả, mailer trong bộ nhớ; không gọi API thật.

## 1. Tài liệu và quyền

- [x] 1.1 Ma trận quyền mục 1 trong `docs/requirements.md`: thêm hàng "Đặt lịch chạy của worker" (#196) (Owner ✓, Admin ✓, Trưởng phòng ✓ phòng mình, Nhân viên —); thêm `schedule.manage` vào `packages/core/src/access/permissions.ts`. Kiểm: test ma trận (`pnpm test` — permissions.test.ts) khớp bảng.
- [x] 1.2 `docs/architecture.md`: tick lịch (`schedule.tick`), `createScheduledTask`, job `schedule.notify`, job `maintenance` (hạn lưu 03:30, nhắc thử việc 08:00). Kiểm: đọc lại khớp design D2–D12.

## 2. Dữ liệu và tính giờ

- [x] 2.1 `packages/core/src/schedules/`: kiểu lặp + Zod (bước 15 phút, `month_day` 0–28, `weekdays` ≠ 0, chỉ dẫn 1–2.000 ký tự, tối đa 10 lịch), `nextRunAt(schedule, after)` theo UTC+7 cố định, câu tiếng Việt ("Thứ 2 – Thứ 6 lúc 08:00", "Ngày cuối tháng lúc 17:00"). Kiểm: unit test — thứ 5 chiều → 08:00 thứ 6 (01:00 UTC); ngày cuối tháng 31/01 → 28/02 và 29/02 năm nhuận; giờ lẻ / ngày 30 bị từ chối; kết quả không đổi khi `TZ` của tiến trình khác.
- [x] 2.2 Migration 0013 (chỉ thêm): enum, `worker_schedules`, `schedule_runs` (unique `(schedule_id, due_at)`), `worker_probation_reminders` (unique `(worker_id, ends_on)`), cột `tasks.schedule_id`, `task_messages.schedule_label`; RLS ENABLE + FORCE; CHECK theo design D1; hàm `app.schedules_due`, `app.retention_cleanup(batch_limit)` (`SECURITY DEFINER`, `GRANT EXECUTE TO dw_app`, xoá một lô mỗi lần gọi). Kiểm: test tích hợp — `dw_app` không `DELETE` được `audit_events`; RLS: công ty A không đọc lịch / lần chạy của B; bản trước (schema cũ + cột mới NULL) vẫn chạy test của nó.
- [x] 2.3 `packages/db/src/schedules.ts`: đọc / tạo / sửa / xoá mềm / bật tắt lịch, lần chạy gần đây, `claimDueSchedule` (khoá, kiểm `next_run_at`, ghi lần chạy, dời `next_run_at`), `createScheduledTask` (D5). Kiểm: test tích hợp — hai lời gọi song song cho cùng lịch đến hạn → một lần chạy, một `Task`; `Task` nguồn `schedule`, người giao việc = người đặt lịch, tin `user` = chỉ dẫn có `schedule_label`.

## 3. API lịch

- [x] 3.1 `GET/POST /api/workers/:id/schedules`, `PATCH/DELETE …/:scheduleId`, `GET /api/workers/:id/schedule-runs` (Zod, envelope lỗi, `AuditEvent` không chứa chỉ dẫn, sửa giờ / kiểu lặp / chỉ dẫn / nơi nhận → người sửa thành người đặt lịch, bật / tắt giữ người đặt lịch, bật lại tính lần tới từ `now`). Kiểm: test tích hợp — Nhân viên là người quản lý → 403 + `AuditEvent`; Trưởng phòng phòng khác → 403; worker công ty khác → 404; nhóm công ty khác / chưa đăng ký → 400; worker Thử việc chọn nhóm → 400; lịch thứ 11 → 409; worker Nghỉ việc → 409; giờ lẻ → 400; Admin bật lại lịch của Trưởng phòng → người đặt lịch và nơi nhận không đổi; bật lại khi người đặt lịch đã bị khoá → 409 `SCHEDULE_OWNER_INVALID`.
- [x] 3.2 `destinations` trong `GET` (web; Telegram khi người xem đã ghép và bot hoạt động; nhóm đã đăng ký) chỉ cho worker Chính thức / Tạm nghỉ. Kiểm: test tích hợp theo trạng thái worker.

## 4. Runner: tick, chạy, báo lỗi

- [x] 4.1 Job `schedule.tick` mỗi phút với đồng hồ truyền vào: bỏ qua theo design D3 (Nháp, trễ > 60 phút, Tạm nghỉ, lần trước còn chạy, hết credit / ngân sách — kiểm trước hai lỗi), lỗi `owner_no_access` / `destination_unavailable` (cập nhật `failure_streak` / tắt lịch trong cùng giao dịch ghi lần chạy), tạo `Task` và gửi `task.run`. Kiểm: test tích hợp với đồng hồ giả — **lịch tạo Task đúng giờ**; **worker Tạm nghỉ → không có Task, không có CostEntry, lần chạy Bỏ qua**; đi làm lại không chạy bù; runner dừng 07:30–09:15 → lần 08:00 Bỏ qua `late`; lần trước Đang chạy → Bỏ qua; lần trước Chờ duyệt → có Task mới; hai tick song song → một Task; Nháp → không ghi lần chạy; hết credit + nhóm bị gỡ → Bỏ qua, không tính lỗi.
- [x] 4.2 Việc theo lịch qua đường chạy có sẵn: mô hình giả trả lời → câu trả lời trong đúng cuộc trò chuyện (web của người đặt lịch / Telegram riêng / nhóm); Telegram mở đầu bằng dòng "Việc theo lịch (08:00, Thứ 2 – Thứ 6)", chỉ dẫn không lên app chat; hành động cần duyệt → `Approval` của người đặt lịch. Kiểm: test tích hợp với kênh giả và `demo_send`.
- [x] 4.3 `failure_streak` + `schedule.notify` (design D6, D7): Lỗi / Đã dừng / nơi nhận hỏng → báo người quản lý (Telegram nếu được, không thì email; không có chỉ dẫn), một lần mỗi lần chạy; 3 lần liền → tắt lịch, `AuditEvent`, báo "đã tắt lịch"; người đặt lịch mất quyền → tắt ngay lần đầu, một tin "đã tắt lịch — hãy đặt lại" (#204); Xong → về 0; Bỏ qua / bị từ chối duyệt không tính. Kiểm: test tích hợp với mailer trong bộ nhớ và Telegram giả — nhóm bị gỡ ba ngày liền → lịch tắt sau lần thứ ba; người đặt lịch bị khoá → lịch tắt ngay lần đầu, đúng một tin, lần đến hạn sau không có lần chạy.
- [x] 4.4 `packages/mail`: `scheduleFailedTemplate`, `scheduleDisabledTemplate`, `probationEndedTemplate` (tiếng Việt, link web, không nội dung). Kiểm: unit test template — không chứa chỉ dẫn, có link đúng.

## 5. Việc nền

- [x] 5.1 Job `maintenance {kind:'retention'}` 03:30 giờ Việt Nam gọi lặp `app.retention_cleanup(5000)` — mỗi lần một giao dịch — tới khi trả 0 (task_messages > 90 ngày, audit_events > 1 năm, schedule_runs > 1 năm); kiểm khoá ngoại trỏ vào `task_messages` trước khi xoá. Kiểm: test tích hợp — tin 91 ngày xoá / tin hôm qua còn, `Task` còn; `AuditEvent` 366 ngày xoá / 300 ngày còn; hai công ty; chạy hai lần không xoá thêm; nhiều hơn một lô (`batch_limit` nhỏ trong test) → job gọi nhiều lần, xoá hết.
- [x] 5.2 Job `maintenance {kind:'probation'}` 08:00 giờ Việt Nam (design D12). Kiểm: test tích hợp — chạy hai lần → một email; gia hạn rồi hết hạn lại → email thứ hai; công ty B không nhận; không có người quản lý → không gửi.

## 6. Giao diện: tab Lịch

- [x] 6.1 `apps/web/src/lib/schedules.ts` (query / mutation, câu lịch dùng chung core), `i18n/schedules.vi.ts`; tab `schedules` trên `worker-profile` (`?tab=schedules`) thay "Lịch (8)". Kiểm: unit test helper; typecheck.
- [x] 6.2 Tab Lịch theo `worker-profile.html?tab=sched`: danh sách (giờ, kiểu lặp, chỉ dẫn, nơi nhận, lần tới, người đặt, lần trước, công tắc, Sửa), banner Nháp / Thử việc / Tạm nghỉ / Nghỉ việc, trạng thái trống, "Lần chạy gần đây", "Lịch chạy thế nào"; Nhân viên chỉ xem. Kiểm: Playwright theo vai trò và trạng thái worker.
- [x] 6.3 Hộp thoại Thêm / Sửa lịch: Hằng ngày / Theo thứ (T2…CN) / Hằng tháng, giờ bước 15 phút, chỉ dẫn, nơi nhận (Thử việc chỉ web chat), câu xem trước + lần đầu, Xoá lịch khi sửa; người sửa khác người đặt lịch → báo "Từ nay việc chạy dưới tên bạn, kết quả gửi cho bạn". Kiểm: Playwright — thêm lịch Theo thứ 2–6 08:00 → câu và lần tới đúng; lịch thứ 11 hiện lỗi.
- [x] 6.4 Web chat: tin "Việc theo lịch · 08:00, Thứ 2 – Thứ 6" cho tin `user` có `schedule_label` (canh như tin hệ thống). Kiểm: Playwright — lịch chạy (tick gọi trong e2e server với đồng hồ giả) → tin nhãn lịch + câu trả lời của worker.

## 7. E2E

- [x] 7.1 E2E server: tick lịch chạy trong tiến trình với đồng hồ điều khiển được (như job duyệt ở change 7). Kiểm: spec Playwright của nhóm 6 chạy được không chờ giờ thật.

## 8. Kiểm tra

- [x] 8.1 `pnpm lint && pnpm typecheck && pnpm test && pnpm test:int && pnpm e2e` xanh; `openspec validate add-schedules --strict` hợp lệ.
- [x] 8.2 Ảnh chụp 320 / 768 / 1024 / 1440 cho tab Lịch và hộp thoại; axe không có lỗi nghiêm trọng; không tràn ngang. Kiểm: Playwright snapshot + `@axe-core/playwright`.

## Workflow follow-up

- Review proposal (Claude chat) → "Duyệt" → merge PR propose.
- `/opsx:apply add-schedules` trên nhánh `add-schedules-apply` (hai nửa, hai PR như change 7).
- Kiểm tra tay trên bản demo: lịch tạo việc đúng giờ; worker Tạm nghỉ → lịch không chạy.
- `/opsx:archive add-schedules`, đánh dấu ROADMAP, đóng issue #9.
