# Design

## Context

Better Auth client (`authClient`) trả `{ data, error }` khi máy chủ trả 4xx/5xx (có `error.status`, `error.code`), và **ném lỗi** khi `fetch` không nhận được phản hồi. Trang Đăng nhập và Đặt lại mật khẩu đã dựa vào khác biệt này: nhánh `error` dùng thông báo theo mã, nhánh `catch` dùng `app.error.network`. Các form trong khu platform cũng làm vậy (`ApiError` → `app.error.generic`, lỗi khác → `app.error.network`).

Hiện trạng các chỗ còn lại:

| Chỗ | Có `error` (máy chủ trả mã lỗi) | Ném lỗi (mất mạng) |
|---|---|---|
| `app-shell.tsx` đăng xuất | báo "kiểm tra mạng" | báo "kiểm tra mạng" |
| `platform-shell.tsx` đăng xuất + nút "Đăng nhập lại" | bỏ qua, vẫn về /login | bỏ qua, vẫn về /login |
| `invite.tsx` đăng xuất | bỏ qua, xoá cache `me` | bỏ qua |
| `forgot-password.tsx` | báo "kiểm tra mạng" (trừ 429) | báo "kiểm tra mạng" |
| `verify-email.tsx` (gọi `fetch` thẳng) | đọc `code` → used / invalid | báo "link không hợp lệ" |

Máy chủ (`POST /api/auth/sign-out`) trả 200 cả khi không còn phiên, nên không có trường hợp "401 nhưng thật ra đã thoát" cần xử lý riêng.

## Goals / Non-Goals

**Goals:**
- Một cách đăng xuất dùng chung cho cả bốn nút, chỉ rời trang khi nhận 2xx.
- Thông báo lỗi đúng nguyên nhân ở đăng xuất, quên mật khẩu, xác minh email.

**Non-Goals:**
- Không sửa nguyên nhân gây 403 `Invalid origin` (đó là cấu hình `BETTER_AUTH_URL` / `WEB_ORIGIN` lúc triển khai, đúng như thiết kế).
- Không đổi trang Đăng nhập, Đặt lại mật khẩu, Đăng ký (đã tách đúng).
- Không đổi API.

## Decisions

**D1. Một hàm phân loại thuần `classifyAuthCall` trong `lib/auth-failure.ts`.**
Hàm nhận lời gọi trả `{ error }` và cho kết quả `'ok' | 'refused' | 'server' | 'network'`:
- `error` rỗng thì là `ok`;
- `error.status` 4xx thì là `refused` (máy chủ từ chối yêu cầu này);
- `error.status` 5xx thì là `server` (máy chủ hoặc proxy lỗi, ví dụ API tắt và Caddy trả 502);
- ném lỗi, hoặc có `error` mà `status` bằng 0 hay thiếu, thì là `network`. Phòng khi Better Auth trả `error` thay vì ném lỗi lúc mất mạng.

*Đã cân nhắc:* gộp 4xx và 5xx thành một loại "máy chủ từ chối". Bị loại vì 502 khi API tắt sẽ hiện câu "tải lại bằng địa chỉ chính thức", lại báo sai nguyên nhân đúng như #73 (review PR #74).

Hàm thuần nên unit test được như các file `lib/*.test.ts` khác. *Đã cân nhắc:* sửa tại chỗ từng trang. Cách này nhanh hơn, nhưng năm chỗ sẽ lại tự viết logic riêng và lại lệch nhau như hiện nay.

**D2. Hook `useSignOut({ after })` dùng chung cho bốn nút.**
Hook gọi `authClient.signOut()` qua `classifyAuthCall` và chỉ khi `ok` mới chạy phần dọn dẹp và chuyển trang riêng của từng nơi:
- khung công ty: xoá `me`;
- platform: `queryClient.clear()`;
- trang lời mời: `forgetMe`.

Hook trả `failure` để nơi gọi hiện `Callout`. Không gom luôn phần chuyển trang vào hook, vì mỗi nơi chuyển đi khác nhau.

**D3. Chuỗi i18n (0.2 #205).**
- `shell.signOut.failed` đổi thành câu chỉ nói về mạng: "Chưa đăng xuất được: không kết nối được máy chủ. Kiểm tra mạng rồi thử lại."
- Thêm `shell.signOut.refused`: "Máy chủ chưa cho đăng xuất. Tải lại trang bằng địa chỉ chính thức của ứng dụng rồi thử lại; vẫn lỗi thì báo quản trị."
- Đăng xuất khi máy chủ lỗi (5xx) dùng `app.error.generic` có sẵn ("Có lỗi xảy ra. Thử lại sau ít phút.").
- Quên mật khẩu khi máy chủ trả mã lỗi (trừ 429) dùng `app.error.generic` có sẵn.
- Xác minh email khi mất mạng dùng `app.error.network`, kèm nút `verify.retry` ("Thử lại").

Không hiện mã lỗi hay chữ "403" cho người dùng.

**D4. Platform: ở lại trang khi đăng xuất lỗi (0.2 #205).**
Hiện nay khu platform vẫn về /login dù đăng xuất lỗi. Đổi sang ở lại trang và hiện `Callout` giống khung công ty. Lý do: spec yêu cầu đăng xuất phải huỷ phiên. Với tài khoản quản trị platform (có 2FA), việc tưởng đã thoát mà phiên vẫn sống là rủi ro thật. *Đã cân nhắc:* vẫn về /login nhưng hiện cảnh báo. Cách này bị loại vì trang /login sẽ lại tự vào app bằng phiên còn sống, gây khó hiểu hơn.

**D5. Xác minh email: nút "Thử lại" gọi lại đúng yêu cầu cũ; "đã dùng" khi thử lại là thành công.**
Hiện token chỉ được gửi một lần, do cờ `started` chặn gọi lặp trong StrictMode. Nút thử lại đặt lại trạng thái rồi gọi lại.

Mất mạng không có nghĩa là yêu cầu chưa tới máy chủ: phản hồi có thể bị cắt *sau khi* máy chủ đã xác minh email. Token là JWT không trạng thái nên vẫn hợp lệ. Khi email đã xác minh, API trả `TOKEN_ALREADY_USED`, và mã này chỉ trả sau khi chữ ký token đã được kiểm (`rejectUsedVerificationLink` trong `apps/api/src/auth/auth.ts`). Vì vậy, trong cùng trang, **nếu lần thử lại sau lỗi mạng nhận `TOKEN_ALREADY_USED` thì hiện `verify.success`**. Điều đó đúng sự thật: email của chính token này đã được xác minh. Lần mở đầu tiên nhận mã này vẫn báo `verify.used` như spec hiện có. *Đã cân nhắc:* gọi `GET /api/me` để kiểm lại trạng thái. Bị loại vì người mở link có thể chưa đăng nhập, hoặc đăng nhập bằng tài khoản khác.

## Risks / Trade-offs

- [Máy chủ lỗi tạm thời (5xx) khi đăng xuất khiến người dùng kẹt trong app] → Thông báo là `app.error.generic` ("thử lại sau ít phút"), có nút bấm lại. Người dùng vẫn có thể xoá cookie hoặc đóng trình duyệt. Đây là đánh đổi có chủ đích (D4).
- [Better Auth đổi cách báo lỗi (ném lỗi thay vì trả `error`) ở bản sau] → Unit test của `classifyAuthCall` và e2e chặn `/api/auth/sign-out` sẽ phát hiện.
- [Link **đổi email** (token có `updateTo`) không đi qua `rejectUsedVerificationLink`: phản hồi bị cắt sau khi đã đổi xong rồi bấm Thử lại có thể báo "không hợp lệ"] → Hiếm, chấp nhận trong change này. Xử lý khi làm luồng đổi email (review PR #74).
- [Better Auth trả 200 ngay cả khi xoá phiên trong cơ sở dữ liệu lỗi (chỉ ghi log)] → Ngoài phạm vi change này. Spec "Đăng xuất" hiện có đã kiểm bằng `GET /api/me` trả 401.

## Migration Plan

Chỉ đổi web. Không có migration. Rollback bằng cách triển khai bản trước.
