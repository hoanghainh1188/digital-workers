# Proposal

## Why

Bấm đăng xuất mà máy chủ từ chối (ví dụ 403 `Invalid origin` của Better Auth), app vẫn báo "Chưa đăng xuất được. Kiểm tra mạng rồi thử lại." Mạng không có vấn đề gì nên người dùng thử lại mãi mà không được (issue #73).

Khi rà các luồng tài khoản khác, tôi thấy hai kiểu lỗi cùng loại:
- **Báo sai nguyên nhân.** Trang Quên mật khẩu báo "kiểm tra mạng" cả khi máy chủ trả lỗi. Trang Xác minh email báo "link không hợp lệ" cả khi mất mạng; người dùng tưởng link hỏng nên đi xin link mới.
- **Báo đã đăng xuất trong khi phiên vẫn còn.** Nút đăng xuất ở khu quản trị platform, nút "Đăng nhập lại" ở khu đó và nút đăng xuất ở trang nhận lời mời đều bỏ qua lỗi rồi chuyển sang trang đăng nhập. Phiên trên máy chủ vẫn sống, trái với spec "Đăng xuất MUST huỷ phiên ở máy chủ". Với tài khoản quản trị platform, đây là lỗ hổng: người dùng tưởng đã thoát trên máy dùng chung.

## What Changes

- Mọi nút đăng xuất (khung công ty, khung quản trị platform, nút "Đăng nhập lại" của platform, trang nhận lời mời) dùng chung một cách xử lý:
  - chỉ rời trang khi máy chủ xác nhận đã huỷ phiên;
  - nếu không, ở lại trang và báo lỗi.
- Báo lỗi theo đúng nguyên nhân, chia ba loại:
  - **Lỗi mạng** (không có phản hồi): thông báo về mạng.
  - **Máy chủ từ chối** (4xx): thông báo mới. Câu này không nhắc tới mạng, khuyên tải lại trang và mở app bằng địa chỉ chính thức; nếu vẫn lỗi thì báo quản trị.
  - **Máy chủ lỗi** (5xx, ví dụ API tắt và proxy trả 502): dùng câu có sẵn "Có lỗi xảy ra. Thử lại sau ít phút."
- Trang Quên mật khẩu tách "máy chủ lỗi" khỏi "lỗi mạng". Vẫn giữ nguyên quy tắc phản hồi giống hệt nhau dù email có tài khoản hay không.
- Trang Xác minh email tách "lỗi mạng" khỏi "link không hợp lệ". Khi lỗi mạng, trang có nút thử lại và không báo link hỏng. Nếu lần thử lại thấy email đã được xác minh (phản hồi lần đầu bị cắt sau khi máy chủ đã xác minh), trang báo thành công.
- Trang Đăng nhập và Đặt lại mật khẩu đã tách đúng hai loại lỗi, nên không đổi.

## Capabilities

### New Capabilities
(không có)

### Modified Capabilities
- `authentication`: thêm requirement "Đăng xuất chỉ xong khi máy chủ xác nhận" và requirement "Báo lỗi luồng tài khoản đúng nguyên nhân". Các requirement cũ giữ nguyên.

## Impact

- `apps/web`:
  - `components/app/app-shell.tsx`, `components/platform/platform-shell.tsx`, `pages/invite.tsx`, `pages/forgot-password.tsx`, `pages/verify-email.tsx`;
  - thêm `lib/auth-failure.ts` (phân loại lỗi, có unit test);
  - `i18n/vi.ts`: thêm vài chuỗi, sửa `shell.signOut.failed`.
- Không đổi API, cơ sở dữ liệu hay cấu hình Better Auth. Không thêm thư viện.
- Test: unit test cho hàm phân loại. Thêm e2e (Playwright, chặn `/api/auth/sign-out` bằng `page.route`) cho lỗi mạng và 403.
