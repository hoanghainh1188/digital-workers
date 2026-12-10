# Proposal

## Why

Credit hiện chỉ được cộng tay trên màn quản trị platform (change 4). Owner muốn nạp thêm thì phải nhắn đội hỗ trợ, nên chưa thu tiền thật được: thiếu bước cuối của MVP (FR-13-03, FR-13-05, FR-13-06, FR-13-07; 0.2 #023). Change này thêm phần API và job cho luồng nạp tiền bằng chuyển khoản VietQR, xác nhận tay, biên nhận và sao kê tháng. Màn hình làm ở change 16b, sau khi vẽ xong `credit.html` và `platform-admin.html` (hai bản vẽ hiện vẫn để "SẮP CÓ").

## What Changes

- **Owner tạo một lần nạp (`TopUp`)** với số tiền tự chọn. Hệ thống sinh mã chuyển khoản duy nhất và chuỗi VietQR theo chuẩn NAPAS (EMVCo), kèm tên ngân hàng, số tài khoản, tên chủ tài khoản và số tiền. Owner phải đã xác minh email (#033). Owner huỷ được lần nạp của công ty mình khi còn chờ.
- **Owner khai thông tin xuất hoá đơn** (tên người mua, mã số thuế, địa chỉ, email nhận hoá đơn). Chưa khai thì chưa tạo được lần nạp. Mỗi lần nạp chụp lại thông tin này để lập hoá đơn đúng người mua (Nghị định 254/2026/NĐ-CP).
- **Platform admin xem các lần nạp đang chờ** và xác nhận với số tiền thực nhận và **ngày tiền về** theo sao kê ngân hàng (ngày lập hoá đơn), hoặc huỷ kèm lý do. Xác nhận cộng credit đúng một lần, kể cả khi bấm hai lần hoặc hai người xác nhận cùng lúc. Lần nạp đã huỷ thì không xác nhận được nữa.
- **Biên nhận qua email** gửi cho mọi Owner đang hoạt động khi lần nạp được xác nhận. Biên nhận qua app chat để sau, như #101.
- **Tiền về sai mã hoặc vào lần nạp đã huỷ**: platform admin tạo lần nạp hộ công ty và xác nhận luôn (0.2 #321), để vẫn có thông tin người mua, ngày nhận tiền và nằm trong danh sách chờ xuất hoá đơn. **BREAKING (nhỏ)**: điều chỉnh credit tay không còn nhận lý do "Đã nhận chuyển khoản" cho giao dịch mới; dòng cũ vẫn hiện. Platform admin sửa được ngày nhận tiền khi chưa có số hoá đơn.
- **Ghi số hoá đơn điện tử** (xuất ở phần mềm bên ngoài) vào lần nạp đã xác nhận. Mỗi lần ghi hay sửa đều vào nhật ký cấp platform. Platform admin lọc được các lần nạp "đã xác nhận, chưa có số hoá đơn" để không sót.
- **Dữ liệu cá nhân thu tối thiểu** (Luật 91/2025/QH15, Nghị định 356/2025/NĐ-CP): không lưu số tài khoản người chuyển, ảnh giấy tờ hay sao kê ngân hàng; email người tạo đọc lúc xem, không chép; thông tin người mua không vào log hay nhật ký; gỡ thành viên không xoá sổ.
- **Owner và Admin xem lịch sử lần nạp** và tải **sao kê tháng** dạng CSV: số dư đầu kỳ, từng dòng cộng, các dòng trừ gộp mỗi worker mỗi ngày, số dư cuối kỳ, mã nạp và số hoá đơn.
- **Thêm quyền `credit.topup`**, chỉ Owner có. Admin chỉ xem; Trưởng phòng và Nhân viên gọi các API này nhận 403.
- **Đường lên cổng thanh toán tự động sau MVP:** mọi cách xác nhận đi qua cùng một hàm của `packages/billing`. Sau này webhook của cổng thanh toán gọi hàm đó thay cho bước xác nhận tay.

## Capabilities

### New Capabilities
- `credit-topup`: lần nạp credit bằng chuyển khoản — thông tin xuất hoá đơn, tạo kèm mã chuyển khoản và VietQR, huỷ, xác nhận một lần kèm ngày nhận tiền, biên nhận, số hoá đơn, lịch sử nạp, quyền và dữ liệu cá nhân.

### Modified Capabilities
- `credit-ledger`: thêm requirement sao kê tháng, nội dung sao kê, thứ tự dòng trong sao kê, và giữ sổ credit (giao dịch, chi phí, lần nạp) không xoá theo hạn lưu; sửa "Lịch sử credit" (dòng nạp tiền có mã và số hoá đơn; dòng "Đã nhận chuyển khoản" cũ vẫn hiện).
- `platform-admin`: sửa "Điều chỉnh credit tay" — bỏ lý do "đã nhận chuyển khoản" cho giao dịch mới.

## Impact

- `packages/db`: bảng `company_billing_profiles` và `credit_top_ups` (`company_id` + RLS), cột `top_up_id` trong `credit_transactions`, quyền DB, migration chỉ thêm.
- `packages/billing`: tạo / huỷ / xác nhận lần nạp, sinh mã và chuỗi VietQR (không thêm thư viện), dựng sao kê.
- `packages/core`: quyền `credit.topup`.
- `packages/mail`: mẫu email biên nhận.
- `apps/api`: route `/api/credit/billing-profile`, `/api/credit/top-ups*` và `/api/credit/statements/:month`, route `/api/platform/top-ups*`, cấu hình tài khoản nhận tiền qua biến môi trường.
- `apps/web`: chỉ bỏ lựa chọn "Đã nhận chuyển khoản" khỏi hộp điều chỉnh tay hiện có; màn nạp tiền làm ở change 16b.
- Không thêm thư viện.
- **Chưa apply được** khi issue #17 còn bị chặn: cần chốt pháp nhân nhận tiền / xuất hoá đơn và kiểm tra điều khoản bán lại của Anthropic / OpenAI (0.4). Trước khi bật trên production còn cần hồ sơ đánh giá tác động xử lý dữ liệu cá nhân và runbook sự cố 72 giờ (0.2 #319, #320).
