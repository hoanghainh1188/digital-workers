# Tasks: add-credit-topup (change 16)

Chỉ làm API và job, cộng một sửa nhỏ ở hộp điều chỉnh tay hiện có (3.3d). Màn hình nạp tiền làm ở change 16b. Không thêm thư viện. Migration chỉ thêm (design: Migration Plan). Test không gọi ngân hàng hay nhà cung cấp mô hình. Mọi API mới có test tích hợp tách công ty. **Chỉ apply khi issue #17 đã gỡ chặn** (pháp nhân và điều khoản bán lại, 0.4).

## 1. Dữ liệu và quyền

- [ ] 1.1 Migration (D1, D5):
  - Thêm:
    - Enum `credit_top_up_status`, `credit_top_up_confirm_source`, `credit_buyer_kind`.
    - Bảng `company_billing_profiles` (D12) có RLS `ENABLE + FORCE` và CHECK mã số thuế.
    - Bảng `credit_top_ups` có các cột `buyer_*` và `received_on`, CHECK theo trạng thái, RLS `ENABLE + FORCE`, quyền `SELECT, INSERT, UPDATE` (không `DELETE`), trigger chặn quay lại `pending` / rời `confirmed`.
    - Cột `credit_transactions.top_up_id` (UNIQUE, khoá ngoại theo công ty).
    - Hàm `SECURITY DEFINER` `app.platform_top_ups(status, q)` và `app.platform_top_up_company(id)`.
  - Khai báo schema Drizzle tương ứng trong `packages/db/src/schema/billing.ts`.
  - Xong khi test tích hợp DB:
    - Công ty B không đọc / sửa được lần nạp của A.
    - `DELETE` bị từ chối.
    - `UPDATE` một lần nạp `confirmed` về `pending` bị trigger chặn.
    - Hai dòng giao dịch cùng `top_up_id` bị UNIQUE chặn.
    - `platform_top_ups` chỉ trả các cột của spec; email người tạo không có khi thành viên đó đã bị gỡ.
    - `organization` thiếu mã số thuế bị CHECK chặn.
    - Lần nạp có cả hoặc không có người tạo (`created_by_member_id` / `created_by_admin_id`) bị CHECK chặn; lần nạp Owner tạo 50.000đ bị chặn, lần nạp tạo hộ 1.500.500đ được.
    - Công ty B không đọc / sửa được thông tin xuất hoá đơn của A.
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

- [ ] 2.0 Kiểm thông tin xuất hoá đơn (D12): loại người mua, độ dài tên / địa chỉ, email, mã số thuế (10 chữ số, 10-3, hoặc 12 chữ số; bắt buộc với `organization`). Xong khi unit test: `0312345678`, `0312345678-001`, `001099012345` hợp lệ; `03123`, `0312345678001` sai; `organization` không mã số thuế → lỗi; `individual` không mã số thuế → hợp lệ.

- [ ] 2.1 `topUpCode()` (D2): `DW` + 8 ký tự Crockford base32, cùng hàm chuẩn hoá khi tìm (hoa thường, dấu cách). Xong khi unit test:
  - 10.000 mã đều đúng dạng, không có `I L O U`.
  - `dw7k q4m2xp` chuẩn hoá thành `DW7KQ4M2XP`.
- [ ] 2.2 `vietQrPayload()` và `crc16Ccitt()` (D3). Xong khi unit test:
  - CRC của chuỗi mẫu chuẩn (`123456789` → `29B1`) đúng.
  - Chuỗi của lần nạp mẫu đọc ngược ra đúng BIN, số tài khoản, `54 = 2000000`, `53 = 704`, `62/08 = mã`, và CRC 4 ký tự cuối tính lại khớp.
  - Số tiền ngoài giới hạn hoặc nội dung có ký tự ngoài bảng mã → lỗi.

## 3. Lần nạp: tạo, huỷ, xác nhận

- [ ] 3.0 `getBillingProfile` / `saveBillingProfile` (spec "Thông tin xuất hoá đơn", "Quyền với thông tin xuất hoá đơn"). Ghi `AuditEvent` chỉ với tên trường đã đổi. Xong khi test tích hợp: lưu rồi đọc lại đúng; sửa → `AuditEvent` không có giá trị cũ / mới.
- [ ] 3.1 `createTopUp` (spec "Tạo lần nạp", "Điều kiện tạo lần nạp", "Mã chuyển khoản duy nhất"):
  - Chưa có thông tin xuất hoá đơn → `BILLING_PROFILE_REQUIRED`; có thì chụp vào các cột `buyer_*` trong cùng transaction.
  - Kiểm số tiền; giới hạn 3 lần chờ (đếm khi đã khoá dòng tài khoản để hai yêu cầu song song không vượt).
  - Chống lặp bằng `Idempotency-Key`; sinh lại mã khi trùng.
  - Ghi `AuditEvent`.
  - Xong khi test tích hợp:
    - Tạo không đổi số dư.
    - Chưa khai thông tin xuất hoá đơn → lỗi, không có lần nạp.
    - Sửa thông tin xuất hoá đơn sau khi tạo → lần nạp cũ giữ thông tin cũ.
    - Lần nạp thứ 4 đang chờ → lỗi giới hạn, kể cả khi 2 yêu cầu chạy song song lúc đã có 2 lần.
    - Gửi lại cùng khoá → cùng lần nạp.
- [ ] 3.2 `cancelTopUp` cho Owner và platform admin (D7, spec "Owner huỷ lần nạp đang chờ", "Platform admin huỷ lần nạp"). Xong khi test tích hợp:
  - Huỷ `pending` → `cancelled` với đúng người huỷ.
  - Huỷ lại → trả lại, không đổi.
  - Huỷ `confirmed` → lỗi trạng thái.
  - Platform admin huỷ thiếu lý do hoặc lý do có 9 chữ số liền → lỗi.
- [ ] 3.3 `confirmTopUp` (D5, spec "Xác nhận lần nạp", "Ngày nhận tiền", "Credit chỉ cộng một lần"):
  - Khoá tài khoản rồi lần nạp.
  - Kiểm `receivedOn`: không trước ngày tạo, không sau hôm nay (giờ Việt Nam).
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
    - `receivedOn` ngày mai hoặc trước ngày tạo → lỗi, lần nạp vẫn chờ.
    - Tiền về hôm trước, xác nhận hôm sau → `received_on` là ngày tiền về.
- [ ] 3.3b `createAdminTopUp` (D14, spec "Platform admin tạo lần nạp hộ"). Xong khi test tích hợp:
  - Tạo hộ 1.500.500đ → một lần nạp `confirmed` do admin tạo, một giao dịch, `buyer_*` chụp, nằm trong `needs_invoice`, Owner nhận biên nhận.
  - Chưa có thông tin xuất hoá đơn → 409, không có lần nạp, số dư không đổi.
  - Gửi lại cùng khoá → một lần nạp, một giao dịch.
  - Không tính vào giới hạn 3 lần chờ.
- [ ] 3.3c `updateReceivedOn` (D14, spec "Ngày nhận tiền"). Xong khi test tích hợp: sửa khi chưa có số hoá đơn → ngày mới, số dư không đổi, có nhật ký; đã có số hoá đơn → 409; ngày ngoài giới hạn → 400.
- [ ] 3.3d Điều chỉnh tay bỏ `bank_transfer` (D14, delta `platform-admin`): route và `adjustCredit` từ chối; bỏ lựa chọn khỏi `apps/web/src/components/platform/adjust-dialog.tsx`; sửa `apps/web/e2e/credit.spec.ts`. Xong khi: test tích hợp `bank_transfer` → 400, `system_fix` → 201; lịch sử vẫn hiện dòng `bank_transfer` cũ; e2e hộp điều chỉnh không còn lựa chọn đó.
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
  - `GET/PUT /api/credit/billing-profile` (chỉ Owner).
  - `POST/GET /api/credit/top-ups`, `GET /api/credit/top-ups/:id`, `POST /api/credit/top-ups/:id/cancel`.
  - Lần nạp chờ trả kèm `payment` (ngân hàng, số tài khoản, tên, số tiền, nội dung, `vietQr`).
  - Có `EMAIL_NOT_VERIFIED` và `TOPUP_NOT_CONFIGURED`.
  - Xong khi test tích hợp:
    - Owner tạo → 201; chưa khai thông tin xuất hoá đơn → 409 `BILLING_PROFILE_REQUIRED`.
    - Admin đọc thông tin xuất hoá đơn → 403 + `AuditEvent`; danh sách lần nạp cho Admin không có `buyer_*`.
    - Owner chưa xác minh → 403.
    - Chưa cấu hình → 503.
    - Admin tạo → 403, Admin xem → 200.
    - Trưởng phòng / Nhân viên → 403 kèm `AuditEvent`.
    - Owner A mở / huỷ lần nạp của B → 404.
    - Danh sách chỉ có lần nạp của công ty mình.
- [ ] 4.2 Route platform (D8):
  - `GET /api/platform/top-ups` (lọc trạng thái hoặc `needs_invoice`, tìm mã chuẩn hoá).
  - `POST …/:id/confirm` (`receivedVnd`, `receivedOn`, `note`), `PUT …/:id/received-on`, `POST /api/platform/companies/:id/top-ups`, `POST …/:id/cancel`, `PUT …/:id/invoice`.
  - Mỗi thay đổi ghi `platform_audit_events` trong cùng transaction, không có ghi chú hay số tài khoản.
  - Xong khi test tích hợp:
    - Owner gọi → 404 + `AuditEvent` không tìm thấy.
    - Danh sách chờ xếp cũ nhất trước, không có cột ngoài spec.
    - Tìm `dw7kq4m2xp` ra đúng lần nạp.
    - `needs_invoice` chỉ có lần đã xác nhận chưa có số hoá đơn, ngày nhận tiền cũ nhất trước, kèm thông tin người mua.
    - Xác nhận / huỷ / ghi hoá đơn có dòng nhật ký.
    - Id không tồn tại → 404.
- [ ] 4.3 Lịch sử credit (`GET /api/credit/transactions`) kèm `topUp {code, invoiceNumber}` cho dòng có `top_up_id` (D5). Xong khi test tích hợp: dòng nạp tiền có mã và số hoá đơn; dòng điều chỉnh tay cũ có `topUp: null`; phản hồi vẫn qua schema.

## 5. Sao kê và giữ sổ

- [ ] 5.1 `buildStatement(tx, month)` trong `packages/billing` (D9, spec `credit-ledger` "Sao kê tháng"):
  - Gồm số dư đầu kỳ, dòng cộng kèm mã và số hoá đơn, dòng trừ gộp mỗi worker mỗi ngày (kể cả "Chi phí chung"), các tổng và số dư cuối kỳ.
  - Ghi CSV UTF-8 có BOM, có chống chèn công thức.
  - Xong khi:
    - Unit test CSV: escape dấu phẩy / ngoặc kép / xuống dòng; ô `=1+1` thành `'=1+1`.
    - Test tích hợp: trừ 9:00, nạp 10:00, trừ 11:00 cùng worker cùng ngày → ba dòng theo thứ tự đó, "Số dư sau" mỗi dòng đúng sổ (spec "Thứ tự dòng trong sao kê").
    - Test tích hợp: đầu kỳ + tổng = cuối kỳ = "số dư sau" của giao dịch cuối tháng; tháng trống → đầu = cuối, tổng 0; worker đã xoá → "Nhân viên số đã xoá"; công ty B không lẫn vào.
- [ ] 5.2 `GET /api/credit/statements/:month`. Xong khi test tích hợp:
  - Owner và Admin → 200 `text/csv` kèm tên file `sao-ke-credit-YYYY-MM.csv`.
  - Tháng chưa tới hoặc sai dạng → 400.
  - Trưởng phòng → 403 + `AuditEvent`.
- [ ] 5.3 Giữ sổ credit (D10, spec "Giữ sổ credit"). Xong khi test tích hợp: chạy hàm dọn dữ liệu hằng đêm trên dữ liệu có tin nhắn quá 90 ngày, rồi số dòng `credit_transactions` / `cost_entries` / `credit_top_ups` không đổi, và sao kê tháng đó giống trước khi dọn.

- [ ] 5.4 Dữ liệu cá nhân (D13, spec "Dữ liệu cá nhân trong lần nạp"). Xong khi:
  - Test tích hợp: gỡ Owner đã tạo lần nạp → lần nạp, giao dịch và `buyer_*` còn nguyên; danh sách platform không hiện email người đó.
  - Test log: tạo, xác nhận, lưu thông tin xuất hoá đơn với logger giả → log và nhật ký không có mã số thuế, địa chỉ, email nhận hoá đơn, số tài khoản hay ghi chú.
  - Schema không có cột số tài khoản / tên người chuyển hay cột file.

## 6. Kết thúc

- [ ] 6.1 Kiểm tra lùi bản: chạy test API của bản trước (`main`) trên schema mới có một lần nạp đã xác nhận; lịch sử credit vẫn trả 200. Xong khi ghi kết quả vào mô tả PR.
- [ ] 6.2 Ghi cho 16b vào `docs/ROADMAP.md` các việc sau:
  - Hộp xác nhận hiện tên công ty và số tiền.
  - Vẽ ảnh QR từ chuỗi `vietQr`.
  - Hai trạng thái của bản vẽ `credit.html` / `platform-admin.html` cần vẽ thêm.
  - Form thông tin xuất hoá đơn (Owner), ô ngày nhận tiền trong hộp xác nhận, bộ lọc "chưa có số hoá đơn".
  - Câu nhắc khi chuyển khoản lớn: ngân hàng có thể đòi xác thực sinh trắc học.
- [ ] 6.3 `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm test:int`, `openspec validate add-credit-topup --strict`, `pnpm ci:runner`. Mở PR (Refs #17).

## Workflow follow-up

- Change 16b `add-credit-topup-ui`: vẽ màn Nạp credit và "Nạp tiền chờ xác nhận", rồi propose.
- Archive `add-credit-topup` sau khi PR code được merge.
