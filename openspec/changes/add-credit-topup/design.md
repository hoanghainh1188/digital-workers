# Design

## Context

Xem proposal.md (Why). Hiện trạng liên quan:

- **Sổ credit** (`packages/db/src/schema/billing.ts`, `packages/billing/src/ledger.ts`, change 4):
  - `credit_accounts` có một dòng mỗi công ty. `credit_transactions` chỉ thêm, gồm `kind` `usage | trial | adjustment`, `reason` `bank_transfer | trial | system_fix | other`, `note`, `actor_admin_id`, `idempotency_key` (UNIQUE theo công ty), và có các CHECK theo `kind`.
  - Mọi thay đổi số dư khoá dòng tài khoản (`lockAccount`, `FOR UPDATE`).
  - `adjustCredit` cộng / trừ tay, chống lặp bằng `Idempotency-Key`, chạy `onWritten` trong cùng transaction để ghi nhật ký platform.
  - `afterCredit` đặt lại cờ báo sắp hết / hết và `last_credit_vnd` (#071).
- **Quản trị platform** (`apps/api/src/routes/platform.ts`, `apps/api/src/platform/store.ts`):
  - `platformGuard` trả 404 cho người không phải platform admin.
  - Đọc chéo công ty chỉ qua hàm `SECURITY DEFINER` trong schema `app` (ví dụ `app.platform_company_summaries()`), trả đúng các cột được phép (#077).
  - Mỗi thay đổi ghi `platform_audit_events`.
- **Xem credit phía công ty** (`apps/api/src/routes/credit.ts`, `packages/billing/src/queries.ts`):
  - Quyền `credit.view` cho Owner + Admin.
  - Lịch sử tháng gộp lần trừ mỗi worker mỗi ngày (#072).
  - Câu SQL lấy dòng cộng là `kind <> 'usage'`, và schema phản hồi chỉ nhận `kind` `trial | adjustment`.
- **Email** đi qua `@dw/mail` (`Mailer`, mẫu trong `packages/mail/src/templates`). `apps/api/src/credit/notifier.ts` đọc người nhận theo vai trò trong công ty (RLS).
- **Dọn dữ liệu hằng đêm** (`apps/runner`, #203) chưa xoá `Task` / `CostEntry`; quyết định để dành cho change 13 / 16.
- **Bản vẽ** `credit.html` và `platform-admin.html` chưa có màn nạp tiền ("SẮP CÓ"), nên change này chỉ làm API (proposal).

## Goals / Non-Goals

**Goals:**
- Một lần nạp cộng credit **đúng một lần** dù bấm lại, chạy song song hay gửi lại yêu cầu.
- Mã chuyển khoản và VietQR dùng được ngay với ứng dụng ngân hàng Việt Nam, không thêm thư viện.
- Sao kê tháng dựng lại được từ sổ cho mọi tháng cũ.
- Bước xác nhận tay sau này thay được bằng webhook cổng thanh toán mà không đổi bảng hay luồng cộng credit.
- Mỗi lần nạp có đủ dữ liệu để lập hoá đơn điện tử đúng ngày tiền về (D12), và không thu thêm dữ liệu cá nhân ngoài phần kế toán cần (D13).

**Non-Goals:**
- Màn hình (change 16b), kể cả vẽ ảnh mã QR.
- Đối soát tự động với sao kê ngân hàng hay cổng thanh toán (sau MVP, #023).
- Xuất hoá đơn điện tử (phần mềm bên ngoài, FR-13-06), hoàn tiền (#026). Change này chỉ giữ đủ dữ liệu để lập hoá đơn (D12).
- Biên nhận qua app chat (theo #101, để sau).

## Decisions

### D1. Bảng `credit_top_ups`

Bảng nghiệp vụ, có `company_id NOT NULL` và RLS `ENABLE + FORCE` như các bảng khác. Các cột:

- **Định danh và số tiền:**
  - `id`
  - `company_id`
  - `code` (text, UNIQUE toàn bảng)
  - `requested_vnd` (bigint). CHECK 100.000–100.000.000 và chia hết cho 1.000 **chỉ khi Owner tạo**; lần nạp platform admin tạo hộ có `requested_vnd = received_vnd`, CHECK 1–100.000.000 (D14).
  - `received_vnd` (bigint, NULL cho tới khi xác nhận, CHECK 1–100.000.000)
- **Trạng thái:**
  - `status`: enum `pending | confirmed | cancelled`.
  - `created_by_member_id` hoặc `created_by_admin_id` (đúng một trong hai, CHECK; D14), `created_at`. Chỉ lưu id, không chép email (D13).
  - `idempotency_key`, UNIQUE theo công ty.
- **Xác nhận:**
  - `received_on` (date, ngày tiền về theo sao kê ngân hàng, giờ Việt Nam; D12).
  - `confirmed_at`, `confirmed_by_admin_id`.
  - `confirm_source`: `manual`, sau này thêm `gateway` (D6).
  - `confirm_note`: ghi chú đối soát, ≤ 200 ký tự.
  - `credit_transaction_id`: UNIQUE.
- **Huỷ:**
  - `cancelled_at`.
  - `cancelled_by_member_id` hoặc `cancelled_by_admin_id` (đúng một trong hai, CHECK).
  - `cancel_reason`: bắt buộc khi platform admin huỷ.
- **Người mua (chụp lúc tạo, D12):** `buyer_kind` (`organization | individual`), `buyer_name`, `buyer_tax_code` (NULL được với `individual`), `buyer_address`, `buyer_invoice_email`. Chỉ có cột chữ và số, không có file hay ảnh giấy tờ.
- **Hoá đơn:** `invoice_number` (1–50 ký tự), `invoice_recorded_at`.

CHECK theo trạng thái:
- `pending`: không có cột xác nhận / huỷ / hoá đơn.
- `confirmed`: có `received_vnd`, `received_on`, `confirmed_at` và `credit_transaction_id`.
- Mọi trạng thái: có `buyer_kind`, `buyer_name`, `buyer_address`, `buyer_invoice_email`; `organization` thì có `buyer_tax_code`.
- `cancelled`: có `cancelled_at`, không có số hoá đơn.

Index `(company_id, created_at)` cho lịch sử. Index một phần `(created_at) WHERE status = 'pending'` cho danh sách chờ, và `(received_on) WHERE status = 'confirmed' AND invoice_number IS NULL` cho danh sách "chưa có số hoá đơn" của platform admin.

Quyền DB: ứng dụng có `SELECT, INSERT, UPDATE`, không có `DELETE`. Chỉ đổi được trạng thái và các cột xác nhận / huỷ / hoá đơn. Ràng buộc "không quay lại `pending`, không rời `confirmed`" nằm ở trigger `BEFORE UPDATE`, để một câu `UPDATE` sai cũng không đổi được lần nạp đã xác nhận (lớp chặn thứ hai sau code).

Phương án đã cân nhắc: chỉ dùng `credit_transactions` (một dòng `pending` rồi thêm dòng cộng). Bỏ vì sổ giao dịch chỉ thêm và mỗi dòng phải làm đổi số dư; lần nạp chờ hoặc huỷ không làm đổi số dư.

### D2. Mã chuyển khoản

- Định dạng: `DW` + 8 ký tự Crockford base32 (`0–9`, `A–Z` bỏ `I L O U`), lấy từ `crypto.randomBytes`, ví dụ `DW7KQ4M2XP`. Viết liền, không dấu cách hay dấu gạch, vì nhiều ngân hàng bỏ hoặc đổi ký tự đặc biệt trong nội dung chuyển khoản. 10 ký tự cũng nằm gọn trong giới hạn nội dung của mọi ngân hàng.
- 32⁸ ≈ 1,1 × 10¹² khả năng. Trùng (UNIQUE) thì sinh lại, tối đa 5 lần rồi báo lỗi.
- Không lấy từ tên công ty: tránh lộ khách trên sao kê ngân hàng, và tránh việc hai công ty tên giống nhau thành mã dễ nhầm.
- Khi đối soát, platform admin tìm mã không phân biệt hoa thường và bỏ qua dấu cách, vì ngân hàng có thể đổi chữ hoa thành thường hoặc chèn dấu cách.

Phương án đã cân nhắc: mã tăng dần (`DW000123`). Bỏ vì người ngoài đoán được số lần nạp và mã của lần nạp khác.

### D3. Chuỗi VietQR (chuẩn NAPAS / EMVCo), không thêm thư viện

Hàm thuần `vietQrPayload({bin, accountNumber, amountVnd, content})` trong `packages/billing` dựng chuỗi TLV (ID 2 ký tự, độ dài 2 ký tự, giá trị):

| ID | Giá trị |
|---|---|
| `00` | `01` (phiên bản) |
| `01` | `12` (QR động: có số tiền, dùng một lần) |
| `38` | Thông tin tài khoản nhận (bảng con bên dưới) |
| `53` | `704` (VNĐ) |
| `54` | Số tiền, số nguyên không dấu phân cách |
| `58` | `VN` |
| `62` | Thông tin thêm; trong đó `08` = mã chuyển khoản |
| `63` | CRC-16/CCITT-FALSE (đa thức `0x1021`, giá trị đầu `0xFFFF`) của toàn chuỗi tính cả `6304`, ghi 4 ký tự hex in hoa |

Trường `38` gồm:
- `00` = `A000000727` (mã NAPAS).
- `01` = bảng con:
  - `00` = BIN ngân hàng.
  - `01` = số tài khoản.
- `02` = `QRIBFTTA` (chuyển khoản tới tài khoản).

CRC và TLV khoảng 60 dòng code. Unit test kiểm theo chuỗi mẫu đã biết và theo cách đọc ngược.

API trả **chuỗi** VietQR, không trả ảnh. Vẽ ảnh QR là việc của 16b. Hướng chọn ảnh QR (thêm thư viện vẽ QR, hay tự viết) là câu hỏi của PR propose 16b, vì danh sách thư viện hiện chưa có thư viện QR (#099 đã tránh).

Phương án đã cân nhắc: dùng ảnh của dịch vụ VietQR công cộng (`img.vietqr.io`). Bỏ vì gửi số tài khoản, số tiền và mã nạp cho bên thứ ba ngoài danh sách, và trang nạp tiền sẽ phụ thuộc dịch vụ đó.

### D4. Cấu hình tài khoản nhận tiền

Ba biến môi trường mới:
- `TOPUP_BANK_BIN`: 6 chữ số.
- `TOPUP_ACCOUNT_NUMBER`: 6–19 chữ số.
- `TOPUP_ACCOUNT_NAME`: chữ in hoa không dấu, ≤ 50 ký tự.

Tên ngân hàng hiển thị lấy từ bảng BIN nhỏ của các ngân hàng phổ biến trong `packages/billing`; BIN lạ thì hiện BIN.

Ba biến được kiểm lúc khởi động: thiếu cả ba thì tắt nạp tiền (API 503 `TOPUP_NOT_CONFIGURED`); có một phần hoặc sai định dạng thì API không khởi động. Đây là cấu hình, không phải bí mật (số tài khoản in trên mọi VietQR), nên không mã hoá. Số tài khoản vẫn không ghi vào log hay nhật ký.

Phương án đã cân nhắc: lưu trong `platform_settings`, sửa trên màn quản trị. Để sau: đổi tài khoản nhận tiền hiếm khi xảy ra, và sửa được trên web thì thêm một đường tấn công (đổi tài khoản nhận tiền của cả platform). Một phiên quản trị bị chiếm cũng không đổi được biến môi trường.

### D5. Xác nhận: credit chỉ cộng một lần

Hàm `confirmTopUp(database, {topUpId, companyId, receivedVnd, receivedOn, note, source, actorAdminId})` chạy trong **một** transaction `withCompany`, theo thứ tự:

1. Khoá dòng tài khoản credit (`lockAccount`), rồi khoá dòng lần nạp (`SELECT … FOR UPDATE`). Thứ tự khoá luôn là tài khoản trước, lần nạp sau, giống mọi đường cộng / trừ khác, để không deadlock.
2. Xử lý theo trạng thái của lần nạp:
   - `confirmed` với cùng `received_vnd` (bỏ qua `received_on`): trả lại kết quả cũ (`replayed: true`), không ghi gì, không gửi email.
   - `confirmed` với số khác: `TopUpConflictError` (409).
   - `cancelled`: 409.
3. `pending`: ghi giao dịch credit, cập nhật tài khoản (`afterCredit`, `last_credit_vnd = received_vnd`), cập nhật lần nạp sang `confirmed` kèm `credit_transaction_id`, rồi chạy `onWritten` (nhật ký platform). Tất cả cùng commit.

Ba lớp chặn cộng hai lần:
- Khoá dòng (bước 1).
- `credit_transactions.top_up_id` UNIQUE.
- `idempotency_key = 'topup:<id>'` (đã UNIQUE theo công ty).

Hai yêu cầu song song: yêu cầu thứ hai chờ khoá, rồi thấy `confirmed` và trả lại kết quả cũ.

**Dạng giao dịch.** Lần nạp ghi `credit_transactions` với `kind = 'adjustment'`, `reason = 'bank_transfer'`, `note = 'Nạp tiền <mã>'`, `actor_admin_id`, cùng **cột mới `top_up_id`** (NULL được, UNIQUE, khoá ngoại `(company_id, top_up_id)`).

Phương án đã cân nhắc: thêm giá trị enum `top_up` cho `kind`. Bỏ vì không chạy được khi lùi bản:
- API của bản trước chỉ nhận `kind` `trial | adjustment` trong phản hồi lịch sử credit.
- Có dòng `top_up` thì lịch sử tháng đó trả 500 sau `deploy.sh --rollback` (vi phạm luật migration chỉ thêm).

Với `adjustment` + `bank_transfer`:
- Bản cũ hiện đúng một dòng "Đã nhận chuyển khoản". Bản mới đọc thêm `top_up_id` để kèm mã nạp và số hoá đơn.
- Cách hiện này khớp bản vẽ `credit.html` ("Cộng credit · Chuyển khoản … đội hỗ trợ xác nhận").

CHECK `credit_transactions_adjustment_shape` đã đòi `reason` và `note` khác NULL nên vẫn thoả.

**Email biên nhận** gửi **sau khi commit**. Lỗi gửi chỉ ghi log, không có địa chỉ email. Không có hàng đợi gửi lại: biên nhận không làm đổi tiền, và 16b sẽ hiện lần nạp trên web.

### D6. Đường lên cổng thanh toán sau MVP

- `confirmTopUp` nhận `source: 'manual' | 'gateway'`. MVP chỉ có route quản trị gọi với `manual`.
- Sau MVP, route webhook của cổng (PayOS / VNPay / MoMo) làm theo các bước:
  1. Kiểm chữ ký.
  2. Tìm lần nạp theo `code` trong nội dung, hoặc theo mã đơn của cổng.
  3. Gọi cùng hàm với `source: 'gateway'` và `actorAdminId: null`.
- Khi đó chỉ thêm giá trị enum `gateway` và cột mã giao dịch của cổng; luồng cộng credit, chống lặp, biên nhận và sao kê giữ nguyên.
- Webhook gửi lặp lại thì rơi vào nhánh "đã xác nhận cùng số tiền", trả lại kết quả cũ.

### D7. Huỷ

- **Owner** huỷ qua `POST /api/credit/top-ups/:id/cancel`. Chỉ huỷ lần nạp `pending`. Lần nạp đã huỷ thì trả lại lần nạp đó (200); đã xác nhận thì 409.
- **Platform admin** huỷ qua `POST /api/platform/top-ups/:id/cancel {reason}` với cùng luật, `reason` bắt buộc.
- Cả hai khoá dòng lần nạp. Huỷ và xác nhận chạy cùng lúc thì một bên thắng; bên sau nhận 409.
- **Không tự huỷ theo thời gian** trong MVP. Danh sách chờ của platform admin xếp cũ nhất lên đầu và hiện tuổi của lần nạp. Owner có tối đa 3 lần nạp chờ (spec), nên lần nạp bỏ dở không tích lại mãi. Lý do không tự huỷ: khách chuyển khoản muộn vẫn phải tìm được mã. Tự huỷ sau N ngày cần thêm job, và cần chốt N cùng cách xử lý tiền về sau khi đã huỷ.

### D8. API

**Phía công ty** (session + `companyContext`):

| Route | Quyền | Mô tả |
|---|---|---|
| `GET /api/credit/billing-profile` | `credit.topup` (Owner) | Thông tin xuất hoá đơn của công ty, hoặc `null` (D12) |
| `PUT /api/credit/billing-profile` | `credit.topup` | `{buyerKind, buyerName, taxCode?, address, invoiceEmail}` |
| `POST /api/credit/top-ups` | `credit.topup` (Owner) | `{amountVnd}` + header `Idempotency-Key` → 201 lần nạp + `payment {bankName, bin, accountNumber, accountName, amountVnd, content, vietQr}` |
| `GET /api/credit/top-ups?status=` | `credit.view` | Danh sách lần nạp của công ty, mới nhất trước, tối đa 100, kèm `receivedOn` và số hoá đơn. Không kèm thông tin người mua đã chụp (Admin không xem được, D13) |
| `GET /api/credit/top-ups/:id` | `credit.view` | Chi tiết; lần nạp chờ kèm `payment` để hiện lại QR |
| `POST /api/credit/top-ups/:id/cancel` | `credit.topup` | Owner huỷ |
| `GET /api/credit/statements/:month` | `credit.view` | CSV `YYYY-MM` (D9) |

**Phía platform** (`platformGuard`, 404 với người khác):

| Route | Mô tả |
|---|---|
| `GET /api/platform/top-ups?status=&q=` | `status` là `pending`, `confirmed`, `cancelled` hoặc `needs_invoice`. Đọc qua hàm `app.platform_top_ups(status, q)` (`SECURITY DEFINER`, chỉ các cột spec cho phép; email người tạo nối lúc đọc, chỉ khi thành viên đó còn hoạt động) |
| `POST /api/platform/top-ups/:id/confirm` | `{receivedVnd, receivedOn, note?}` |
| `POST /api/platform/top-ups/:id/cancel` | `{reason}` |
| `PUT /api/platform/top-ups/:id/invoice` | `{invoiceNumber}` |
| `PUT /api/platform/top-ups/:id/received-on` | `{receivedOn}`; chỉ khi `confirmed` và chưa có số hoá đơn, không thì 409 `TOPUP_STATE` |
| `POST /api/platform/companies/:id/top-ups` | Tạo hộ và xác nhận luôn (D14): `{receivedVnd, receivedOn, note}` + header `Idempotency-Key` |

Route platform tìm `company_id` của lần nạp qua hàm `app.platform_top_up_company(id)`, rồi làm mọi việc trong `withCompany` của công ty đó (RLS vẫn chặn). Id không có → 404.

**Quyền và kiểm tra:**
- Quyền mới `credit.topup = { owner: 'all' }` trong `packages/core/src/access/permissions.ts`. Trưởng phòng / Nhân viên bị chặn bởi guard có sẵn (403 + `AuditEvent`).
- Kiểm email đã xác minh (#033) ở route tạo, dùng cùng cách với route mời người.
- Ghi chú đối soát và lý do huỷ dùng lại luật "không có dãy từ 9 chữ số" của điều chỉnh tay (#103).
- Mã lỗi mới: `BILLING_PROFILE_REQUIRED` (409, chưa khai thông tin xuất hoá đơn), `TOPUP_NOT_CONFIGURED` (503), `EMAIL_NOT_VERIFIED` (403, mã đã có), `TOPUP_PENDING_LIMIT` (409), `TOPUP_STATE` (409, lần nạp không ở trạng thái cho phép), `TOPUP_AMOUNT_MISMATCH` (409, xác nhận lại với số khác).

### D9. Sao kê tháng

**Định dạng.** File CSV UTF-8 có BOM (để Excel trên Windows đọc đúng tiếng Việt), phân cách dấu phẩy, số tiền là số nguyên không dấu phân cách nghìn. Tên file: `sao-ke-credit-YYYY-MM.csv`. Header `Content-Disposition: attachment`.

**Nội dung:**
1. Dòng đầu: tên công ty, tháng, thời điểm xuất (giờ Việt Nam).
2. Bảng cột `Ngày, Loại, Diễn giải, Mã nạp, Số hoá đơn, Số tiền, Số dư sau`.
   - Dòng "Số dư đầu kỳ" lấy `balance_after_vnd` của giao dịch cuối trước tháng, không có thì 0.
   - Dòng cộng (nạp tiền, dùng thử, điều chỉnh) liệt kê từng giao dịch.
   - Dòng trừ gộp mỗi worker mỗi ngày như lịch sử (#072). Lần gọi không gắn worker gộp thành "Chi phí chung" (#263, #280). "Số dư sau" của dòng gộp là số dư sau giao dịch cuối của nhóm.
   - **Thứ tự**: mọi dòng xếp theo thời điểm; dòng gộp xếp theo lần trừ cuối của nhóm. Trong một ngày, nhóm của một worker **tách ra ở mỗi dòng cộng** (nạp tiền, điều chỉnh), nên không dòng cộng nào nằm giữa các lần trừ của một nhóm. Ví dụ trừ 9:00, nạp 10:00, trừ 11:00 thành ba dòng: trừ (9:00), nạp, trừ (11:00). Khác lịch sử trên web (#072, gộp nguyên ngày), vì sao kê có cột "Số dư sau" (0.2 #323).
   - Dòng "Số dư cuối kỳ".
3. Ba dòng tổng: tổng cộng, tổng trừ, số dư cuối = đầu kỳ + tổng cộng + tổng trừ. Đây là bất biến được test.

**Tên worker** lấy theo tên hiện tại. Worker đã xoá thì dùng câu "Nhân viên số đã xoá".

**Chống chèn công thức.** Ô bắt đầu bằng `=`, `+`, `-`, `@`, tab hoặc CR được thêm tiền tố `'`. Số tiền là cột số nên không bị ảnh hưởng. Tên worker, lý do, ghi chú đều có thể do người dùng hoặc platform admin gõ.

**Kích thước.** Dựng toàn bộ trong bộ nhớ. Một tháng gộp theo ngày có tối đa khoảng 31 × số worker dòng; dòng cộng ít. Không phân trang.

**Phương án đã cân nhắc:**
- PDF: cần thư viện ngoài danh sách. Owner gửi kế toán thì CSV / Excel tiện hơn.
- Sao kê từng lần gọi: quá dài, và đã có API `usage` theo ngày.

### D10. Giữ sổ credit

- Hàm dọn dữ liệu hằng đêm (#203) **không** xoá `credit_transactions`, `cost_entries` và `credit_top_ups`.
- `Task` vẫn giữ như hiện nay; chỉ nội dung tin nhắn bị xoá sau 90 ngày.
- Sao kê chỉ cần số tiền, thời điểm, worker và mã nạp, nên không phụ thuộc nội dung tin nhắn.
- Giữ tối thiểu 10 năm: Luật Kế toán (văn bản hợp nhất 25/VBHN-VPQH năm 2025) đòi lưu chứng từ dùng ghi sổ kế toán ít nhất 10 năm. Việc xoá thật để sau MVP.
- Giữ dù người tạo hay Owner yêu cầu xoá dữ liệu: Luật 91/2025/QH15 Điều 14.2 cho phép không xoá dữ liệu xử lý theo Điều 19 (thực hiện thoả thuận, nghĩa vụ luật khác quy định); Điều 14.5 đòi báo lý do cho người yêu cầu (D13).

Change này không đổi code dọn dữ liệu. Chỉ thêm spec và một test tích hợp xác nhận rằng chạy hàm dọn không làm mất dòng nào của ba bảng.

### D11. Biên nhận

- Mẫu email `topUpReceiptTemplate` trong `packages/mail`, tiếng Việt, cùng giọng với email credit sắp hết.
- Nội dung:
  - Tên công ty, mã nạp, số tiền thực nhận, thời điểm xác nhận, số dư sau.
  - Khi số tiền thực nhận khác yêu cầu, thêm câu "Số tiền chuyển khác số tiền yêu cầu (…đ); credit cộng theo số thực nhận."
  - Câu "Hoá đơn điện tử sẽ được gửi riêng."
  - Link `/credit`.
- Người nhận: mọi Owner đang hoạt động, đọc trong RLS của công ty như `notifier.ts`.
- Biên nhận gửi cho Owner, không gửi tới email nhận hoá đơn: hoá đơn điện tử do phần mềm hoá đơn bên ngoài gửi tới email đó.

### D12. Thông tin xuất hoá đơn và ngày nhận tiền

Theo các bản tóm tắt Nghị định 254/2026/NĐ-CP (thay Nghị định 123/2020 và 70/2025 từ 1/7/2026), dịch vụ thu tiền trước thì lập hoá đơn tại thời điểm thu tiền (Điều 9 khoản 2), và hoá đơn phải ghi thông tin người mua; thiếu thì ghi "Bán cho người tiêu dùng". Chưa đối chiếu văn bản gốc. Kế toán xác nhận credit nạp trước lập hoá đơn **theo lần nạp**, tại thời điểm thu tiền (0.2 #317).

- **Bảng `company_billing_profiles`**: một dòng mỗi công ty (`company_id` là khoá chính, RLS `ENABLE + FORCE`), cùng các cột người mua như D1 và `updated_at`, `updated_by_member_id`.
  - Mã số thuế: `^\d{10}(-\d{3})?$` hoặc `^\d{12}$` (số định danh cá nhân dùng làm mã số thuế cá nhân). Bắt buộc với `organization`.
  - Chỉ Owner đọc / sửa (`credit.topup`). Sửa ghi `AuditEvent` với tên trường đã đổi, không có giá trị.
- **Chụp lại khi tạo lần nạp**: `createTopUp` đọc profile trong cùng transaction và chép vào các cột `buyer_*`. Chưa có profile → 409 `BILLING_PROFILE_REQUIRED`. Sửa profile sau đó không đổi lần nạp cũ, vì hoá đơn của lần nạp đó lập theo thông tin lúc mua.
- **Ngày nhận tiền**: platform admin nhập `receivedOn` theo sao kê ngân hàng khi xác nhận. Không trước ngày tạo lần nạp, không sau hôm nay (giờ Việt Nam). Tiền về hôm trước, sáng hôm sau mới xác nhận thì hoá đơn vẫn lập theo ngày tiền về.
- **Danh sách "chưa có số hoá đơn"** (`status=needs_invoice`): lần nạp đã xác nhận chưa có số hoá đơn, ngày nhận tiền cũ nhất lên đầu, kèm thông tin người mua, để platform admin không sót hoá đơn nào.

Phương án đã cân nhắc:
- Lấy thông tin người mua từ tên công ty hiện có: không đủ (thiếu mã số thuế, địa chỉ), và tên hiển thị không phải tên pháp lý.
- Cho tạo lần nạp khi chưa có profile rồi hỏi sau: dễ đến lúc lập hoá đơn mới thiếu thông tin, quá hạn lập hoá đơn.

### D13. Dữ liệu cá nhân

Platform là **bên kiểm soát** với dữ liệu thanh toán và tài khoản của change này (tự quyết mục đích và cách xử lý), khác với nội dung khách gửi worker (0.4).

| Dữ liệu | Có thể là dữ liệu cá nhân vì | Căn cứ xử lý (Luật 91/2025/QH15) | Ai xem | Giữ |
|---|---|---|---|---|
| Id người tạo, người huỷ lần nạp | gắn với một người | Điều 19.1.d (thực hiện thoả thuận) | Owner, Admin của công ty; platform admin | Như sổ (D10) |
| Email người tạo trên danh sách platform | email cá nhân | Điều 19.1.d | Platform admin | Không lưu; đọc lúc xem, người đã rời thì không hiện |
| Thông tin xuất hoá đơn khi người mua là cá nhân / hộ kinh doanh (họ tên, mã số thuế hoặc số định danh, địa chỉ, email) | dữ liệu cơ bản (NĐ 356/2025 Điều 3) | Điều 19.1.d và đ (nghĩa vụ hoá đơn, kế toán) | Owner; platform admin | Profile: tới khi Owner sửa. Bản chụp trên lần nạp: như sổ (D10) |
| Ghi chú đối soát, lý do huỷ | có thể lỡ chứa số tài khoản người chuyển | Điều 19.1.d | Platform admin; lý do huỷ cả Owner, Admin | Như sổ |

Luật để không thu thêm:
- Không lưu số tài khoản hay tên người chuyển, không nhận ảnh CCCD hay ảnh sao kê. Ảnh CCCD và lịch sử giao dịch tài khoản ngân hàng là dữ liệu nhạy cảm (NĐ 356/2025 Điều 4.1 điểm i, k). Platform đã không dựa vào quyền miễn đánh giá tác động (0.2 #319), nhưng vẫn không thu những thứ này vì không cần, và lộ ra thì phải báo cơ quan và từng chủ thể trong 72 giờ (0.2 #320).
- Ghi chú và lý do huỷ chặn dãy từ 9 chữ số (#103). Quy trình đối soát: platform admin **không dán nội dung sao kê ngân hàng** vào ghi chú, chỉ ghi điều cần (ví dụ "chuyển thiếu 500.000đ").
- Log và nhật ký không chứa mã số thuế, địa chỉ, email nhận hoá đơn, số tài khoản hay ghi chú (NFR-03).
- Gỡ thành viên hay xoá tài khoản người dùng không xoá lần nạp: `created_by_member_id` giữ id, danh sách platform không hiện email nữa. Người yêu cầu xoá được trả lời bằng lý do giữ (Luật 91 Điều 14.5); câu trả lời này nằm ở quy trình hỗ trợ, change này không thêm API.

Cơ chế giám sát của Điều 19.2, hồ sơ đánh giá tác động và quy trình sự cố 72 giờ là việc của cả platform, đã chốt ở 0.2 #319, #320. Change này góp phần của nó: quyền theo vai trò (Owner / platform admin), nhật ký mọi thao tác, và dữ liệu tối thiểu. Hồ sơ đánh giá tác động liệt kê bảng trên.

### D14. Lần nạp platform admin tạo hộ (0.2 #321)

Tiền về sai mã, thiếu mã hoặc vào lần nạp đã huỷ vẫn phải có hoá đơn đúng người mua và đúng ngày. Vì vậy nó đi qua lần nạp, không qua điều chỉnh tay.

- `createAdminTopUp(database, {companyId, receivedVnd, receivedOn, note, idempotencyKey, actorAdminId})` chạy trong **một** transaction `withCompany`:
  1. Khoá tài khoản credit.
  2. Đọc thông tin xuất hoá đơn; không có → `BILLING_PROFILE_REQUIRED` (409).
  3. Chèn lần nạp `pending` với `created_by_admin_id`, `requested_vnd = receivedVnd`, mã mới, `buyer_*` chụp lại.
  4. Gọi phần thân của `confirmTopUp` (đã giữ khoá tài khoản) để cộng credit, rồi `onWritten` ghi một dòng nhật ký "tạo hộ và xác nhận".
- Không tính vào giới hạn 3 lần chờ (không bao giờ ở `pending` sau commit). Khoá chống lặp UNIQUE theo công ty như lần nạp Owner tạo.
- Biên nhận gửi Owner như mọi lần xác nhận. Danh sách platform hiện người tạo là "Platform admin".
- Công ty không có → 404.

**Điều chỉnh tay không nhận `reason = bank_transfer` cho giao dịch mới** (delta `platform-admin`):
- Kiểm ở route `POST /api/platform/companies/:id/credit` (schema Zod bỏ `bank_transfer` khỏi đầu vào) và trong `adjustCredit`. Dòng cũ giữ nguyên và vẫn hiện; schema phản hồi lịch sử vẫn nhận `bank_transfer`.
- Không thêm CHECK ở DB trong change này: bản trước (rollback) vẫn cho chọn lý do này, một CHECK mới sẽ làm nó lỗi 500. CHECK `reason <> 'bank_transfer' OR top_up_id IS NOT NULL` (`NOT VALID`) để change sau.
- `apps/web`: bỏ lựa chọn "Đã nhận chuyển khoản" khỏi hộp điều chỉnh tay (`adjust-dialog.tsx`) và sửa e2e `credit.spec.ts`, để màn hiện có không gửi giá trị API từ chối. Đây là thay đổi web duy nhất của change 16.

**Sửa ngày nhận tiền** (`PUT /api/platform/top-ups/:id/received-on`): khoá dòng lần nạp; chỉ khi `confirmed` và `invoice_number IS NULL`; cùng giới hạn ngày như lúc xác nhận; ghi nhật ký cấp platform. Đã có số hoá đơn thì không sửa được, vì hoá đơn đã lập theo ngày cũ.

## Risks / Trade-offs

- [Khách chuyển sai nội dung hoặc chuyển vào lần nạp đã huỷ] → Platform admin tìm theo số tiền và thời gian trên màn 16b, rồi xác nhận lần nạp đang chờ khớp của công ty, hoặc **tạo lần nạp hộ** (D14). Không dùng điều chỉnh tay (thiếu thông tin người mua và ngày nhận tiền, dễ sót hoá đơn). Không mở lại lần nạp đã huỷ, để giữ luật "huỷ là hết".
- [Platform admin xác nhận nhầm công ty] → Không có nút "huỷ xác nhận". Sửa bằng điều chỉnh trừ tay có lý do, và cả hai dòng đều nằm trong sổ và nhật ký. Màn 16b nên hiện tên công ty và số tiền trong hộp xác nhận (ghi vào ghi chú cho 16b).
- [Chưa chốt pháp nhân / điều khoản bán lại (0.4); chưa nộp hồ sơ đánh giá tác động và chưa có runbook sự cố (0.2 #319, #320)] → Không chặn code, vì số hoá đơn ghi tay và tài khoản nhận cấu hình bằng biến môi trường. Không bật trên production (biến môi trường để trống → 503) cho tới khi xong các việc này. Issue #17 giữ nhãn bị chặn cho tới lúc đó.
- [Một số ngân hàng không đọc trường `62/08` của VietQR] → Mã nạp vẫn hiện thành chữ để khách gõ tay. Đối soát tìm mã không phân biệt hoa thường và bỏ qua dấu cách (D2).
- [Số tài khoản nằm trong phản hồi API cho Owner] → Đó là thông tin để chuyển khoản, chỉ Owner (quyền `credit.topup`) và Admin xem lần nạp chờ mới thấy. Không có trong log hay nhật ký.

## Migration Plan

1. Migration chỉ thêm, theo thứ tự:
   - Enum `credit_top_up_status`, `credit_top_up_confirm_source`.
   - Bảng `company_billing_profiles` cùng RLS và quyền.
   - Bảng `credit_top_ups` cùng RLS, quyền và trigger.
   - Cột `credit_transactions.top_up_id` (NULL được) kèm UNIQUE và khoá ngoại.
   - Hàm `app.platform_top_ups`, `app.platform_top_up_company`.
2. Không backfill: các lần "Đã nhận chuyển khoản" cũ là điều chỉnh tay và giữ nguyên.
3. Biến môi trường `TOPUP_*` để trống ở staging / production cho tới khi chốt câu hỏi 0.4. API vẫn chạy, chỉ nạp tiền trả 503.
4. Lùi bản (`deploy.sh --rollback`): bản trước không biết bảng và cột mới, và vẫn đọc đúng lịch sử, vì lần nạp đã xác nhận là `adjustment` (D5).

## Open Questions

- Danh sách BIN → tên ngân hàng ban đầu (D4). Chỉ ảnh hưởng chữ hiển thị; BIN lạ vẫn chạy.
- Hướng vẽ ảnh QR ở 16b (thư viện hay tự viết). Quyết ở PR propose 16b, không đổi API của change này.

