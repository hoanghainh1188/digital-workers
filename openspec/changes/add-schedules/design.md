# Design: add-schedules (change 8)

## Context

Lý do và phạm vi: xem proposal.md. Hiện trạng liên quan:

- `tasks.source` đã có giá trị `schedule` và `tasks.conversation_id` cho phép NULL (ghi chú "change 8") từ migration 0007; chưa có gì dùng tới.
- `Task` chạy qua `task.start` → `closeWindowIfDue` → `task.run`; `run` gọi `readIntake(worker, requestedBy)` để kiểm trạng thái worker, quyền trò chuyện, credit, ngân sách lúc bắt đầu (worker-runtime). Cuộc trò chuyện xếp việc lần lượt (`nextRunnable`, khoá tư vấn theo cuộc trò chuyện).
- Runner đã dùng `boss.schedule()` của pg-boss cho job hệ thống: `task.reap` mỗi phút, `channel.work {kind:'cleanup'}` 03:17 (dọn `channel_updates`, mã ghép, nội dung `Approval` quá 90 ngày qua hàm `SECURITY DEFINER`).
- `audit_events` bị `REVOKE UPDATE, DELETE` với `dw_app` (append-only). Nội dung tin (`task_messages.content`) chưa có việc dọn 90 ngày.
- Báo người quản lý / người duyệt đã có mẫu: Telegram riêng nếu được, không thì email (`@dw/mail`, change 7 D8); email hết ngân sách một lần mỗi tháng (`workerBudgetAlerts`).
- Liên kết Telegram là theo người trong công ty (`channel_identities` duy nhất theo `(company, kind, member)`), không theo bot.

## Goals / Non-Goals

**Goals:**
- Lịch đơn giản đọc được, giờ Việt Nam chắc chắn, chạy đúng một lần, không chạy bù.
- Việc theo lịch đi **đúng đường** việc từ chat: không có nhánh quyền / duyệt / tiền riêng.
- Test được bằng đồng hồ giả, không chờ giờ thật.
- Ba việc nền hẹn trước (#046, #019, #114) chạy cùng cơ chế job hằng ngày.

**Non-Goals:**
- Cron tự do, "mỗi N giờ", lịch một lần (một ngày cụ thể), ngày nghỉ lễ.
- Nút "Chạy thử ngay" (#201) và lịch sử đầy đủ (dùng "Việc đã làm", change sau).
- Gửi kết quả cho người khác người đặt lịch (trừ nhóm) — xem D4.
- Dọn `Task` / `CostEntry` quá 1 năm: sổ cái credit cần giữ cho đối soát; quyết định ở change 13 / 16.
- Zalo (change 12) — kiểu nơi nhận thêm sau, cùng cơ chế.

## Decisions

### D1. Biểu diễn lịch: cột có kiểu, không cron (#195)

`worker_schedules`:

| Cột | Kiểu | Ghi chú |
|---|---|---|
| `repeat` | enum `daily` / `weekly` / `monthly` | |
| `weekdays` | smallint (bitmask, bit 0 = thứ 2 … bit 6 = CN) | `weekly`: ≠ 0; khác: NULL |
| `month_day` | smallint 1–28, hoặc 0 = ngày cuối tháng | chỉ `monthly` |
| `minute_of_day` | smallint, 0–1425, chia hết cho 15 | giờ Việt Nam |
| `instruction` | text 1–2.000 ký tự | NULL sau khi xoá lịch (D9) |
| `destination` | enum `web` / `telegram_dm` / `group` | D4 |
| `chat_group_id` | uuid NULL | chỉ `group` |
| `owner_member_id` | uuid | người đặt lịch = người sửa giờ / kiểu lặp / chỉ dẫn / nơi nhận gần nhất (bật / tắt không đổi — D4) |
| `enabled`, `failure_streak`, `disabled_reason` (vd. `failures`, `owner_no_access`) | | D7 |
| `next_run_at` | timestamptz | luôn là giờ đến hạn kế tiếp |
| `deleted_at` | timestamptz NULL | xoá mềm (D9) |

CHECK trong DB khớp bảng trên. **Giờ Việt Nam cố định UTC+7** (Việt Nam không đổi giờ): `nextRunAt(schedule, after)` là hàm thuần trong `packages/core/src/schedules/`, cộng / trừ 7 giờ, không phụ thuộc `TZ` của tiến trình. Câu hiển thị ("Thứ 2 – Thứ 6 lúc 08:00", "Ngày cuối tháng lúc 17:00") cũng trong core để web, email, Telegram nói giống nhau.

*Cân nhắc:* lưu chuỗi cron + `tz` (linh hoạt, nhưng phải kiểm tra cron "đơn giản", UI phải dịch ngược, dễ lọt "mỗi phút"); dùng `boss.schedule()` cho từng lịch (mỗi lịch một cron trong pg-boss: sửa / xoá / RLS / tách công ty phức tạp, không tính được "lần tới" để hiện). Chọn cột có kiểu + hàm thuần.

### D2. Tick mỗi phút, chạy đúng một lần

Job `schedule.tick` qua `boss.schedule(..., '* * * * *')` (như `task.reap`). Handler nhận `now` (đồng hồ truyền vào → test đặt giờ giả):

1. `app.schedules_due(now, limit)` (`SECURITY DEFINER`, như `approvals_due`) trả `(company_id, schedule_id)` có `enabled AND deleted_at IS NULL AND next_run_at <= now`. Hàm này chỉ đọc; việc chống chạy trùng nằm ở bước 2.
2. Mỗi lịch, trong `withCompany`: khoá dòng lịch (`SELECT … FOR UPDATE`), đọc lại `next_run_at`; nếu đã đổi → bỏ (runner khác làm rồi). Ghi `schedule_runs (schedule_id, due_at = next_run_at)` — **unique `(schedule_id, due_at)`**; đặt `next_run_at = nextRunAt(schedule, due_at)`, nếu vẫn ≤ `now` thì nhảy tới lần sau `now` (không chạy bù nhiều lần).
3. Quyết định (D3) rồi, nếu được, tạo `Task` (D5) **trong cùng giao dịch**; gửi `task.run` sau commit.

Giờ đến hạn là bội 15 phút, tick mỗi phút → trễ ≤ 1 phút. `limit` 200 mỗi tick; còn nữa thì tick sau.

### D3. Bỏ qua / lỗi lúc đến hạn (#199, #200)

Thứ tự kiểm (lần chạy ghi `outcome` + `reason`):

| Điều kiện | outcome | reason | Tính lỗi? |
|---|---|---|---|
| worker Nháp | — (không ghi, chỉ dời `next_run_at`) | | |
| worker Nghỉ việc | — (tick không chọn; lịch bị tắt khi nghỉ việc) | | |
| `now − due_at > 60 phút` | skipped | `late` | không |
| worker Tạm nghỉ | skipped | `worker_paused` | không |
| `Task` trước của lịch còn `collecting/queued/running` | skipped | `previous_running` | không |
| hết credit / hết ngân sách (kiểm theo công ty / worker, **trước** hai dòng lỗi dưới) | skipped | `credit_exhausted` / `budget_exhausted` | không (ngân sách: gọi `onBudgetExhausted` có sẵn — một email/tháng) |
| người đặt lịch bị khoá / không còn `task.assign` hay quyền trò chuyện với worker | failed | `owner_no_access` | **tắt lịch ngay** (D7, #204) |
| nơi nhận hỏng: nhóm không còn đăng ký / bot rời nhóm, bot không hoạt động, người đặt lịch bỏ ghép Telegram | failed | `destination_unavailable` | có (+1 ngay) |
| còn lại | task | — | xét khi `Task` kết thúc |

Hết credit / ngân sách kiểm trước nơi nhận và quyền người đặt lịch: những lần đó lẽ ra là Bỏ qua, không được tính thành lỗi.

Lần chạy `failed` lúc tick cập nhật `failure_streak` (và tắt lịch nếu cần, D7) **trong cùng giao dịch** ghi `schedule_runs` — không chờ `Task` kết thúc vì không có `Task`.

Kiểm tra lặp lại lúc `Task` bắt đầu chạy là việc có sẵn của `run` (worker-runtime): nếu lúc đó bị huỷ (vd. vừa tạm nghỉ) thì `Task` Đã huỷ như việc thường, **không** tính lỗi lịch.

### D4. Nơi nhận kết quả, người giao việc (#197, #198)

`Task.requested_by_member_id = owner_member_id`. Cuộc trò chuyện:

- `web`: cuộc trò chuyện web đang mở của `(worker, owner)`; chưa có thì mở (`openConversation`).
- `telegram_dm`: `directConversationFor(worker, owner, workerChannel)` — cần owner đã ghép và bot của worker đang hoạt động; không thì `destination_unavailable`.
- `group`: cuộc trò chuyện đang mở của `chat_group_id` (nhóm phải `registered`, bot đang ở trong).

Nháp / Thử việc chỉ `web` (API kiểm khi lưu; tick kiểm lại). Vì việc thuộc về người đặt lịch nên quyền dữ liệu, `Approval`, gửi riêng (#017) đều theo người đó — không cần luật mới. "Nhắn riêng người quản lý" trên bản vẽ bị bỏ: kết quả cho người khác người giao việc sẽ lệch quyền (người quản lý có thể không được xem dữ liệu của người đặt lịch). Người quản lý muốn nhận thì tự đặt lịch.

Sửa giờ, kiểu lặp, chỉ dẫn hoặc nơi nhận → `owner_member_id` = người sửa (người đó chịu trách nhiệm việc từ nay; hộp thoại Sửa báo "Từ nay việc chạy dưới tên bạn, kết quả gửi cho bạn" khi người sửa khác người đặt lịch), `next_run_at` tính lại từ `now`. `PATCH {enabled}` (bật / tắt) **không** đổi `owner_member_id` hay nơi nhận: Admin bật lại lịch của Trưởng phòng thì việc vẫn chạy dưới tên và gửi về Trưởng phòng. Bật lại mà người đặt lịch đã mất quyền → API trả 409 `SCHEDULE_OWNER_INVALID`, người bật phải Sửa (thành người đặt lịch) rồi mới bật.

### D5. Tạo Task theo lịch

Hàm `createScheduledTask(tx, …)` trong `packages/db`:
- khoá cuộc trò chuyện (`lockConversation`), chèn `tasks` (`source='schedule'`, `schedule_id`, `status='queued'`, `queued_at=now` — **không gom** như tin nhắn), chèn `task_messages` role `user`, `content = instruction`, `sender_member_id = owner`, `task_id`;
- nếu `nextRunnable` của cuộc trò chuyện là `Task` này → gửi `task.run` sau commit; không thì việc đang chạy trước sẽ gọi tiếp như hiện nay.

Web chat biết tin thuộc lịch qua `tasks.schedule_id` (DTO tin thêm `schedule: {label} | null`, nhãn tính từ lịch lúc tạo và lưu vào cột `task_messages.schedule_label` — còn đọc được sau khi xoá lịch). Telegram / Zalo: tin `user` không bao giờ gửi lên app chat (có sẵn); runtime thêm dòng đầu "Việc theo lịch (08:00, Thứ 2 – Thứ 6)" vào câu trả lời khi `task.source='schedule'` và kênh không phải web.

Mô hình thấy chỉ dẫn là tin của người giao việc (không bọc `<data>`): chỉ dẫn do người trong công ty có quyền viết, như tin nhắn của họ.

### D6. Báo lỗi (#200)

Khi `Task` nguồn lịch kết thúc `failed` hoặc `stopped`, hoặc lần chạy `failed` (D3): job `schedule.notify {companyId, runId}` gửi người quản lý worker — Telegram riêng qua bot của worker nếu người quản lý đã ghép, worker Chính thức, bot hoạt động và gửi được; không thì email (`scheduleFailedTemplate`: worker, câu lịch, lý do, link `/workers/:id?tab=schedules`). Không có chỉ dẫn hay nội dung việc. Ghi `schedule_runs.notified_at` để job chạy lại không báo hai lần. `cancelled` (từ chối / hết hạn duyệt, worker tạm nghỉ giữa chừng) không báo.

Cập nhật `failure_streak` ở hai chỗ:
- lúc tick, lần chạy `failed` (`destination_unavailable`) → +1 trong cùng giao dịch ghi lần chạy (D3); `owner_no_access` → tắt ngay (D7);
- khi `Task` kết thúc (hook trong `finishTask` của runner cho `source='schedule'`): `succeeded` → 0; `failed`/`stopped` → +1; khác → giữ.

`owner_no_access` chỉ gửi **một** tin: tin "đã tắt lịch" của D7 (không gửi thêm tin lỗi).

### D7. Tự tắt sau 3 lần (#200)

`failure_streak` đạt 3 → `enabled=false`, `disabled_reason='failures'`, `AuditEvent` (người thực hiện: hệ thống), báo "đã tắt lịch" (cùng kênh D6).

Người đặt lịch mất quyền (`owner_no_access`) → tắt **ngay lần đầu** (#204): `enabled=false`, `disabled_reason='owner_no_access'`, `AuditEvent`, báo người quản lý một lần "đã tắt lịch — người đặt lịch không còn quyền, hãy đặt lại". Lỗi này không tự hết nên không chờ 3 lần.

Bật lại tay → `failure_streak=0`, `disabled_reason=NULL`, `next_run_at = nextRunAt(schedule, now)`.

### D8. Quyền (#196)

Quyền mới `schedule.manage` = `ownDept` (Owner / Admin cả công ty, Trưởng phòng phòng mình) — giống `approvalRule.manage`. Đọc theo `worker.view`. Ma trận quyền mục 1 thêm hàng "Đặt lịch chạy của worker" (test ma trận đọc bảng). Lúc chạy, quyền giao việc của người đặt lịch kiểm lại (D3) — người đó có thể đã đổi vai trò / bị khoá.

### D9. Xoá lịch, nội dung

Xoá = xoá mềm: `deleted_at = now`, `instruction = NULL`, `enabled=false` — `schedule_runs` vẫn trỏ tới lịch (để hiện "lịch đã xoá" trong lần chạy gần đây) mà không giữ nội dung. Chỉ dẫn đã gửi vào cuộc trò chuyện là tin nhắn, theo hạn 90 ngày (D11).

### D10. API

- `GET /api/workers/:id/schedules` → `{ schedules: ScheduleView[], destinations, canManage, limit: 10 }` (`destinations`: web, Telegram nếu người xem đã ghép và bot hoạt động, các nhóm đã đăng ký của bot — chỉ worker Chính thức / Tạm nghỉ).
- `POST /api/workers/:id/schedules`, `PATCH …/:scheduleId` (gồm `{enabled}`), `DELETE …/:scheduleId`.
- `GET /api/workers/:id/schedule-runs?limit=10` → lần chạy gần nhất kèm câu lịch, outcome, lý do, trạng thái `Task`.
- Zod ở biên; lỗi theo envelope có sẵn: `SCHEDULE_LIMIT` (409), `SCHEDULE_INVALID` (400), `DESTINATION_INVALID` (400), `WORKER_OFFBOARDED` (409), `SCHEDULE_OWNER_INVALID` (409 — bật lại lịch mà người đặt lịch đã mất quyền).

### D11. Hạn lưu (#203): `app.retention_cleanup()`

Hàm `app.retention_cleanup(batch_limit int)` `SECURITY DEFINER` (chủ là role migration, `REVOKE ALL FROM PUBLIC`, `GRANT EXECUTE TO dw_app`) xoá **một lô** tối đa `batch_limit` dòng mỗi loại và trả số dòng đã xoá mỗi loại:
- `task_messages` có `created_at < now() - interval '90 days'`;
- `audit_events` có `created_at < now() - interval '1 year'`;
- `schedule_runs` có `created_at < now() - interval '1 year'`.

Mỗi loại: `DELETE … WHERE id IN (SELECT id … ORDER BY created_at LIMIT batch_limit)`. Hàm không commit giữa chừng, nên **job** gọi lặp `SELECT app.retention_cleanup(5000)` — mỗi lần gọi là một giao dịch riêng — tới khi cả ba số đều 0 (giới hạn số vòng để không chạy mãi). Không khoá bảng lâu, chạy lại không xoá thêm.

Job `maintenance {kind:'retention'}` lúc 03:30 giờ Việt Nam (`boss.schedule(…, '30 3 * * *', …, { tz: 'Asia/Ho_Chi_Minh' })`). `dw_app` vẫn không có `DELETE` trên `audit_events`. Trước khi xoá `task_messages`, kiểm các khoá ngoại trỏ vào bảng này (vd. thẻ duyệt) — nếu có thì `ON DELETE SET NULL` trong migration.

### D12. Nhắc hết hạn thử việc (#114, #202)

Job `maintenance {kind:'probation'}` lúc 08:00 giờ Việt Nam: worker `probation` có `probation_ends_on < hôm nay (giờ VN)`; chèn `worker_probation_reminders (worker_id, ends_on)` **unique** — chèn được mới gửi email người quản lý (`probationEndedTemplate`: worker, ngày hết hạn, link hồ sơ). Gia hạn đổi `ends_on` → dòng mới → nhắc lại khi hết hạn mới. Chỉ email (worker Thử việc không làm việc trên Telegram, #146). Không có người quản lý → không gửi, log cảnh báo.

## Risks / Trade-offs

- [Tick dồn khi runner dừng lâu] → quá 60 phút thì bỏ qua (`late`), mỗi tick xử lý tối đa 200 lịch; `next_run_at` luôn nhảy qua `now`.
- [Người đặt lịch đổi người / rời công ty, việc vẫn chạy với quyền cũ] → quyền kiểm lại mỗi lần chạy (D3) và lúc `Task` bắt đầu (`readIntake`); mất quyền → lỗi và tắt lịch ngay (#204).
- [Lịch tạo nhiều việc tốn credit] → tối đa 10 lịch / worker, bước 15 phút, mỗi việc chịu giới hạn bước / chi phí / thời gian có sẵn và ngân sách tháng.
- [Xoá `task_messages` cũ làm hụt lịch sử 30 tin gửi cho mô hình] → chấp nhận; #019 đặt hạn 90 ngày.
- [Xoá nhiều dòng một lúc khoá bảng] → mỗi lần gọi hàm xoá một lô trong giao dịch riêng, job gọi lặp; chạy lúc 03:30.
- [Chỉ dẫn là câu lệnh của người trong công ty, không phải dữ liệu ngoài] → không bọc `<data>`; quyền vẫn kiểm trong code (hành động cần duyệt, quyền connector), không dựa vào chỉ dẫn.

## Migration Plan

Migration 0013 chỉ thêm: enum `schedule_repeat`, `schedule_destination`, `schedule_run_outcome`; bảng `worker_schedules`, `schedule_runs`, `worker_probation_reminders` (RLS ENABLE + FORCE, policy theo `app.company_id`); cột `tasks.schedule_id`, `task_messages.schedule_label` (NULL); hàm `app.schedules_due`, `app.retention_cleanup`. Bản trước chạy được trên schema mới (cột mới đều NULL, bảng mới không ai đọc). Rollback: `scripts/deploy.sh --rollback` chạy bản trước; job `schedule.tick` / `maintenance` không còn ai xử lý, pg-boss giữ job tới khi hết hạn.
