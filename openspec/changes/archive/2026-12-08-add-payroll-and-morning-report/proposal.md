# Proposal: add-payroll-and-morning-report (change 13)

## Why

Chủ DN "tuyển" worker như nhân sự nhưng hiện chưa thấy được **mỗi worker tốn bao nhiêu, làm được bao nhiêu và tiết kiệm bao nhiêu giờ công** (FR-10-02, FR-10-04), chỉ biết khi worker đã hết ngân sách (#129). Họ cũng chưa có cách nắm tình hình mỗi sáng mà không mở web (FR-11). Chi phí (`CostEntry`), việc (`Task`), duyệt (`Approval`), kênh Telegram có nút (change 6, 7) đã có đủ — change này gom chúng thành bảng lương, cảnh báo 80% và báo cáo sáng.

## What Changes

- **API bảng lương theo tháng (giờ Việt Nam)**: mỗi worker — chi phí / ngân sách tháng, số việc Xong, số việc Lỗi / Đã dừng, tỉ lệ phải duyệt, giờ công tiết kiệm (ước tính); dòng tổng; gom theo phòng ban (Owner / Admin). Owner / Admin xem cả công ty, Trưởng phòng **chỉ phòng mình**, Nhân viên 403 (ma trận quyền mục 1). Số liệu **truy vấn trực tiếp** từ `cost_entries`, `tasks`, `approvals` — không có bảng tổng hợp; tổng chi phí khớp tuyệt đối `CostEntry`. Chi phí không gắn worker hiện thành một dòng "Chi phí chung" chỉ cho Owner / Admin.
- **Định mức giờ công** (FR-10-04): người quản lý nhập **số phút / việc theo từng kỹ năng của worker** cộng **một mức mặc định "việc khác"** của worker. "Loại việc" của một `Task` = **kỹ năng đầu tiên worker nạp bằng `load_skill`** trong `Task` đó (ghi vào `tasks.skill_id`). Owner / Admin sửa mọi worker, Trưởng phòng sửa worker phòng mình; có `AuditEvent`. Giờ tiết kiệm luôn gắn nhãn **ước tính**.
- **Cảnh báo 80% ngân sách** (FR-10-03): khi chi phí tháng của worker chạm 80% ngân sách, email người quản lý worker **một lần mỗi worker mỗi tháng**; mức dùng ≥ 80% / hết ngân sách hiện trong bảng lương và báo cáo sáng. Hết ngân sách vẫn theo #018 / #129.
- **Báo cáo sáng** (FR-11): Owner bật sẵn; Admin và Trưởng phòng tự bật cho mình. Mỗi người chọn giờ (06:00 – 10:00, bước 30 phút, mặc định 08:00 giờ VN) và ngày gửi (T2–T6 mặc định / T2–T7 / hằng ngày). Nội dung: việc đã làm và chi phí kỳ trước theo worker, giờ tiết kiệm ước tính, cảnh báo (ngân sách, cảnh báo theo dõi chưa xử lý, credit sắp hết — chỉ Owner / Admin), **tối đa 5 việc chờ người nhận duyệt kèm nút Đồng ý / Từ chối**, link web. Trưởng phòng chỉ nhận dữ liệu phòng mình. Không có gì để báo → không gửi. Không gọi mô hình, không tốn credit.
- **Kênh báo cáo sáng**: Telegram qua bot (của một worker Chính thức trong phạm vi) do người nhận chọn; chưa chọn hoặc gửi lỗi → **email** (chỉ số liệu và mã việc, không nội dung hành động). Zalo chưa dùng cho báo cáo sáng.
- **Nút duyệt trong báo cáo sáng**: bot gửi báo cáo nhận được lần bấm cho `Approval` của worker khác **chỉ khi** lần bấm nằm trên tin báo cáo sáng chính bot đó đã gửi vào đúng chat (đối chiếu bản ghi gửi). Quyền vẫn kiểm trong code, Đồng ý vẫn có bước xác nhận (#192).
- **Chia change**: change 13 **chỉ có API + job** (như change 6, 11); màn Bảng lương / Báo cáo sáng / Định mức theo `docs/design/screens/payroll.html` là change **13b `add-payroll-ui`** (thêm vào ROADMAP).

## Capabilities

### New Capabilities
- `payroll`: bảng lương tháng — số liệu theo worker và phòng ban, phạm vi theo vai trò, khớp `CostEntry`.
- `work-time-estimates`: định mức phút / việc theo kỹ năng và mức mặc định của worker; cách tính giờ công tiết kiệm (ước tính).
- `morning-report`: cài đặt người nhận, lịch gửi, nội dung, phạm vi dữ liệu, kênh gửi và nút duyệt của báo cáo sáng.

### Modified Capabilities
- `worker-budget`: thêm requirement "Cảnh báo 80% ngân sách" (chỉ ADDED).
- `worker-tasks`: thêm requirement "Kỹ năng của Task" (chỉ ADDED).
- `channel-telegram`: sửa requirement "Nút duyệt trên Telegram" để nhận lần bấm trên tin báo cáo sáng (MODIFIED, chép đủ kịch bản cũ).

## Impact

- **DB** (một migration chỉ thêm): `tasks.skill_id` (nullable); bảng `work_time_estimates`, `worker_budget_warnings`, `morning_report_settings`, `morning_report_sends` — đều có `company_id NOT NULL` + RLS; chỉ mục `tasks (company_id, finished_at)` nếu chưa có.
- **`packages/db`**: `payroll.ts` (truy vấn bảng lương), `time-estimates.ts`, `morning-report.ts`.
- **`apps/runner`**: ghi `skill_id` khi `load_skill` thành công lần đầu; kiểm 80% sau mỗi `Task` kết thúc; job báo cáo sáng mỗi 30 phút.
- **`apps/api`**: `routes/payroll.ts`, `routes/time-estimates.ts`, `routes/morning-report.ts`; `channels/approval-callback.ts` nhận nút của tin báo cáo sáng.
- **`packages/core`**: ma trận quyền thêm "Sửa định mức giờ công", "Nhận báo cáo sáng".
- **Thư viện**: không thêm.
- **Tài liệu**: 0.2 #261 – #272; ma trận quyền mục 1; ROADMAP thêm hàng 13b; `docs/architecture.md` (job báo cáo sáng).
