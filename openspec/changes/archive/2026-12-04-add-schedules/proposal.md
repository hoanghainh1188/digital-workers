# Proposal: add-schedules (change 8)

## Why

FR-06 đòi worker **tự làm việc lặp lại đúng giờ** ("8h sáng: đọc bảng đơn hàng, nhắc đại lý chưa đặt"): hiện `Task` chỉ sinh ra khi có người nhắn (FR-04-01 mới làm một nửa). Runner cũng chưa có việc nền theo giờ cho ba việc đã hẹn với change này: xoá `AuditEvent` quá 1 năm (#046), xoá nội dung hội thoại quá 90 ngày (#019), nhắc người quản lý khi hết hạn thử việc (#114).

## What Changes

- **Lịch chạy của worker** (FR-06-01, #195): form ba kiểu lặp — Hằng ngày / Theo thứ (chọn các thứ) / Hằng tháng (ngày 1–28 hoặc ngày cuối tháng) — cộng giờ theo bước 15 phút, luôn **giờ Việt Nam** (UTC+7, không đổi giờ). Không có cron, không có "mỗi N giờ". Tối đa 10 lịch mỗi worker; chỉ dẫn tối đa 2.000 ký tự.
- **Mỗi lịch có một chỉ dẫn và một nơi nhận kết quả** (FR-06-02, #198): web chat của người đặt lịch, nhắn riêng người đó trên Telegram, hoặc một nhóm đã đăng ký mà worker đang ở. Worker Nháp / Thử việc chỉ được chọn web chat (FR-02-03, #146).
- **Tới giờ tạo `Task`** (FR-04-01, #197, #201): việc từ lịch là của **người đặt lịch** (người sửa nội dung lịch gần nhất; bật / tắt không đổi người đặt lịch) — như người đó nhắn đúng câu chỉ dẫn vào nơi nhận kết quả: cùng đường chạy, kiểm quyền dữ liệu, duyệt (change 7), tính credit và ngân sách. Chạy đúng một lần dù có hai runner (bản ghi lần chạy duy nhất theo lịch + giờ đến hạn).
- **Không chạy bù** (#199): worker Tạm nghỉ, hết ngân sách / hết credit, runner dừng quá 60 phút, hoặc lần trước của cùng lịch chưa xong → ghi lần chạy "Bỏ qua" kèm lý do, không tạo `Task`. Nháp: lịch chưa chạy. Nghỉ việc: lịch dừng hẳn (FR-02-05, FR-02-06).
- **Lỗi → báo người quản lý** (FR-06-03, #200): mỗi lần chạy lỗi (Task Lỗi / Đã dừng, hoặc không tạo được Task vì nhóm bị gỡ, bot hỏng) báo người quản lý worker — Telegram riêng khi được, không thì email; không kèm nội dung. **3 lần lỗi liền → tự tắt lịch** và báo (lỗi không có `Task` cũng tính). Người đặt lịch bị khoá / mất quyền → **tắt lịch ngay lần đầu** và báo một lần "hãy đặt lại" (#204).
- **Ai đặt lịch** (#196): như quy tắc duyệt (#185) — Owner / Admin cả công ty, Trưởng phòng phòng mình; Nhân viên (kể cả người quản lý worker) chỉ xem. Ma trận quyền thêm hàng "Đặt lịch chạy của worker". Mỗi lần thêm / sửa / xoá / bật / tắt có `AuditEvent` không chứa chỉ dẫn.
- **Nhắc hết hạn thử việc** (#114, #202): 08:00 giờ Việt Nam ngày sau ngày hết hạn, email người quản lý **một lần** cho mỗi ngày hết hạn; gia hạn thì nhắc lại khi hết hạn mới.
- **Hạn lưu dữ liệu** (#046, #019, #203): việc dọn hằng đêm xoá `AuditEvent` quá 1 năm, nội dung tin nhắn quá 90 ngày, lần chạy lịch quá 1 năm. Xoá qua hàm riêng của cơ sở dữ liệu; ứng dụng vẫn không sửa / xoá được nhật ký.
- **Giao diện**: tab **Lịch** trên hồ sơ worker (`worker-profile.html?tab=sched`, vẽ ở PR #68) — danh sách lịch, bật / tắt, lần chạy gần đây, hộp thoại thêm / sửa lịch; trong web chat, chỉ dẫn của việc theo lịch hiện là tin "Việc theo lịch" chứ không như người dùng tự gõ.
- **Khác bản vẽ**: bỏ lựa chọn "Nhắn riêng người quản lý" — kết quả chỉ đi về người đặt lịch hoặc một nhóm (#198), vì việc thuộc về người đặt lịch (quyền dữ liệu, duyệt, gửi riêng #017 đều theo người đó).

## Capabilities

### New Capabilities
- `worker-schedules`: lịch chạy của worker — cách đặt (kiểu lặp, giờ Việt Nam, chỉ dẫn, nơi nhận kết quả), ai đặt, tạo `Task` đúng giờ đúng một lần, bỏ qua không chạy bù, báo lỗi và tự tắt, lần chạy gần đây.
- `data-retention`: hạn lưu dữ liệu và việc dọn hằng đêm — nhật ký 1 năm, nội dung hội thoại 90 ngày, lần chạy lịch 1 năm.

### Modified Capabilities
- `worker-tasks`: `Task` có thể sinh từ lịch; người giao việc của việc theo lịch là người đặt lịch.
- `audit-log`: nhật ký vẫn chỉ thêm với ứng dụng, nhưng việc dọn theo hạn lưu xoá được sự kiện quá 1 năm.
- `worker-lifecycle`: hết hạn thử việc thì nhắc người quản lý qua email (trước đây chỉ báo trên web).
- `web-chat`: tin chỉ dẫn của việc theo lịch có nhãn "Việc theo lịch".

## Impact

- **DB** (migration chỉ thêm): bảng `worker_schedules`, `schedule_runs`, `worker_probation_reminders`; cột `schedule_id` (nullable) ở `tasks`; hàm `app.retention_cleanup()` (SECURITY DEFINER) và `app.schedules_due(limit)`. Mọi bảng có `company_id`, RLS ENABLE + FORCE.
- **packages/core**: `schedules/` — kiểu lặp, tính lần chạy tới theo giờ Việt Nam (hàm thuần), câu tiếng Việt ("Thứ 2 – Thứ 6 lúc 08:00"), giới hạn; quyền `schedule.manage`.
- **packages/db**: truy vấn lịch / lần chạy qua `withCompany`; tạo `Task` theo lịch vào đúng cuộc trò chuyện.
- **apps/runner**: job `schedule.tick` mỗi phút (đồng hồ truyền vào để test), job `maintenance` hằng đêm (dọn hạn lưu) và 08:00 (nhắc thử việc); báo lỗi lịch cho người quản lý.
- **apps/api**: `GET/POST /api/workers/:id/schedules`, `PATCH/DELETE /api/workers/:id/schedules/:scheduleId`, `GET /api/workers/:id/schedule-runs`.
- **packages/mail**: email "lịch chạy lỗi", "đã tắt lịch", "hết hạn thử việc" (không có nội dung chỉ dẫn).
- **apps/web**: tab Lịch, hộp thoại lịch, nhãn "Việc theo lịch" trong web chat, i18n `schedules.vi.ts`.
- **Thư viện**: không thêm (pg-boss đã có lịch theo cron cho job hệ thống; giờ chạy của lịch worker tính trong code).
- **Tài liệu**: 0.2 #195 – #203 trong `docs/requirements.md`; ma trận quyền mục 1 (hàng "Đặt lịch chạy của worker"); `docs/architecture.md` (tick lịch, việc dọn hằng đêm).
