# Proposal: add-payroll-ui (change 13b)

## Why

Change 13 (`add-payroll-and-morning-report`) đã có API bảng lương, định mức giờ công, cài đặt / gửi thử báo cáo sáng và job gửi, nhưng tách giao diện sang change này (0.2 #261). Hiện Owner / Admin / Trưởng phòng không có màn nào để xem bảng lương, nhập định mức, hay tự bật báo cáo sáng — báo cáo sáng của Admin và Trưởng phòng (tắt sẵn, #268) vì thế không thể bật. Bản vẽ `docs/design/screens/payroll.html` đã duyệt (PR #97).

## What Changes

- **Mục "Bảng lương" (`/payroll`)** ở nhóm *Công ty* của thanh bên cho Owner / Admin / Trưởng phòng; Nhân viên không thấy mục, mở URL → "Không tìm thấy trang".
- **Tab Bảng lương tháng** theo `payroll.html`:
  - Chọn tháng: tháng này và 11 tháng trước (#262). Tháng, tab, chế độ xem, bộ lọc nằm trên URL.
  - Băng cảnh báo khi có worker ≥ 80% / hết ngân sách, mỗi worker link tới hồ sơ để chỉnh ngân sách.
  - Bốn thẻ số: tổng chi phí (trên tổng ngân sách, so với tháng trước khi có), việc hoàn thành (trung bình đ / việc, số lỗi / dừng), tỉ lệ phải duyệt, giờ công tiết kiệm (luôn có nhãn **Ước tính**, kèm ngày công = giờ / 8).
  - Bảng **Theo nhân viên số**: chi phí / ngân sách (thanh vàng ≥ 80%, đỏ khi hết), số việc + lỗi / dừng, tỉ lệ phải duyệt, giờ tiết kiệm + định mức đang dùng ("10 phút / việc", "Theo 2 kỹ năng", "Chưa nhập định mức"), link Hồ sơ; dòng **Chi phí chung** chỉ Owner / Admin (#263); dòng tổng.
  - Bảng **Theo phòng ban** (chỉ Owner / Admin): chi phí, tỉ trọng, ngân sách phòng, việc, tỉ lệ duyệt, giờ tiết kiệm, cảnh báo; Trưởng phòng không có nút chuyển.
  - Lọc theo phòng ban (Owner / Admin) và theo mức ngân sách. Trưởng phòng thấy nhãn "Phạm vi: Phòng …".
  - Tháng trống; chú thích chân bảng: VNĐ, các hệ số giá đã dùng trong tháng, tổng làm tròn một lần (lệch < 1đ / dòng), giờ tiết kiệm là ước tính.
- **Hộp thoại "Định mức giờ công"**: worker trong phạm vi, mỗi kỹ năng đang giao (kèm số việc tháng) và mức mặc định, số phút 1–480 hoặc để trống; chỉ worker người xem được sửa mới có ô nhập; lưu từng worker; câu "đổi định mức cập nhật lại ước tính, không đổi chi phí".
- **Tab Báo cáo sáng**:
  - Cài đặt của chính người xem: bật / tắt, giờ (06:00 – 10:00 bước 30 phút), ngày gửi, bot Telegram (chỉ bot API cho chọn) hoặc email, trạng thái đã ghép Telegram, câu nhắc "nhắn /start cho bot trước", phạm vi dữ liệu theo vai trò.
  - **Gửi thử ngay** (3 lần / giờ; 429 → câu riêng), **Lưu cài đặt**.
  - **Xem trước tin nhắn**: chữ báo cáo của kỳ hiện tại đúng như bản gửi Telegram, kèm hàng nút (chỉ để xem).
  - **Người nhận trong công ty** (chỉ Owner / Admin): tên, vai trò / phòng, giờ, ngày, kênh, bật / tắt; không có nút bật hộ (#268).
- **Bổ sung nhỏ ở API** (không migration):
  - `GET /api/payroll/departments`: mỗi phòng thêm `head { id, name } | null` và `workerCount`.
  - `GET /api/payroll`: mỗi dòng worker thêm `avatarColor`.
  - Mới `GET /api/me/morning-report/preview`: chữ báo cáo kỳ hiện tại của người gọi và các mã việc có nút; chỉ đọc, không gửi, không ghi `morning_report_sends`, không tính vào 3 lần gửi thử, không tốn credit.

## Capabilities

### New Capabilities
- `payroll-screen`: màn Bảng lương trên web — tab bảng lương tháng (theo worker / phòng ban, thẻ số, cảnh báo, lọc, tháng trống), hộp thoại định mức giờ công, tab báo cáo sáng (cài đặt của mình, gửi thử, xem trước, danh sách người nhận), mục thanh bên theo vai trò.

### Modified Capabilities
- `payroll`: thêm requirement "Dữ liệu hiển thị của bảng lương" (`avatarColor`, trưởng phòng và số worker của phòng) — chỉ ADDED.
- `morning-report`: thêm requirement "Xem trước báo cáo sáng" — chỉ ADDED.

## Impact

- **DB**: không migration. Truy vấn mới chỉ đọc (tên trưởng phòng, đếm worker, màu ảnh) qua helper `app.company_id` sẵn có.
- **API (`apps/api`)**: `routes/payroll.ts`, `routes/morning-report.ts`; `packages/db/src/payroll.ts`; dựng báo cáo dùng lại `buildMorningReport` + `telegramReportText` của `@dw/channels`. Test tích hợp tách công ty cho các trường mới và route xem trước.
- **Web (`apps/web`)**: route `/payroll` (search `month`, `tab`, `view`, `department`, `budget`); `lib/payroll.ts`, `lib/morning-report.ts`; `components/payroll/`; `pages/payroll.tsx`; `i18n/payroll.vi.ts`; mục thanh bên trong `app-shell.tsx`. Tiền định dạng bằng `lib/money.ts` sẵn có.
- **Thư viện**: không thêm.
- **Tài liệu**: 0.2 (số tiếp theo) cho các câu hỏi trong PR; ROADMAP 13b khi archive.
- **Test**: unit (thanh ngân sách theo mức, nhãn định mức, kiểm số phút, dải tháng, đọc 429), tích hợp API (trường mới, xem trước: phạm vi Trưởng phòng, không ghi gửi, tách công ty, Nhân viên 403), Playwright (ba vai trò, chuyển tháng, theo phòng ban, lọc, định mức, cài đặt + gửi thử, xem trước, người nhận, 320 / 768 / 1024 / 1440, axe).
