# Design: add-payroll-ui (change 13b)

## Context

- API bảng lương / định mức / báo cáo sáng đã có ở change 13 (`archive/2026-12-08-add-payroll-and-morning-report`, D1 – D10):
  - `GET /api/payroll?month=YYYY-MM&departmentId=`: `workers[]` (tên, trạng thái, phòng, `chargeVnd`, `monthlyBudgetVnd`, `budgetPercent`, `budgetLevel`, việc Xong / lỗi + dừng / có `Approval`, `estimatedMinutes`, `hasEstimate`), `overhead` (null khi không phải phạm vi công ty), `totals` (làm tròn một lần, số worker ≥ 80% / hết), `multipliersPermille`. Trưởng phòng luôn bị ép về phòng mình.
  - `GET /api/payroll/departments?month=` (chỉ Owner / Admin): mỗi phòng chi phí, `sharePermille`, ngân sách, việc, cảnh báo; `overhead`; `totals`.
  - `GET /api/payroll/time-estimates?month=`: worker trong phạm vi, `canEdit`, `defaultMinutes`, `skills[]` (`skillId`, tên, `minutes`, số việc tháng), `otherTasks`, `keptSkills`. `PUT /api/workers/:id/time-estimates { defaultMinutes, skills[] }` thay cả bộ; 400 `duplicate_skill` / `skill_not_assigned`, 403 khi ngoài phạm vi.
  - `GET` / `PUT /api/me/morning-report` (`settings`, `bots[]`, `telegramLinked`; 400 `invalid_send_minute` / `bot_not_allowed`), `POST /api/me/morning-report/test` (200 `{ delivery }`, 429, 500 `SEND_FAILED`), `GET /api/morning-report/recipients` (chỉ Owner / Admin).
  - Tháng hợp lệ: tháng hiện tại giờ VN và 11 tháng trước; ngoài dải → 400 `month_out_of_range`.
- Chữ báo cáo sáng do `telegramReportText` (plain text, không `parse_mode`) dựng từ `buildMorningReport` trong `@dw/channels`.
- Thiếu cho bản vẽ: màu ảnh worker, trưởng phòng và số worker của phòng, bản xem trước tin nhắn.
- Bản vẽ: `docs/design/screens/payroll.html` (PR #97). Mẫu màn gần nhất: Credit (`pages/credit.tsx`), Kiểm duyệt (`pages/reviews.tsx`: search param, i18n riêng, `lib/*.ts` query + hàm thuần có unit test).

## Goals / Non-Goals

**Goals:**
- Màn Bảng lương đủ trạng thái của bản vẽ cho Owner, Admin, Trưởng phòng; Nhân viên không vào được.
- Mọi người nhận tự bật / cài báo cáo sáng của mình, gửi thử và xem trước.
- Chỉ thêm đủ dữ liệu hiển thị ở API; không đổi cách tính, không migration.

**Non-Goals:**
- Sửa ngân sách ngay trên bảng lương (đã có ở hồ sơ worker; băng cảnh báo link tới đó).
- Xuất bảng lương ra file (CSV / Excel).
- Biểu đồ theo thời gian.
- Bật báo cáo sáng hộ người khác (#268).
- Hiện tên Telegram (`@username`) của người nhận — API chỉ có "đã ghép" (xem Câu hỏi).

## Decisions

### D1. Một route `/payroll`, trạng thái trên URL

`/payroll` với search `month` (`YYYY-MM`), `tab` (`payroll` | `report`), `view` (`workers` | `departments`), `department` (uuid), `budget` (`all` | `warning` | `exhausted`). Kiểm bằng Zod trong `validateSearch` như `/reviews`; giá trị sai → mặc định. Tháng ngoài dải (tính ở client bằng cùng quy tắc giờ VN như API) → tháng hiện tại, không gọi API để nhận 400.

Route bọc `requireCompany`; vai trò không có `payroll.view` (Nhân viên) → trang "Không tìm thấy trang" có sẵn, không gọi API. Trưởng phòng: bỏ qua `view=departments` và `department` (API cũng ép, đây chỉ để màn không gọi route 403).

**Đã cân nhắc:** route riêng `/payroll/report` cho tab Báo cáo sáng — bản vẽ coi đó là tab của cùng màn, có chung đầu trang; search param đủ.

### D2. Dữ liệu: các query riêng, ghép ở client

`lib/payroll.ts`: `payrollQuery(month, departmentId?)`, `payrollDepartmentsQuery(month)` (chỉ gọi khi `view=departments` và vai trò `all`), `timeEstimatesQuery(month)`. Thẻ chi phí so với tháng trước gọi `payrollQuery(thángTrước, cùng phòng)` khi tháng trước còn trong dải, chỉ dùng `totals.chargeVnd`; tháng trước = 0đ thì không hiện phần trăm.

Nhãn định mức trên dòng worker (hàm thuần `estimateLabel`) đọc `timeEstimatesQuery` cùng tháng: chỉ mặc định → "N phút / việc"; có ≥ 2 kỹ năng có số phút → "Theo k kỹ năng"; một kỹ năng và không mặc định → "N phút / việc (kỹ năng)"; `hasEstimate = false` của bảng lương → "Chưa nhập định mức" (bảng lương là nguồn đúng). Query định mức chưa về thì không hiện nhãn (không chặn bảng).

Mức ngân sách lấy nguyên `budgetLevel` / `budgetPercent` của API (không tự tính lại); ngân sách 0 → "Chưa đặt ngân sách". Bộ lọc mức ngân sách lọc ở client trên `workers[]`; bộ lọc phòng gửi `departmentId` lên API để thẻ số và dòng tổng là của phòng.

Tháng trống (D-spec) = `totals.succeeded + totals.failedOrStopped = 0`, `totals.chargeMicroVnd = '0'` và không có chi phí chung.

**Đã cân nhắc:** một endpoint "màn hình" gộp mọi thứ — trùng với API đã có và khó cache theo tháng.

### D3. Tiền, số và chú thích

Tiền dùng `formatVnd` (`lib/money.ts`); dòng tổng luôn là `totals.chargeVnd` (làm tròn một lần), không cộng các dòng. Giờ = `estimatedMinutes / 60` một chữ số thập phân, ngày công = giờ / 8, luôn có "~" và nhãn "Ước tính". Tỉ lệ phải duyệt = `succeededWithApproval / succeeded` làm tròn xuống, `succeeded = 0` → "—". Hệ số giá ở chân bảng từ `multipliersPermille` qua `formatPermille`. Chữ của màn ở `i18n/payroll.vi.ts` nối vào `vi.ts`.

Tên worker, tên phòng, tên kỹ năng hiện là text node trong `<bdi>`.

### D4. Hộp thoại định mức: một nút Lưu, gửi từng worker đã đổi

Hộp thoại mở với `timeEstimatesQuery(month)`; worker `canEdit = false` hiện số chỉ đọc. Ô trống = `null`; kiểm 1–480 số nguyên ở client trước khi gửi (hàm thuần `parseEstimateMinutes`). **Lưu định mức** gửi `PUT` cho từng worker có thay đổi, lần lượt; thành công thì bỏ khỏi danh sách đổi, lỗi thì dừng, giữ số đã nhập, hiện lỗi ở khối worker đó (403 → "Bạn không có quyền…", 400 `skill_not_assigned` → "Kỹ năng đã bị gỡ khỏi nhân viên số, đang tải lại" và nạp lại). Xong hết thì đóng và invalidate `payroll` + `time-estimates`. `keptSkills` (kỹ năng đã gỡ còn định mức) hiện chỉ đọc kèm ghi chú.

**Đã cân nhắc:** nút Lưu riêng mỗi worker — bản vẽ có một nút; lưu lần lượt vẫn cho biết rõ worker nào lỗi.

### D5. Tab Báo cáo sáng: form của mình, gửi thử khi đã lưu

`lib/morning-report.ts`: `myReportQuery`, `saveMyReport`, `sendTestReport`, `reportPreviewQuery`, `recipientsQuery` (chỉ Owner / Admin). Form giữ `enabled`, `sendMinute` (danh sách 06:00 – 10:00 từ hằng số dùng chung với API), `days`, `telegramWorkerChannelId`. Lưu thành công nạp lại form từ phản hồi. 400 `bot_not_allowed` → câu riêng và refetch. **Gửi thử ngay** dùng cài đặt đã lưu: khi form có thay đổi chưa lưu, nút tắt kèm câu "Lưu cài đặt trước khi gửi thử". 200 → câu theo `delivery` (Telegram / email); 429 → câu 3 lần / giờ; 500 → câu lỗi chung.

Danh sách người nhận: hàm thuần `recipientChannel(recipient)` → "Telegram qua bot …" / "Chưa ghép Telegram (sẽ dùng email)" / "Chưa chọn bot (email)". Không có nút nào trên dòng.

### D6. `GET /api/me/morning-report/preview`

Phản hồi `{ period: { from, to }, empty: boolean, text: string | null, approvals: [{ code }] }`. Route dùng `reportMember` + `currentPeriod` của người gọi rồi `buildMorningReport` + `telegramReportText` (cùng `describe` với gửi thử) trong `withCompany`; không gọi `claimTestSend`, không ghi `morning_report_sends`, không gửi. Quyền `morning_report.receive` như các route của tab; Nhân viên 403 + `AuditEvent` như các route khác.

Web hiện `text` trong một khối `whitespace-pre-wrap` là text node (không markdown / HTML, không tự tạo link), hàng nút là phần tử không tương tác (`aria-disabled`, ghi "chỉ để xem"). `empty` → "Kỳ này chưa có gì để báo cáo". Kênh đang lưu là email thì ghi thêm "Bạn đang nhận qua email: cùng nội dung, việc chờ duyệt không có nút".

**Đã cân nhắc:** (a) dựng bản xem trước ở client từ dữ liệu bảng lương — lặp logic kỳ, cảnh báo, việc chờ duyệt của `buildMorningReport`, dễ lệch bản thật; (b) bỏ ô xem trước, chỉ để Gửi thử — bản vẽ có ô xem trước và gửi thử bị giới hạn 3 lần / giờ.

### D7. Bổ sung dữ liệu hiển thị ở `@dw/db`

- `payroll()`: thêm `avatarColor` (cột sẵn có của `workers`) vào `PayrollWorkerRow`.
- `payrollByDepartment()`: thêm `head: { id, name } | null` (thành viên vai trò Trưởng phòng của phòng, cùng quy tắc với `GET /api/departments` trong `apps/api/src/org/departments.ts`, nối `member_profiles` cùng công ty) và `workerCount` (số dòng worker của phòng trong bảng lương tháng đó, cùng quy tắc "có dòng" của spec payroll).
- Không đổi cách tính tiền / việc; test hiện có của bảng lương giữ nguyên.

### D8. Thanh bên, bố cục và màn hẹp

Mục **Bảng lương** trong nhóm *Công ty* của `app-shell.tsx` khi `can(role, 'payroll.view')` khác `none`. Đầu trang: tiêu đề, câu phạm vi theo vai trò, chọn tháng, nút Định mức giờ công (khi có ít nhất một worker `canEdit`), hai tab. Thẻ số: lưới 4 cột ≥ 1024px, 2 cột ≥ 640px, 1 cột hẹp hơn. Bảng giữ ngữ nghĩa `<table>` trong khung `overflow-x-auto` riêng (trang không tràn ngang ở 320px), cột tên dính trái. Tab Báo cáo sáng: hai cột (cài đặt + người nhận | xem trước) ≥ 1100px, một cột hẹp hơn.

**Đã cân nhắc:** đổi bảng thành thẻ chồng ở màn hẹp — mất so sánh theo cột và phải làm hai bản giao diện.

## Risks / Trade-offs

- [Bản xem trước tốn truy vấn mỗi lần mở tab] → chỉ gọi khi tab Báo cáo sáng mở, `staleTime` 60 giây, cùng truy vấn đã có chỉ mục của báo cáo thật.
- [Gọi thêm tháng trước cho thẻ so sánh] → một lần gọi, cache theo tháng; lỗi thì bỏ dòng so sánh, không chặn màn.
- [Hai query (bảng lương, định mức) lệch nhau sau khi lưu] → lưu định mức invalidate cả hai; nhãn định mức dựa `hasEstimate` của bảng lương khi lệch.
- [Lưu định mức lần lượt dừng giữa chừng] → worker đã lưu được báo rõ, worker lỗi giữ số đã nhập để thử lại.
- [Chữ xem trước chứa nội dung ngoài (tên worker, nội dung việc)] → chỉ text node, test e2e với tên có thẻ HTML.

## Migration Plan

Không migration. Thêm trường vào phản hồi API là tương thích ngược; route xem trước mới. Rollback = bản trước (web cũ không gọi các trường mới).

## Open Questions

Không có câu hỏi kỹ thuật treo. Các câu hỏi nghiệp vụ (xem trước, so với tháng trước, gửi thử khi chưa lưu, tên Telegram) nêu trong mô tả PR propose; câu trả lời ghi 0.2.
