# Proposal

## Why

Credit hiện chỉ được cộng tay trên màn quản trị platform (change 4). Owner muốn nạp thêm thì phải nhắn đội hỗ trợ, nên chưa thu tiền thật được: thiếu bước cuối của MVP (FR-13-03, FR-13-05, FR-13-06, FR-13-07; 0.2 #023). Change này thêm phần API và job cho luồng nạp tiền bằng chuyển khoản VietQR, xác nhận tay, biên nhận và sao kê tháng. Màn hình làm ở change 16b, sau khi vẽ xong `credit.html` và `platform-admin.html` (hai bản vẽ hiện vẫn để "SẮP CÓ").

## What Changes

- **Owner tạo một lần nạp (`TopUp`)** với số tiền tự chọn. Hệ thống sinh mã chuyển khoản duy nhất và chuỗi VietQR theo chuẩn NAPAS (EMVCo), kèm tên ngân hàng, số tài khoản, tên chủ tài khoản và số tiền. Owner phải đã xác minh email (#033). Owner huỷ được lần nạp của công ty mình khi còn chờ.
- **Platform admin xem các lần nạp đang chờ** và xác nhận với số tiền thực nhận, hoặc huỷ kèm lý do. Xác nhận cộng credit đúng một lần, kể cả khi bấm hai lần hoặc hai người xác nhận cùng lúc. Lần nạp đã huỷ thì không xác nhận được nữa.
- **Biên nhận qua email** gửi cho mọi Owner đang hoạt động khi lần nạp được xác nhận. Biên nhận qua app chat để sau, như #101.
- **Ghi số hoá đơn điện tử** (xuất ở phần mềm bên ngoài) vào lần nạp đã xác nhận. Mỗi lần ghi hay sửa đều vào nhật ký cấp platform.
- **Owner và Admin xem lịch sử lần nạp** và tải **sao kê tháng** dạng CSV: số dư đầu kỳ, từng dòng cộng, các dòng trừ gộp mỗi worker mỗi ngày, số dư cuối kỳ, mã nạp và số hoá đơn.
- **Thêm quyền `credit.topup`**, chỉ Owner có. Admin chỉ xem; Trưởng phòng và Nhân viên gọi các API này nhận 403.
- **Đường lên cổng thanh toán tự động sau MVP:** mọi cách xác nhận đi qua cùng một hàm của `packages/billing`. Sau này webhook của cổng thanh toán gọi hàm đó thay cho bước xác nhận tay.

## Capabilities

### New Capabilities
- `credit-topup`: lần nạp credit bằng chuyển khoản — tạo kèm mã chuyển khoản và VietQR, huỷ, xác nhận một lần, biên nhận, số hoá đơn, lịch sử nạp và quyền.

### Modified Capabilities
- `credit-ledger`: thêm requirement sao kê tháng, nội dung sao kê, và giữ sổ credit (giao dịch, chi phí, lần nạp) không xoá theo hạn lưu.

## Impact

- `packages/db`: bảng `credit_top_ups` (`company_id` + RLS), cột `top_up_id` trong `credit_transactions`, quyền DB, migration chỉ thêm.
- `packages/billing`: tạo / huỷ / xác nhận lần nạp, sinh mã và chuỗi VietQR (không thêm thư viện), dựng sao kê.
- `packages/core`: quyền `credit.topup`.
- `packages/mail`: mẫu email biên nhận.
- `apps/api`: route `/api/credit/top-ups*` và `/api/credit/statements/:month`, route `/api/platform/top-ups*`, cấu hình tài khoản nhận tiền qua biến môi trường.
- Chưa có thay đổi ở `apps/web`; màn hình làm ở change 16b.
- Không thêm thư viện.
- **Chưa apply được** khi issue #17 còn bị chặn: cần chốt pháp nhân nhận tiền / xuất hoá đơn và kiểm tra điều khoản bán lại của Anthropic / OpenAI (0.4).
