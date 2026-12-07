# Design: add-payroll-and-morning-report (change 13)

## Context

Lý do: xem `proposal.md`. Hiện trạng liên quan:

- `cost_entries` có `company_id`, `worker_id` (nullable), `task_id`, `charge_microvnd` (bigint, đã nhân hệ số), `multiplier_permille`, `created_at`; chỉ mục `(company_id, created_at)` và `(company_id, worker_id, created_at)`. Chi phí tháng của worker (`worker-budget`) = tổng `charge_microvnd` trong tháng giờ VN, làm tròn xuống tới đồng.
- `tasks` có `status`, `finished_at`, `charge_vnd`, `source`; chỉ mục `(company_id, worker_id, created_at)`; **không ghi kỹ năng đã dùng**. Runtime nạp kỹ năng qua tool `load_skill` (`apps/runner/src/runtime/skill-tools.ts`).
- `approvals` một dòng mỗi `Task` (`approvals_company_task_unique`), người được quyết tính bằng `memberCanDecide`.
- `worker_budget_alerts (company, worker, month)` chỉ cho email hết ngân sách (#129).
- `worker_alerts` (change 11) cho cảnh báo theo dõi; credit sắp hết đã có ngưỡng (`credit-ledger`).
- Nút duyệt Telegram (`apps/api/src/channels/approval-callback.ts`) chỉ chấp nhận `Approval` của **chính worker sở hữu bot** (`found.workerId === botWorkerId`).
- Telegram cần người dùng đã nhắn bot trước thì bot mới nhắn được; ghép Telegram theo công ty (một lần dùng mọi bot).
- Màn thiết kế: `docs/design/screens/payroll.html` (PR #97) — đã có đề xuất cho 3 câu hỏi; design này chốt lại và bổ sung.

## Goals / Non-Goals

**Goals:**
- Bảng lương khớp tuyệt đối `CostEntry`, đúng phạm vi vai trò, không bảng tổng hợp phải đồng bộ.
- Định mức giờ công theo kỹ năng, gắn được với từng `Task` bằng dữ liệu thật (không đoán bằng mô hình).
- Cảnh báo 80% và báo cáo sáng chạy bằng job, chống trùng trong DB, không tốn credit.

**Non-Goals:**
- Màn hình web (change 13b `add-payroll-ui`).
- Báo cáo sáng qua Zalo, vào nhóm chat, hay theo ngôn ngữ khác tiếng Việt.
- Lịch sử phòng ban / ngân sách theo thời gian (bảng lương dùng giá trị hiện tại).
- Xuất file bảng lương (CSV / Excel) — để sau nếu khách cần.
- Bảng giá theo giờ công thật (lương người) để quy ra tiền tiết kiệm.

## Decisions

### D1. Gom số liệu: truy vấn trực tiếp, không bảng tổng hợp (câu hỏi 1)

Ba truy vấn gom theo `worker_id` trong khoảng `[đầu tháng, đầu tháng sau)` tính bằng UTC từ giờ VN, chạy trong ngữ cảnh công ty (RLS):

1. `cost_entries`: `SUM(charge_microvnd)` theo `worker_id` (cả `NULL` → "Chi phí chung"), cộng `array_agg(DISTINCT multiplier_permille)`.
2. `tasks` kết thúc trong tháng: đếm Xong, Lỗi + Đã dừng, Xong có `Approval` (`EXISTS`), và tổng phút ước tính (D3) — một lần quét.
3. `workers` của phạm vi (phòng hiện tại, ngân sách, trạng thái) để thêm worker 0đ.

Làm tròn: mỗi dòng worker = `floor(Σ micro / 1e6)`; tổng phạm vi = `floor(Σ micro của cả phạm vi / 1e6)` — **không** cộng các dòng đã làm tròn. API trả cả `chargeMicroVnd` từng dòng để test kiểm Σ dòng = Σ `CostEntry` tuyệt đối. Tổng có thể lớn hơn tổng các dòng đã làm tròn dưới 1đ / dòng; UI 13b ghi chú.

Thêm chỉ mục `tasks (company_id, finished_at) WHERE finished_at IS NOT NULL`.

- **Phương án khác: bảng tổng hợp theo ngày** (cập nhật khi ghi `CostEntry` / kết thúc `Task`). Nhanh hơn ở quy mô lớn, nhưng phải đồng bộ hai nơi, dễ lệch khi chạy lại / sửa tay, và test "khớp `CostEntry`" phải kiểm cả đường đồng bộ. Ở quy mô SME (≤ 200 người, vài chục worker, vài chục nghìn `CostEntry` / tháng) truy vấn có chỉ mục chạy dưới 100 ms. Chọn trực tiếp; nếu chậm thì thêm bảng tổng hợp sau mà không đổi API.
- **Tháng tối đa 11 tháng trước**: log việc chỉ giữ 1 năm (#019); tháng thứ 12 có thể đã mất một phần `Task` trong khi chi phí còn, làm sai số việc và tỉ lệ duyệt.

### D2. Định nghĩa con số

- **Việc**: theo `tasks.finished_at` (giờ VN). Xong = `succeeded`; lỗi / dừng = `failed` + `stopped`; Đã huỷ không tính.
- **Tỉ lệ phải duyệt** = Xong có `Approval` / Xong. Worker Thử việc (duyệt mọi việc) ra ~100%.
- **Chi phí** theo `cost_entries.created_at` — một `Task` vắt qua nửa đêm cuối tháng có thể có chi phí ở tháng này và "việc" ở tháng sau; chấp nhận, giống `worker-budget`.
- **Phòng ban** = phòng **hiện tại** của worker (không có lịch sử). Trưởng phòng mới thấy cả tháng của worker vừa chuyển về.
- **Ngân sách** = ngân sách hiện tại, cả với tháng đã qua.
- **Ngày công** (UI) = giờ / 8.

### D3. Định mức giờ công và "loại việc" (câu hỏi 2)

**Loại việc = kỹ năng đầu tiên worker nạp bằng `load_skill` trong `Task`.** Runner ghi `tasks.skill_id` một lần (`UPDATE … SET skill_id = $1 WHERE id = $2 AND skill_id IS NULL`) khi `load_skill` trả thành công. Dữ liệu thật, không tốn credit, không cần người gắn nhãn.

- **Phương án khác: một định mức cho mỗi worker.** Đơn giản nhất nhưng worker nhiều kỹ năng (báo giá 15 phút, tra tồn kho 3 phút) ra số rất sai — chính chỗ chủ DN hay hỏi. Vẫn giữ làm **mức mặc định "việc khác"**.
- **Phương án khác: để mô hình phân loại việc.** Tốn credit, không ổn định, khó giải thích. Loại.
- **Phương án khác: theo nguồn việc (chat / lịch).** Không phản ánh công việc. Loại.

Bảng `work_time_estimates (company_id, worker_id, skill_id NULL = mặc định, minutes 1–480)`, khoá duy nhất `(company_id, worker_id, COALESCE(skill_id, '000…'))` (hai chỉ mục duy nhất một phần). Định mức của kỹ năng đã gỡ giữ lại (gắn lại không phải nhập lại), `Task` cũ vẫn tính theo nó.

Tính: `SUM(COALESCE(est_skill.minutes, est_default.minutes, 0))` trên `Task` Xong, `LEFT JOIN` hai lần. Đổi định mức áp dụng lại cho mọi tháng (là ước tính, không phải sổ sách) — UI ghi rõ.

**Nơi nhập**: nút "Định mức giờ công" trên màn Bảng lương (13b) mở hộp thoại theo worker trong phạm vi. API: `GET /api/payroll/time-estimates?month=` (worker trong phạm vi + kỹ năng đang giao + số việc tháng + định mức), `PUT /api/workers/:id/time-estimates` (thay cả bộ của một worker, Zod). Quyền: Owner / Admin mọi worker; Trưởng phòng worker phòng mình (thêm hành động `payroll.estimates.edit` vào ma trận). `AuditEvent` `time_estimate.updated` ghi giá trị cũ / mới.

### D4. Cảnh báo 80% ngân sách

Runner, sau khi một `Task` sang trạng thái kết thúc **và** có chi phí > 0: tính chi phí tháng của worker (hàm `worker-budget` sẵn có), nếu `≥ 80% × ngân sách` và ngân sách > 0 → `INSERT INTO worker_budget_warnings (company_id, worker_id, month) ON CONFLICT DO NOTHING RETURNING` trong cùng giao dịch; có dòng mới → xếp email cho người quản lý worker **sau commit** (như #129). Bảng mới thay vì thêm cột vào `worker_budget_alerts` vì đổi khoá chính bảng cũ không phải migration chỉ thêm.

- Vượt thẳng từ < 80% lên ≥ 100% trong một `Task`: vẫn gửi email 80% (nói rõ % thật); email hết ngân sách đi theo #129 khi có tin tiếp theo. Hai email khác nhau, chấp nhận.
- Người nhận: chỉ người quản lý worker (#018 "báo người quản lý"); Owner thấy qua bảng lương và báo cáo sáng.
- `Task` dừng chờ `Approval`: kiểm tra 80% ngay lúc dừng, vì thực hiện hành động đã duyệt không gọi mô hình nên chi phí của `Task` đã chốt; từ chối / hết hạn / thực hiện sau đó kết thúc `Task` ngoài runner (review PR #99).

### D5. Báo cáo sáng — người nhận, giờ, kỳ (câu hỏi 3, phần giờ)

`morning_report_settings (company_id, member_id PK, enabled, send_minute 360–600 bước 30, days 'weekdays' | 'mon_sat' | 'daily', telegram_worker_channel_id NULL, updated_at)`. **Không có dòng**: Owner = bật, 08:00, T2–T6, email; người khác = tắt. Không phải tạo dòng khi đăng ký công ty.

API: `GET/PUT /api/me/morning-report`, `POST /api/me/morning-report/test`, `GET /api/morning-report/recipients` (Owner / Admin). Hành động mới `morning_report.receive` (Owner, Admin, Manager).

**Kỳ báo cáo** tính từ lịch (không từ lần gửi thật): ngày D gồm các ngày từ ngày gửi theo lịch liền trước P tới D − 1 (báo cáo của P chỉ tới P − 1), tức `[P, D − 1]`. T2–T6 → Thứ 2 gồm T6, T7, CN; T2–T7 → Thứ 2 gồm T7, CN; hằng ngày → hôm qua. (Bản propose ghi "T2–T7 → Thứ 2 gồm CN" làm Thứ 7 không thuộc báo cáo nào — sửa theo ví dụ của 0.2 #269 lúc apply.) Không cần lưu "lần gửi trước", và runner chết một ngày thì ngày đó mất (như #199) chứ không dồn. Hệ quả: đổi lịch giữa tuần có thể làm mất hoặc lặp một ngày ở lần gửi kế tiếp (vd. Chủ nhật đổi T2–T6 → hằng ngày: báo cáo T2 chỉ gồm Chủ nhật, thiếu Thứ 7) — chấp nhận, hiếm và chỉ một lần.

**Job** pg-boss `morning-report.tick` cron `0,30 * * * *` (giờ UTC, tính giờ VN trong code). Mỗi lần: với mỗi công ty, chọn người nhận có `send_minute ∈ (now − 60 phút, now]` theo giờ VN, đúng thứ, đang hợp lệ (còn hoạt động, đúng vai trò; Trưởng phòng còn là trưởng phòng) → `INSERT INTO morning_report_sends (company_id, member_id, report_date, kind='daily', status='claimed') ON CONFLICT DO NOTHING RETURNING` (chỉ mục duy nhất một phần `kind='daily'`). Chỉ tiến trình chèn được mới dựng và gửi → đúng một lần. Lần tick trễ hơn 60 phút không còn chọn được người đó → bỏ, không gửi bù.

### D6. Nội dung báo cáo sáng (câu hỏi 3, phần nội dung)

Tin Telegram (văn bản thường, không `parse_mode`, ≤ 4.096 ký tự; tóm tắt việc chờ duyệt cắt 200 ký tự):

```
☀️ Báo cáo sáng · 07/12/2026 — Gốm An Phú            (Trưởng phòng: — Phòng Kinh doanh)
Hôm qua (06/12)                                         (T2: Từ 04/12 đến 06/12)
Tổng: 38 việc · Chi phí 141.200đ · Tiết kiệm ~7,6 giờ (ước tính)
• Huy · Hỗ trợ đơn hàng: 15 việc · 62.000đ
• …(tối đa 10, xếp theo chi phí)… và 4 nhân viên số khác

Cảnh báo
🔴 Huy đã dùng 100% ngân sách T12 (800.000đ) — đã ngừng nhận việc mới.
⚠️ An đã dùng 90% ngân sách T12 (268.900 / 300.000đ).
⚠️ Thu: 1 cảnh báo lỗi lặp lại chưa xử lý.
⚠️ Credit công ty sắp hết (còn 95.000đ).               (chỉ Owner / Admin)

Việc chờ bạn duyệt (1)
#A412 · Minh muốn Gửi email báo giá: <tóm tắt ≤ 200 ký tự> · hạn 14:30 hôm nay
[✅ Đồng ý A412] [❌ Từ chối A412]
Mở hộp duyệt & bảng lương: <link>
```

Email: cùng các mục, mục việc chờ duyệt chỉ "worker · loại hành động · mã" (chính sách email của `approval-inbox`). Chuỗi hiển thị ở một file text (`MORNING_REPORT_TEXTS`), không viết cứng rải rác. Tên worker / tóm tắt việc là dữ liệu đã có trong thẻ duyệt — không qua mô hình nên không cần bọc `<data>`.

Rỗng (không việc Xong, không chi phí, không cảnh báo, không việc chờ người nhận duyệt) → `status='empty'`, không gửi.

### D7. Kênh gửi: bot Telegram người nhận chọn, dự phòng email

Báo cáo không thuộc một worker nào, mà platform không có bot riêng (mỗi bot là của một worker). Người nhận **chọn một bot** trong danh sách bot Telegram đang hoạt động của worker Chính thức trong phạm vi của mình (kiểm lúc lưu và lúc gửi). "Gửi thử" giúp phát hiện sớm việc chưa nhắn bot đó (Telegram 403).

- **Phương án khác: bot của platform.** Một bot chung cần token riêng, webhook riêng, ghép tài khoản riêng và người dùng phải nhắn thêm một bot — việc lớn, để sau nếu khách thấy lẫn.
- **Phương án khác: tự chọn bot "có nhiều việc nhất hôm qua".** Bot đổi theo ngày, người nhận khó tìm tin, và dễ trúng bot họ chưa từng nhắn. Loại.
- **Zalo**: không có nút, hạn mức tin / tháng chưa rõ (#260), ghép theo từng bot → email thay (giống #254).

Gửi lỗi (403, bot gỡ, worker không còn Chính thức, kênh lỗi) → email ngay lần đó, `status='sent_email'`. Mạng lỗi → thử lại như đường gửi tin hiện có (≤ 3 lần) rồi email.

### D8. Nút duyệt trên báo cáo sáng

Dữ liệu nút giữ nguyên định dạng (id `Approval` + lựa chọn, spec `channel-telegram`). `morning_report_sends` lưu `worker_channel_id`, `chat_id`, `message_id`, `approval_ids uuid[]` (chỉ id, không nội dung). `approvalCallback` đổi điều kiện:

```
approval.workerId === botWorkerId
  || reportHas(tx, { workerChannelId, chatId, messageId, approvalId })
```

`reportHas` tìm dòng `morning_report_sends` khớp cả bốn (trong ngữ cảnh công ty). Phần còn lại không đổi: `memberByTelegramUser`, `memberCanDecide`, bước xác nhận Đồng ý, lần bấm đầu thắng, `AuditEvent` khi bị từ chối.

Sửa tin: báo cáo có nhiều việc nên **chỉ sửa bàn phím**, giữ nguyên chữ. Hàng nút của việc vừa bấm Đồng ý → `[Gửi A412] [Thôi]`; đã quyết → một nút không tác dụng `Đã đồng ý · A412` / `Đã từ chối · A412` (callback `noop`). Bàn phím dựng lại từ `approval_ids` + trạng thái hiện tại, nên không lưu trạng thái xác nhận (#192 "không lưu gì").

- **Phương án khác: gửi lại từng thẻ duyệt từ bot của từng worker** sau tin tóm tắt. Không đổi luật bot, nhưng một buổi sáng có thể ra 6 tin từ 4 bot — trái ý "một tin duy nhất" trong thiết kế. Loại.

### D9. Gửi thử

`POST /api/me/morning-report/test`: dựng báo cáo kỳ hiện tại (theo lịch đang lưu, dù đang tắt), ghi "(gửi thử)", **không nút**, gửi qua kênh đã chọn (dự phòng email như thật). Đếm bằng `morning_report_sends` `kind='test'` trong 60 phút gần nhất — 3 lần / giờ / người, quá thì 429. Không tính là lần gửi ngày.

### D10. Phạm vi và tách công ty

Mọi truy vấn chạy qua helper đặt `app.company_id`; phạm vi Trưởng phòng là **điều kiện SQL** `workers.department_id = $dept` ở cả ba truy vấn D1, mục cảnh báo và mục việc chờ duyệt (lọc thêm sau `memberCanDecide`), không lọc ở tầng hiển thị. Dòng "Chi phí chung" chỉ dựng khi phạm vi là cả công ty. Mọi bảng mới có `company_id NOT NULL`, FK hai cột về bảng cha, RLS theo `app.company_id`, `dw_app` chỉ quyền cần thiết (`worker_budget_warnings`: SELECT / INSERT; `morning_report_sends`: SELECT / INSERT / UPDATE).

### D11. Dữ liệu và lưu trữ

`morning_report_sends` chỉ có id và trạng thái, không nội dung → giữ theo log việc (1 năm, #019), job dọn hằng ngày xoá dòng quá 400 ngày. `work_time_estimates`, `morning_report_settings` xoá theo thành viên / worker như dữ liệu công ty khác.

## Risks / Trade-offs

- [Truy vấn trực tiếp chậm khi công ty lớn] → chỉ mục `(company_id, created_at)` / `(company_id, finished_at)`; test tích hợp có kiểm `EXPLAIN` dùng chỉ mục; bảng tổng hợp là bước sau không đổi API.
- [Tổng ≠ cộng các dòng đã làm tròn (lệch < 1đ / dòng)] → API trả micro từng dòng; UI 13b ghi chú; test kiểm Σ micro.
- [`Task` cũ không có `skill_id` → tính theo mặc định] → chấp nhận, nói trong ghi chú bảng lương; chỉ ảnh hưởng tháng 12/2026.
- [Kỹ năng đầu tiên chưa chắc là việc chính] → hiếm với worker một-việc-một-kỹ-năng; định mức là ước tính; xem lại nếu khách phản ánh.
- [Người nhận chưa từng nhắn bot đã chọn] → Telegram 403 → email; nút "Gửi thử" phát hiện sớm; UI 13b nhắc "nhắn /start cho bot trước".
- [Bot nhận nút cho worker khác mở rộng bề mặt tấn công] → chỉ khi khớp cả bot, chat, tin và id việc đã ghi lúc gửi; quyền kiểm bằng `memberCanDecide` như cũ; test lần bấm giả mạo trên tin khác.
- [Phòng hiện tại thay cho lịch sử] → Trưởng phòng mới thấy chi phí trước khi worker về phòng mình; chấp nhận ở MVP, ghi trong 0.2.
- [Nút trên báo cáo cũ không tự cập nhật khi việc được quyết ở nơi khác (web, thẻ duyệt riêng)] → bấm vào thì nhận "Việc này đã được xử lý" và hàng nút được sửa thành trạng thái thật; không sửa tin chủ động để tránh lần gọi Telegram cho mỗi quyết định.
- [Báo cáo dài vượt 4.096 ký tự] → giới hạn 10 worker, 5 việc, tóm tắt 200 ký tự; test với độ dài tối đa.

## Migration Plan

Một migration chỉ thêm: `tasks.skill_id uuid NULL` + FK `(company_id, skill_id)` → `skills`; chỉ mục `tasks_company_finished_idx`; bốn bảng mới với RLS và quyền. Không đổi / xoá cột cũ → `scripts/deploy.sh --rollback` chạy được bản trước. Job `morning-report.tick` đăng ký khi runner khởi động; rollback chỉ cần bản cũ (không biết job này) — lịch pg-boss bị bỏ qua.

