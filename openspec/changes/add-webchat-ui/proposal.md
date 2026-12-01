# Proposal: add-webchat-ui (change 5b)

## Why

Change 5 (`add-worker-runtime-webchat`) đã hoàn thành worker runtime, hàng đợi, REST API và WebSocket cho web chat, nhưng tách phần giao diện thành change 5b sau khi có thiết kế `docs/design/screens/web-chat.html` (0.2 #128, #142). Hiện tại người dùng chưa có màn hình để trò chuyện và giao việc thử cho nhân viên số ngay trên web quản lý (kênh duy nhất của worker Thử việc theo FR-02-03).

## What Changes

- **Màn hình web chat (`/chat` và `/chat/:workerId`)** theo `docs/design/screens/web-chat.html`:
  - Thanh điều hướng `AppShell`: thêm mục **Trò chuyện** ở nhóm *Làm việc*; hỗ trợ khung toàn màn hình (`100dvh`) cho trang chat để chỉ vùng tin nhắn cuộn.
  - Danh sách bên trái (`/chat`): liệt kê đúng các worker người dùng được trò chuyện, ô tìm kiếm theo tên, trạng thái rỗng khi chưa được giao việc cho worker nào.
  - Màn hẹp (`< 900px`): hiển thị một khung mỗi lúc (`/chat` hiện danh sách, `/chat/:workerId` hiện cuộc trò chuyện kèm nút quay lại).
  - Gợi ý cho **Owner / Admin** khi công ty có worker đang Thử việc mà họ chưa có tên trong danh sách người được giao thử (0.2 #121), kèm đường dẫn sang hồ sơ worker để tự thêm mình.
- **Cuộc trò chuyện, thời gian thực và an toàn nội dung**:
  - Phân biệt rõ 3 kiểu tin: **Người dùng** (phải, nền xanh), **Worker** (trái, thẻ trắng + ảnh worker squircle), **Hệ thống** (`role="notice"`, ở giữa, không bong bóng, màu theo `noticeKind` do server điền: vàng `warn` khi worker không nhận việc / đỏ `stop` khi việc dừng hoặc lỗi).
  - Nội dung của worker luôn hiển thị dưới dạng văn bản thuần (đoạn, xuống dòng, danh sách đơn giản), không chèn HTML, không tự biến link thành thẻ bấm được.
  - Trạng thái **"… đang làm…"** (`role="status"`) từ sự kiện `typing` qua WebSocket, giữ suốt thời gian `Task` chạy (runner lặp `typing` cho web mỗi 10 giây, 0.2 #167); vẫn cho gõ và gửi tin tiếp theo (0.2 #125).
  - Nối lại WebSocket tự động có lùi thời gian; sau **mọi** lần `subscribed` (kể cả lần đầu) tải bù tin qua `GET /api/chat/conversations/:id/messages?after=<id>`, đọc hết các trang, để không mất, không trùng và đúng thứ tự (0.2 #168).
  - Gửi tin mang `clientMessageId` (uuid); khi lỗi mạng cho bấm **Gửi lại** với **cùng `clientMessageId`** (0.2 #135); chỉ giữ "Đang chờ mạng…" khi trình duyệt báo mất mạng — gửi tin đi qua HTTP nên không chờ WebSocket (0.2 #169).
  - Ô nhập: `Enter` gửi, `Shift+Enter` xuống dòng, bỏ qua `Enter` khi bộ gõ tiếng Việt (IME) đang soạn; đếm ký tự và chặn vượt 4.000; giữ nguyên chữ khi bị 429 hoặc 400; thay khung nhập bằng câu báo khi bị 403 giữa chừng.
  - Hộp thoại xác nhận trước khi bấm **Cuộc trò chuyện mới** (`fresh: true`).
- **Nút "Trò chuyện" trên hồ sơ worker**:
  - Thêm nút **Trò chuyện** trên `apps/web/src/pages/worker-profile.tsx` dẫn tới `/chat/:workerId`, chỉ hiện khi người xem có quyền trò chuyện với worker đó (cùng luật `canChatWith` với API danh sách).
- **Bổ sung nhỏ ở API, runner & dev/e2e harness** (không đổi schema DB):
  - Mở rộng `GET /api/chat/workers` trả thêm thông tin hiển thị danh sách (`avatarColor`, `departmentName`, `managerName`, `lastMessage`) và `probationHints` cho Owner / Admin.
  - Bổ sung trường `canChat: boolean` vào `GET /api/workers/:id`.
  - Thêm `noticeKind: 'stop' | 'warn' | null` vào DTO tin (đọc, gửi, WebSocket), server suy từ trạng thái `Task` của câu báo (0.2 #166).
  - Runner lặp `typing` cho cuộc trò chuyện web mỗi 10 giây tới khi `Task` kết thúc.
  - Bật `ws: true` cho proxy `/api` trong `apps/web/vite.config.ts`.
  - Nối runner mô hình giả vào `apps/api/test/e2e-server.ts` để Playwright kiểm tra trọn luồng gửi tin → "đang làm…" → câu trả lời.

## Capabilities

### New Capabilities
- *(không có capability mới — mở rộng trực tiếp capability `web-chat`)*

### Modified Capabilities
- `web-chat`: bổ sung các requirement giao diện web chat, gợi ý Owner/Admin cho worker Thử việc, `noticeKind` trong dữ liệu tin, hiển thị 3 loại tin an toàn, runtime lặp "đang làm…" trên web, trạng thái đang làm, đồng bộ tin sau mỗi lần đăng ký, gửi lại cùng `clientMessageId`, xác nhận cuộc trò chuyện mới và tách công ty cho dữ liệu hiển thị (ADDED, giữ nguyên toàn bộ requirement API cũ).

## Impact

- **DB**: Không có migration mới.
- **API (`apps/api`)**: Mở rộng response `GET /api/chat/workers` và `GET /api/workers/:id`; thêm `noticeKind` vào DTO tin; bổ sung test tích hợp tách công ty cho các trường mới; nối mô hình giả trong `apps/api/test/e2e-server.ts`.
- **Runner (`apps/runner`)**: lặp `typing` cho kênh web (`webTypingRepeatMs`, mặc định 10 giây).
- **Web (`apps/web`)**: Route `/chat` và `/chat/$workerId`, module `lib/chat.ts` (API + hook WebSocket + hàng đợi gửi lại), bộ component trong `components/chat/`, file i18n `i18n/chat.vi.ts`, nút "Trò chuyện" ở `pages/worker-profile.tsx`, bật `ws: true` trong `vite.config.ts`.
- **Thư viện**: Không thêm thư viện runtime mới. Thêm `@axe-core/playwright` **chỉ làm devDependency** của `apps/web` (MPL-2.0, ngoại lệ cho công cụ test — 0.2 #173, cập nhật dòng license trong `CLAUDE.md`).
- **Tài liệu**: Ghi 0.2 #166 – #173 vào `docs/requirements.md` (quyết định từ review PR #61).
- **Test**: Unit test (formatter/render an toàn, gom/sắp xếp tin, `noticeKindOf`, hook gửi lại cùng `clientMessageId`, đồng bộ bù nhiều trang, "đang làm…" > 20 giây, runner lặp `typing` cho web), test tích hợp API (tách công ty cho `GET /api/chat/workers` mở rộng, `canChat`, `noticeKind`), Playwright E2E (gửi tin → "đang làm…" → câu trả lời với mô hình giả, nút theo vai trò, Enter / Shift+Enter, responsive 320 / 768 / 1024 / 1440, kiểm tra trợ năng).
