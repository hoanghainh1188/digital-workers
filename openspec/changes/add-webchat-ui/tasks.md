# Tasks: add-webchat-ui (change 5b)

> Phụ thuộc: change 5 (`add-worker-runtime-webchat` ✅) và `docs/design/screens/web-chat.html` (✅). Không có migration DB.

## 1. Mở rộng API & proxy WebSocket

- [ ] 1.1 Mở rộng `GET /api/chat/workers` trong `apps/api/src/routes/chat.ts`: trả thêm `avatarColor`, `departmentName`, `managerName`, `lastMessage` (`{ content, role, createdAt } | null` từ cuộc trò chuyện web đang mở của chính người gọi), sắp theo `lastMessage.createdAt DESC NULLS LAST, name ASC`, và `probationHints` (chỉ cho Owner / Admin với worker Thử việc mà họ chưa có tên trong `worker_testers`); verify: test tích hợp 2 công ty (công ty A không thấy dữ liệu / gợi ý của công ty B) và 2 người cùng công ty (Owner không thấy `lastMessage` trong cuộc trò chuyện của Nhân viên)
- [ ] 1.2 Thêm `canChat: boolean` vào `GET /api/workers/:id` (`apps/api/src/workers/views.ts` + `routes/workers.ts`) dùng `canChatWith`; verify: test tích hợp xác nhận `canChat` đúng theo trạng thái worker và vai trò (Thử việc có/không có tên trong testers, Nháp luôn `false`, Chính thức theo phòng/testers, Nghỉ việc `false`)
- [ ] 1.3 Bật `ws: true` cho proxy `/api` trong `apps/web/vite.config.ts` để dev và `vite preview` chuyển tiếp `/api/chat/ws`; verify: kết nối WebSocket qua `vite preview` thành công

## 2. Lớp dữ liệu, WebSocket và i18n

- [ ] 2.1 Tạo `apps/web/src/i18n/chat.vi.ts` và nối vào `apps/web/src/i18n/vi.ts` (mọi chuỗi hiển thị tiếng Việt, không viết cứng trong component); verify: `pnpm test` (`t.test.ts` xanh)
- [ ] 2.2 Tạo `apps/web/src/lib/chat.ts`: kiểu dữ liệu, query options (`chatWorkersQuery`, `conversationMessagesQuery`), hàm `openConversation`, `sendChatMessage`, helper hợp nhất/khử trùng tin theo `id`/`seq`, hàm thuần `parseWorkerText` (tách đoạn + danh sách đơn giản, không HTML) và phân loại `notice` (`warn` / `stop`); verify: unit test cho `parseWorkerText` (chống HTML thô, danh sách, xuống dòng), hợp nhất tin không trùng theo `seq`, phân loại `notice`
- [ ] 2.3 Tạo `apps/web/src/lib/chat-socket.ts`: hook `useChatSocket` quản lý vòng đời WebSocket `/api/chat/ws`, gửi `subscribe` + `ping`, lùi thời gian nối lại (1s → 15s + jitter), xử lý mã đóng `4401`, lắng nghe `online`/`offline`, và kích hoạt đồng bộ bù `after=<lastServerId>` khi nối lại; verify: unit test với WebSocket giả (nối lại có backoff, tải bù `after=`, không trùng tin, mã `4401` dừng nối lại)

## 3. Giao diện web chat & tích hợp vào AppShell / Hồ sơ worker

- [ ] 3.1 Cập nhật `apps/web/src/components/app/app-shell.tsx`: thêm mục điều hướng **Trò chuyện** (icon `MessageSquare`, nhóm *Làm việc*) và hỗ trợ chế độ `fullBleed` cho trang `/chat*`
- [ ] 3.2 Thêm route `/chat` và `/chat/$workerId` trong `apps/web/src/router.tsx` (`beforeLoad: requireCompany`)
- [ ] 3.3 Tạo bộ component trong `apps/web/src/components/chat/` theo `docs/design/screens/web-chat.html`:
  - `roster.tsx`: danh sách worker được trò chuyện, ô tìm kiếm theo tên, khung gợi ý `probationHints` cho Owner / Admin có link tới `/workers/:id`, trạng thái rỗng khi chưa được trò chuyện với ai
  - `message-list.tsx`: khung `role="log"` + `aria-live="polite"`, phân nhóm ngày theo giờ Việt Nam, 3 kiểu tin (người dùng, worker với `WorkerAvatar`, hệ thống `notice`), trạng thái "… đang làm…" (`role="status"`), tin cục bộ (`sending` / `queued` / `failed` + nút **Gửi lại** giữ nguyên `clientMessageId`), cuộn thông minh + nút "Có tin mới ↓"
  - `composer.tsx`: ô nhập tự giãn, `Enter` gửi / `Shift+Enter` xuống dòng / bỏ qua `Enter` khi IME đang soạn, bộ đếm `N / 4.000` (tắt nút Gửi khi `> 4.000`), hiện lỗi 429/400 giữ nguyên chữ, thay khung nhập khi bị 403
  - `new-conversation-dialog.tsx`: hộp thoại xác nhận "Cuộc trò chuyện mới"
- [ ] 3.4 Tạo trang `apps/web/src/pages/chat.tsx` ghép `roster` + `convo` + `useChatSocket`, dải trạng thái kết nối / thử việc (tối đa 1 dải, mất kết nối ưu tiên trên thử việc), responsive `< 900px` một khung mỗi lúc + nút quay lại
- [ ] 3.5 Cập nhật `apps/web/src/pages/worker-profile.tsx`: thêm nút **Trò chuyện** dẫn tới `/chat/$workerId` cạnh nhóm nút trạng thái, chỉ hiện khi `worker.canChat` là `true`

## 4. Harness E2E và kiểm thử đầu cuối

- [ ] 4.1 Cập nhật `apps/api/test/e2e-server.ts`: nối `chatQueue` với runner trong tiến trình dùng mô hình giả (`createFakeModel` từ `@dw/llm`), phát `typing` qua `ChatHub` rồi lưu và phát câu trả lời của worker để E2E chạy trọn luồng thật qua WebSocket
- [ ] 4.2 Viết `apps/web/e2e/chat.spec.ts` kiểm tra đủ kịch bản bắt buộc trong ROADMAP:
  - Gửi tin → thấy "… đang làm…" → nhận câu trả lời từ mô hình giả qua WebSocket
  - `Shift+Enter` xuống dòng, `Enter` gửi; chặn tin quá 4.000 ký tự
  - Hiện / ẩn nút **Trò chuyện** trên hồ sơ worker và gợi ý Owner / Admin cho worker Thử việc theo vai trò
  - Tin hệ thống khi worker Tạm nghỉ khác hẳn tin worker; xác nhận "Cuộc trò chuyện mới" xoá ngữ cảnh cũ
  - Chụp ảnh & kiểm tra không tràn ngang ở 4 kích thước `320`, `768`, `1024`, `1440`
  - Kiểm tra trợ năng (theo phương án Q4 đã chốt) không lỗi nghiêm trọng

## 5. Hoàn tất & kiểm tra chất lượng

- [ ] 5.1 Chạy `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm test:int`, `pnpm e2e`, `openspec validate --all --strict` — tất cả xanh
- [ ] 5.2 Ghi các quyết định Q1–Q4 đã chốt vào `docs/requirements.md` mục 0.2 (số tiếp theo + ngày), cập nhật `docs/ROADMAP.md` (`5b` ✅) sau khi archive
