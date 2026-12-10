# Tasks: add-credit-topup (change 16)

Chỉ làm API và job. Màn hình làm ở change 16b. Không thêm thư viện. Migration chỉ thêm (design: Migration Plan). Test không gọi ngân hàng hay nhà cung cấp mô hình. Mọi API mới có test tích hợp tách công ty. **Chỉ apply khi issue #17 đã gỡ chặn** (pháp nhân và điều khoản bán lại, 0.4).

## 1. Dữ liệu và quyền

- [ ] 1.1 Migration (D1, D5):
  - Thêm:
    - Enum `credit_top_up_status`, `credit_top_up_confirm_source`.
    - Bảng `credit_top_ups` có CHECK theo trạng thái, RLS `ENABLE + FORCE`, quyền `SELECT, INSERT, UPDATE` (không `DELETE`), trigger chặn quay lại `pending` / rời `confirmed`.
    - Cột `credit_transactions.top_up_id` (UNIQUE, khoá ngoại theo công ty).
    - Hàm `SECURITY DEFINER` `app.platform_top_ups(status, q)` và `app.platform_top_up_company(id)`.
  - Khai báo schema Drizzle tương ứng trong `packages/db/src/schema/billing.ts`.
  - Xong khi test tích hợp DB:
    - Công ty B không đọc / sửa được lần nạp của A.
    - `DELETE` bị từ chối.
    - `UPDATE` một lần nạp `confirmed` về `pending` bị trigger chặn.
    - Hai dòng giao dịch cùng `top_up_id` bị UNIQUE chặn.
    - `platform_top_ups` chỉ trả các cột của spec.
- [ ] 1.2 Quyền `credit.topup` (chỉ Owner) trong `packages/core/src/access/permissions.ts`. Xong khi test ma trận quyền: Owner có, Admin / Trưởng phòng / Nhân viên không.
- [ ] 1.3 Cấu hình `TOPUP_BANK_BIN`, `TOPUP_ACCOUNT_NUMBER`, `TOPUP_ACCOUNT_NAME` (D4):
  - Đọc và kiểm lúc khởi động API.
  - Thêm vào `.env.example` với giá trị trống.
  - Thêm bảng BIN → tên ngân hàng trong `packages/billing`.
  - Xong khi unit test:
    - Thiếu cả ba → nạp tiền tắt.
    - Thiếu một hoặc sai định dạng → lỗi khởi động.
    - BIN lạ → hiện BIN.

## 2. Hàm thuần trong `packages/billing`

- [ ] 2.1 `topUpCode()` (D2): `DW` + 8 ký tự Crockford base32, cùng hàm chuẩn hoá khi tìm (hoa thường, dấu cách). Xong khi unit test:
  - 10.000 mã đều đúng dạng, không có `I L O U`.
  - `dw7k q4m2xp` chuẩn hoá thành `DW7KQ4M2XP`.
- [ ] 2.2 `vietQrPayload()` và `crc16Ccitt()` (D3). Xong khi unit test:
  - CRC của chuỗi mẫu chuẩn (`123456789` → `29B1`) đúng.
  - Chuỗi của lần nạp mẫu đọc ngược ra đúng BIN, số tài khoản, `54 = 2000000`, `53 = 704`, `62/08 = mã`, và CRC 4 ký tự cuối tính lại khớp.
  - Số tiền ngoài giới hạn hoặc nội dung có ký tự ngoài bảng mã → lỗi.

## 3. Lần nạp: tạo, huỷ, xác nhận

- [ ] 3.1 `createTopUp` (spec "Tạo lần nạp", "Điều kiện tạo lần nạp", "Mã chuyển khoản duy nhất"):
  - Kiểm số tiền; giới hạn 3 lần chờ (đếm khi đã khoá dòng tài khoản để hai yêu cầu song song không vượt).
  - Chống lặp bằng `Idempotency-Key`; sinh lại mã khi trùng.
  - Ghi `AuditEvent`.
  - Xong khi test tích hợp:
    - Tạo không đổi số dư.
    - Lần nạp thứ 4 đang chờ → lỗi giới hạn, kể cả khi 2 yêu cầu chạy song song lúc đã có 2 lần.
    - Gửi lại cùng khoá → cùng lần nạp.
- [ ] 3.2 `cancelTopUp` cho Owner và platform admin (D7, spec "Owner huỷ lần nạp đang chờ", "Platform admin huỷ lần nạp"). Xong khi test tích hợp:
  - Huỷ `pending` → `cancelled` với đúng người huỷ.
  - Huỷ lại → trả lại, không đổi.
  - Huỷ `confirmed` → lỗi trạng thái.
  - Platform admin huỷ thiếu lý do hoặc lý do có 9 chữ số liền → lỗi.
- [ ] 3.3 `confirmTopUp` (D5, spec "Xác nhận lần nạp", "Credit chỉ cộng một lần"):
  - Khoá tài khoản rồi lần nạp.
  - Ghi giao dịch `adjustment` / `bank_transfer` kèm `top_up_id` và khoá chống lặp `topup:<id>`.
  - Đặt lại ngưỡng báo (`afterCredit`), rồi chạy `onWritten`.
  - Xong khi test tích hợp:
    - Xác nhận 2 lần liên tiếp → một giao dịch, lần 2 `replayed`.
    - **Hai lần xác nhận song song → một giao dịch**, số dư tăng một lần.
    - Xác nhận lại với số khác → lỗi khác số tiền.
    - Xác nhận lần nạp đã huỷ → lỗi, số dư không đổi.
    - Xác nhận và huỷ song song → đúng một bên thắng.
    - Xác nhận khi số dư −150đ → 1.999.850đ và lần gọi mô hình mới được phép.
    - `last_credit_vnd` = số thực nhận và cờ báo sắp hết được đặt lại.
- [ ] 3.4 Mẫu email `topUpReceiptTemplate` trong `packages/mail` và hàm gửi biên nhận cho Owner đang hoạt động sau commit (D11, spec "Biên nhận nạp tiền"). Xong khi:
  - Test mẫu email: có mã, số tiền, số dư sau; có câu khác số tiền khi lệch; có câu hoá đơn gửi riêng.
  - Test tích hợp với mailer giả:
    - Mỗi Owner một email, Admin không.
    - Công ty B không nhận.
    - Xác nhận lại không gửi thêm.
    - Mailer lỗi → credit vẫn cộng, log không có địa chỉ email.
- [ ] 3.5 `recordInvoiceNumber` (spec "Số hoá đơn điện tử"): chỉ cho `confirmed`, 1–50 ký tự, ghi đè được. Xong khi test tích hợp:
  - Ghi cho `pending` / `cancelled` → lỗi trạng thái.
  - Ghi rồi sửa → giá trị mới.

## 4. API

- [ ] 4.1 Route phía công ty (D8):
  - `POST/GET /api/credit/top-ups`, `GET /api/credit/top-ups/:id`, `POST /api/credit/top-ups/:id/cancel`.
  - Lần nạp chờ trả kèm `payment` (ngân hàng, số tài khoản, tên, số tiền, nội dung, `vietQr`).
  - Có `EMAIL_NOT_VERIFIED` và `TOPUP_NOT_CONFIGURED`.
  - Xong khi test tích hợp:
    - Owner tạo → 201.
    - Owner chưa xác minh → 403.
    - Chưa cấu hình → 503.
    - Admin tạo → 403, Admin xem → 200.
    - Trưởng phòng / Nhân viên → 403 kèm `AuditEvent`.
    - Owner A mở / huỷ lần nạp của B → 404.
    - Danh sách chỉ có lần nạp của công ty mình.
- [ ] 4.2 Route platform (D8):
  - `GET /api/platform/top-ups` (lọc trạng thái, tìm mã chuẩn hoá).
  - `POST …/:id/confirm`, `POST …/:id/cancel`, `PUT …/:id/invoice`.
  - Mỗi thay đổi ghi `platform_audit_events` trong cùng transaction, không có ghi chú hay số tài khoản.
  - Xong khi test tích hợp:
    - Owner gọi → 404 + `AuditEvent` không tìm thấy.
    - Danh sách chờ xếp cũ nhất trước, không có cột ngoài spec.
    - Tìm `dw7kq4m2xp` ra đúng lần nạp.
    - Xác nhận / huỷ / ghi hoá đơn có dòng nhật ký.
    - Id không tồn tại → 404.
- [ ] 4.3 Lịch sử credit (`GET /api/credit/transactions`) kèm `topUp {code, invoiceNumber}` cho dòng có `top_up_id` (D5). Xong khi test tích hợp: dòng nạp tiền có mã và số hoá đơn; dòng điều chỉnh tay cũ có `topUp: null`; phản hồi vẫn qua schema.

## 5. Sao kê và giữ sổ

- [ ] 5.1 `buildStatement(tx, month)` trong `packages/billing` (D9, spec `credit-ledger` "Sao kê tháng"):
  - Gồm số dư đầu kỳ, dòng cộng kèm mã và số hoá đơn, dòng trừ gộp mỗi worker mỗi ngày (kể cả "Chi phí chung"), các tổng và số dư cuối kỳ.
  - Ghi CSV UTF-8 có BOM, có chống chèn công thức.
  - Xong khi:
    - Unit test CSV: escape dấu phẩy / ngoặc kép / xuống dòng; ô `=1+1` thành `'=1+1`.
    - Test tích hợp: đầu kỳ + tổng = cuối kỳ = "số dư sau" của giao dịch cuối tháng; tháng trống → đầu = cuối, tổng 0; worker đã xoá → "Nhân viên số đã xoá"; công ty B không lẫn vào.
- [ ] 5.2 `GET /api/credit/statements/:month`. Xong khi test tích hợp:
  - Owner và Admin → 200 `text/csv` kèm tên file `sao-ke-credit-YYYY-MM.csv`.
  - Tháng chưa tới hoặc sai dạng → 400.
  - Trưởng phòng → 403 + `AuditEvent`.
- [ ] 5.3 Giữ sổ credit (D10, spec "Giữ sổ credit"). Xong khi test tích hợp: chạy hàm dọn dữ liệu hằng đêm trên dữ liệu có tin nhắn quá 90 ngày, rồi số dòng `credit_transactions` / `cost_entries` / `credit_top_ups` không đổi, và sao kê tháng đó giống trước khi dọn.

## 6. Kết thúc

- [ ] 6.1 Kiểm tra lùi bản: chạy test API của bản trước (`main`) trên schema mới có một lần nạp đã xác nhận; lịch sử credit vẫn trả 200. Xong khi ghi kết quả vào mô tả PR.
- [ ] 6.2 Ghi cho 16b vào `docs/ROADMAP.md` các việc sau:
  - Hộp xác nhận hiện tên công ty và số tiền.
  - Vẽ ảnh QR từ chuỗi `vietQr`.
  - Hai trạng thái của bản vẽ `credit.html` / `platform-admin.html` cần vẽ thêm.
- [ ] 6.3 `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm test:int`, `openspec validate add-credit-topup --strict`, `pnpm ci:runner`. Mở PR (Refs #17).

## Workflow follow-up

- Change 16b `add-credit-topup-ui`: vẽ màn Nạp credit và "Nạp tiền chờ xác nhận", rồi propose.
- Archive `add-credit-topup` sau khi PR code được merge.
