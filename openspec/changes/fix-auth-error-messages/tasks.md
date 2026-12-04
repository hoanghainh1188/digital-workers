# Tasks: fix-auth-error-messages (issue #73)

> Change nhỏ, chỉ đổi web, xong trong một buổi. Không đổi API hay cơ sở dữ liệu, không thêm thư viện.

## 1. Phân loại lỗi và đăng xuất dùng chung

- [x] 1.1 Viết `apps/web/src/lib/auth-failure.ts` với `classifyAuthCall(call)` → `'ok' | 'refused' | 'server' | 'network'` (design D1). Kiểm bằng unit test `auth-failure.test.ts`:
  - `{ error: null }` → `ok`;
  - `{ error: { status: 403 } }` → `refused`;
  - `{ error: { status: 500 } }` và `{ error: { status: 502 } }` → `server`;
  - `{ error: { status: 0 } }` và `{ error: {} }` → `network`;
  - lời gọi ném `TypeError` → `network`.
- [x] 1.2 Viết hook `useSignOut({ after })`: gọi `authClient.signOut()` qua `classifyAuthCall`; chỉ chạy `after` khi `ok`; trả `failure` cùng `signOut` (design D2). Kiểm: `pnpm typecheck`, và e2e ở nhóm 4.

## 2. Bốn nút đăng xuất

- [x] 2.1 `app-shell.tsx` dùng `useSignOut`. `Callout` hiện:
  - `shell.signOut.failed` khi lỗi mạng;
  - `shell.signOut.refused` khi máy chủ từ chối (4xx);
  - `app.error.generic` khi máy chủ lỗi (5xx).

  Kiểm: e2e 4.1, 4.2, 4.2b.
- [x] 2.2 `platform-shell.tsx`: nút đăng xuất và nút "Đăng nhập lại" dùng `useSignOut`. Khi lỗi thì ở lại trang và hiện `Callout` như khung công ty (design D4). Kiểm: e2e 4.3.
- [x] 2.3 `invite.tsx`: nút đăng xuất dùng `useSignOut`. Khi lỗi thì hiện thông báo trong khối `failure` có sẵn của trang. Kiểm: `pnpm typecheck`, và nhấn thử trên `pnpm dev` với `/api/auth/sign-out` bị chặn.

## 3. Quên mật khẩu và xác minh email

- [x] 3.1 `forgot-password.tsx`:
  - nhánh `error` khác 429 → `app.error.generic`;
  - nhánh `catch` → `app.error.network`.
  - Thông báo "đã gửi" vẫn giống hệt nhau dù email có tài khoản hay không.

  Kiểm: e2e 4.4. E2e "email không có tài khoản" hiện có vẫn xanh.
- [x] 3.2 `verify-email.tsx`: khi `fetch` ném lỗi thì vào trạng thái `network`, hiện `app.error.network` kèm nút `verify.retry`. Bấm nút thì gọi lại đúng token. Máy chủ trả 5xx thì vào trạng thái `server`, hiện `app.error.generic` kèm `verify.retry`, không báo link hỏng (review PR #75). Lần thử lại (sau lỗi mạng hoặc 5xx) nhận `TOKEN_ALREADY_USED` thì hiện `verify.success`; lần mở đầu tiên nhận mã này vẫn hiện `verify.used` (design D5). Kiểm: e2e 4.5, 4.6, và e2e "dùng lại link" hiện có vẫn xanh.
- [x] 3.3 `i18n/vi.ts`:
  - sửa `shell.signOut.failed` (chỉ nói về mạng);
  - thêm `shell.signOut.refused` và `verify.retry` (design D3).

  Kiểm: `pnpm test` (`t.test.ts` kiểm khoá) và `pnpm lint`; không có chuỗi tiếng Việt viết cứng trong component.

## 4. E2E (Playwright, chặn yêu cầu bằng `page.route`)

- [x] 4.1 `auth.spec.ts`: `/api/auth/sign-out` bị `route.abort()` → vẫn ở `/`, thấy `shell.signOut.failed`. Bỏ chặn rồi bấm lại → về `/login`.
- [x] 4.2 `auth.spec.ts`: `/api/auth/sign-out` trả 403 → vẫn ở `/`, thấy `shell.signOut.refused`, không thấy chữ "mạng". Tải lại trang `/` thì vẫn đăng nhập (phiên còn sống).
- [x] 4.2b `auth.spec.ts`: `/api/auth/sign-out` trả 502 → vẫn ở `/`, thấy `app.error.generic`, không thấy `shell.signOut.refused` hay chữ "mạng".
- [x] 4.3 Quản trị platform: `/api/auth/sign-out` trả 403 → không chuyển về `/login`, thấy `shell.signOut.refused`.
- [x] 4.4 Quên mật khẩu: `/api/auth/request-password-reset` trả 500 → thấy `app.error.generic`. Bị `abort` → thấy `app.error.network`.
- [x] 4.5 Xác minh email: lần gọi đầu bị `abort` → thấy `app.error.network`, không thấy `verify.invalid`. Bỏ chặn rồi bấm `verify.retry` → thấy `verify.success`.
- [x] 4.5b Xác minh email: lần gọi đầu trả 502 → thấy `app.error.generic`, không thấy `verify.invalid`. Bỏ chặn rồi bấm `verify.retry` → thấy `verify.success`.
- [x] 4.6 Xác minh email, phản hồi bị cắt: lần gọi đầu được chuyển tới máy chủ thật (`route.fetch()`) rồi `route.abort()` thay cho phản hồi → thấy `app.error.network`. Bấm `verify.retry` → thấy `verify.success`, không thấy `verify.used`.

## 5. Kiểm tra cuối

- [x] 5.1 `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm e2e`, `openspec validate --all --strict` đều xanh.
- [x] 5.2 Tái hiện đúng issue #73 trên `pnpm dev` (mở app bằng `localhost` khi `WEB_ORIGIN` là địa chỉ khác, rồi đăng xuất): thấy thông báo "máy chủ chưa cho đăng xuất", không thấy "kiểm tra mạng". Chụp màn hình gắn vào PR.

## Workflow follow-up

- Sau khi merge: `/opsx:archive fix-auth-error-messages`, đóng issue #73.
