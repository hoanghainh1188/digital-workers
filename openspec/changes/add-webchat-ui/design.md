# Design: add-webchat-ui (change 5b)

## Context

Change 5 (`add-worker-runtime-webchat`) đã cung cấp đủ API và WebSocket cho web chat:
- `GET /api/chat/workers`
- `POST /api/chat/workers/:workerId/conversations` (`{ fresh?: boolean }`)
- `GET /api/chat/conversations/:id/messages?after=<uuid>&limit=<n>`
- `POST /api/chat/conversations/:id/messages` (`{ text, clientMessageId }`)
- `GET /api/chat/ws` (`subscribe` / `ping` → `subscribed` / `message` / `typing` / `error`)

Bản vẽ giao diện đã có trong `docs/design/screens/web-chat.html`. Change 5b dựng giao diện trên `apps/web`, mở rộng nhẹ hai endpoint có sẵn để tránh N+1 call từ trình duyệt, và nối mô hình giả vào harness E2E để kiểm thử trọn luồng thời gian thực.

## Goals / Non-Goals

### Goals
- Đủ luồng sử dụng trên `/chat`, `/chat/:workerId` và nút **Trò chuyện** ở `/workers/:id`, khớp bố cục và trạng thái trong `docs/design/screens/web-chat.html`.
- Tin của worker hiển thị an toàn (dữ liệu thuần, không HTML/XSS), tin hệ thống phân biệt rõ với tin worker.
- Chịu lỗi mạng tốt: WebSocket tự nối lại + đồng bộ bù `after=`, gửi lại tin lỗi dùng đúng `clientMessageId` cũ (0.2 #135).
- Hỗ trợ bàn phím (`Enter` / `Shift+Enter`, an toàn với bộ gõ IME tiếng Việt) và đạt kiểm tra trợ năng, không tràn ngang ở 320 / 768 / 1024 / 1440px.

### Non-Goals
- Không thêm tính năng gửi file / ảnh (0.2 #133).
- Không làm màn hình xem lại các cuộc trò chuyện đã đóng (đặt câu hỏi Q1 trong PR để chốt).
- Không làm bộ đếm tin chưa đọc theo từng worker (đặt câu hỏi Q3 trong PR để chốt).
- Không thay đổi logic worker runtime hay bảng dữ liệu PostgreSQL.

## Decisions

### D1. Mở rộng `GET /api/chat/workers` và `GET /api/workers/:id` thay vì gọi nhiều API trên client
- **Phương án cân nhắc**:
  1. Giữ nguyên API cũ, client gọi thêm `GET /api/workers` và mở từng cuộc trò chuyện để lấy tin cuối, phòng ban, người quản lý.
  2. Mở rộng `GET /api/chat/workers` trả sẵn thông tin hiển thị của danh sách và `probationHints`; thêm `canChat: boolean` vào `GET /api/workers/:id`.
- **Lý do chọn phương án 2**:
  - Phương án 1 gây N+1 request, tự động tạo cuộc trò chuyện trống khi chỉ mới mở danh sách, và buộc client phải tự nhân bản logic `canChatWith` (vi phạm nguyên tắc kiểm tra quyền ở server).
  - Phương án 2 không cần migration DB: trong cùng giao dịch `withCompany`, `GET /api/chat/workers` join `departments`, `members` (manager) và lấy tin mới nhất của cuộc trò chuyện `kind = 'web' AND status = 'open' AND member_id = me` cho từng worker.
  - Hình dạng trả về mở rộng của `GET /api/chat/workers`:
    - `workers[]`: `{ id, name, avatarColor, status, departmentId, departmentName, managerName, lastMessage: { content, role, createdAt } | null }`, sắp theo `lastMessage.createdAt DESC NULLS LAST, name ASC`.
    - `probationHints[]`: `{ id, name }[]` — chỉ điền khi người gọi là `owner` hoặc `admin`, liệt kê các worker đang `probation` mà người gọi chưa có tên trong `worker_testers` (0.2 #121). Vai trò khác luôn nhận `[]`.
  - `GET /api/workers/:id` thêm `canChat: boolean` tính từ `canChatWith(...) === 'ok'`.

### D2. Đường dẫn, bố cục toàn màn hình và responsive
- Thêm hai route trong `apps/web/src/router.tsx` (cùng guard `requireCompany`):
  - `/chat`: trên màn rộng (`≥ 901px`), tự chuyển tới worker đầu tiên trong danh sách (nếu có) hoặc hiển thị trạng thái rỗng "Bạn chưa được giao việc cho nhân viên số nào"; trên màn hẹp (`< 900px`), hiển thị danh sách worker.
  - `/chat/$workerId`: trên màn rộng hiện cả danh sách bên trái + cuộc trò chuyện bên phải; trên màn hẹp chỉ hiện cuộc trò chuyện kèm nút quay lại `/chat`.
- `AppShell` thêm prop `fullBleed?: boolean` (mặc định `false`): khi `true` (chỉ dùng cho `/chat*`), bỏ `max-w-[76rem]` và padding trang thường, đặt chiều cao `100dvh` trên màn rộng để chỉ khung tin `.log` cuộn như `web-chat.html`.
- Thêm liên kết **Trò chuyện** (icon `MessageSquare` từ `lucide-react`) ở nhóm *Làm việc* trong `AppShell`.

### D3. Kết nối WebSocket, lùi thời gian và đồng bộ `after=`
- Bật `ws: true` trong `apps/web/vite.config.ts` (`'/api': { target: apiTarget, ws: true }`) để dev và Playwright `vite preview` proxy được `/api/chat/ws` cùng origin với cookie phiên.
- Tạo module `apps/web/src/lib/chat-socket.ts` + hook `useChatSocket`:
  - Mở `ws://` (hoặc `wss://` khi trang là `https:`) tới `/api/chat/ws`.
  - Khi mở kết nối: gửi `{ type: 'subscribe', conversationId }`. Gửi `{ type: 'ping' }` mỗi 30 giây để giữ kết nối qua proxy/Caddy.
  - Nhận khung:
    - `subscribed`: đánh dấu trạng thái kết nối là `connected`; nếu trước đó từng mất kết nối (hoặc mở lại), gọi `GET /api/chat/conversations/:id/messages?after=<lastServerId>` rồi hợp nhất vào danh sách tin theo `id` và sắp xếp theo `seq` tăng dần.
    - `message`: hợp nhất tin vào danh sách theo `id`/`seq`; nếu `role === 'worker'` hoặc `role === 'notice'` thì tắt trạng thái "đang làm…".
    - `typing`: bật trạng thái "đang làm…" kèm bộ đếm an toàn tự ẩn sau 20 giây nếu không có `typing` mới hoặc tin mới (phòng trường hợp rớt gói).
    - `error` với `code === 'NOT_FOUND'`: báo mất quyền hoặc cuộc trò chuyện đã đóng, buộc đồng bộ lại trạng thái.
  - Khi socket đóng bất ngờ:
    - Nếu mã đóng là `4401` (phiên hết hạn / tài khoản bị khoá): không nối lại vô hạn; invalidate `meQuery` để router đưa về `/login`.
    - Các mã khác: hiện dải "Mất kết nối. Đang nối lại…" (`role="status"`), lên lịch nối lại với lùi thời gian 1s → 2s → 4s → 8s → tối đa 15s (kèm jitter ±20%), reset về 1s khi `subscribed` thành công.
  - Lắng nghe thêm sự kiện `online` / `offline` của trình duyệt để cập nhật trạng thái ngay lập tức và kích hoạt nối lại khi có mạng.

### D4. Gửi tin lạc quan, `clientMessageId` và xử lý lỗi
- Mỗi tin người dùng gõ tạo một bản ghi cục bộ `PendingMessage`: `{ clientMessageId: crypto.randomUUID(), text, createdAt, state: 'sending' | 'queued' | 'failed' }`.
- Khi đang mất mạng (`offline` hoặc socket chưa kết nối): giữ ở trạng thái `queued` ("Đang chờ mạng…"); khi kết nối trở lại, gửi tuần tự từng tin đang `queued` với **đúng `clientMessageId` đã sinh**.
- Khi gọi `POST /api/chat/conversations/:id/messages`:
  - **200 / 201**: xoá bản ghi cục bộ, hợp nhất `message` (và `notice` nếu có) từ response vào danh sách tin chính thức (khử trùng theo `id` nếu WebSocket cũng vừa đẩy tới).
  - **Lỗi mạng / 5xx**: chuyển sang `failed` ("Chưa gửi được · Gửi lại"); bấm **Gửi lại** gửi lại đúng `clientMessageId` đó (0.2 #135).
  - **400** (rỗng / quá 4.000 ký tự) hoặc **429** (vượt 20 tin / phút): xoá bản ghi cục bộ, giữ nguyên nội dung trong ô nhập và hiện thông báo lỗi `role="alert"` ngay trên ô nhập.
  - **403** (`NOT_A_TESTER`, `WORKER_NOT_STARTED`, `FORBIDDEN`): thay khung nhập bằng câu báo không còn quyền giao việc cho worker này.
  - **409** (`CONVERSATION_CLOSED`): tự gọi `POST /api/chat/workers/:workerId/conversations` (`fresh: false`) để đồng bộ sang cuộc trò chuyện mới nhất.

### D5. Hiển thị nội dung an toàn và phân biệt 3 loại tin
- **Tin người dùng (`role: 'user'`)**: căn phải, nền `--primary`, `white-space: pre-wrap`, `overflow-wrap: anywhere`.
- **Tin worker (`role: 'worker'`)**: căn trái, có `WorkerAvatar` (squircle), thẻ trắng viền `--border`. Nội dung được phân tích thành các khối văn bản thuần bằng hàm thuần `parseWorkerText(text)` (đoạn văn bản và danh sách bắt đầu bằng `- ` hoặc `* `), render hoàn toàn bằng JSX text node — **tuyệt đối không** dùng `dangerouslySetInnerHTML`, không chuyển URL thành thẻ `<a>`.
- **Tin hệ thống (`role: 'notice'`)**: căn giữa, không bong bóng, có biểu tượng; nhận diện màu **đỏ** (`stop`) cho các câu báo việc bị dừng / lỗi và màu **vàng** (`warn`) cho các câu báo worker không nhận việc (tạm nghỉ, nghỉ việc, hết credit, hết ngân sách).
- Phân nhóm theo ngày theo múi giờ Việt Nam (`Asia/Ho_Chi_Minh`): "Hôm nay", "Hôm qua", hoặc `dd/MM/yyyy`.

### D6. Bàn phím, cuộn thông minh và trợ năng
- `textarea` tự giãn chiều cao (tối đa ~10rem):
  - `Enter` (không giữ `Shift`, không có `event.nativeEvent.isComposing` và `keyCode !== 229`) → gửi tin.
  - `Shift+Enter` → xuống dòng.
  - Bộ đếm ký tự `N / 4.000`: hiện luôn ở chân ô nhập (đổi màu cảnh báo và tắt nút Gửi khi `> 4.000` hoặc rỗng).
- Khung danh sách tin có `role="log"`, `aria-live="polite"`, `aria-label`.
- Cuộn thông minh: theo dõi vị trí cuộn; chỉ tự cuộn xuống đáy khi có tin mới hoặc "đang làm…" nếu người dùng đang ở gần đáy (`scrollHeight - scrollTop - clientHeight <= 80`). Nếu người dùng đang kéo lên đọc tin cũ, hiện nút **"Có tin mới ↓"** để bấm nhảy xuống đáy.
- Hộp thoại **Cuộc trò chuyện mới** dùng `Dialog` chuẩn (`role="dialog"`, `aria-modal="true"`, Escape đóng, trả focus về nút mở).

### D7. Harness E2E với mô hình giả
- **Phương án cân nhắc**:
  1. Khởi chạy thêm tiến trình `apps/runner` riêng trong `global-setup.ts` kèm cấu hình mô hình giả.
  2. Trong `apps/api/test/e2e-server.ts`, thay `createRecordingQueue()` bằng một hàng đợi trong bộ nhớ gọi trực tiếp `runTask` (hoặc hàm chạy worker nhẹ dùng `createFakeModel` từ `@dw/llm` + `ChatHub.dispatch` cho `typing` và `message`).
- **Lý do chọn phương án 2**:
  - Giữ E2E khởi động nhanh, ổn định, không phụ thuộc polling của `pg-boss` hay thêm tiến trình nền; vẫn chạy qua DB thật (RLS, `task_messages`, `tasks`, `CostEntry`), API thật và WebSocket thật qua `vite preview`.
  - Mô hình giả trả câu trả lời sau độ trễ ngắn (~150–250ms) sau khi phát `typing` để Playwright quan sát rõ chuyển tiếp: gửi tin → hiện "… đang làm…" → hiện câu trả lời.

### D8. Thư viện và kiểm tra trợ năng (`axe`)
- Không thêm thư viện runtime nào ngoài danh sách `CLAUDE.md`.
- Để thực hiện yêu cầu ROADMAP "axe không lỗi nghiêm trọng":
  - **Phương án A**: thêm devDependency `axe-core` hoặc `@axe-core/playwright` (lưu ý: `axe-core` / `@axe-core/playwright` dùng license MPL-2.0, nằm ngoài danh sách MIT / BSD / Apache / ISC trong `CLAUDE.md` nên cần hỏi duyệt trong PR — Q4).
  - **Phương án B**: nếu không muốn thêm gói MPL-2.0, kiểm tra trợ năng trong Playwright bằng kiểm tra có cấu trúc trên DOM + ARIA (landmark, heading hierarchy, label cho mọi control, `role="log"`, `role="status"`, `aria-modal`, độ tương phản dựa trên design tokens đã kiểm chứng).

## Risks / Trade-offs

- **Rủi ro**: Nếu người dùng gửi tin lúc vừa bấm "Cuộc trò chuyện mới" từ tab khác, API trả `409 CONVERSATION_CLOSED`.
  - **Giảm thiểu**: Client bắt mã `409`, gọi lại `openConversation` (`fresh: false`) để đồng bộ cuộc trò chuyện đang mở mới nhất và giữ nguyên chữ người dùng vừa gõ.
- **Rủi ro**: WebSocket kết nối qua Vite proxy trong môi trường dev/E2E có thể ngắt nếu thiếu `ws: true`.
  - **Giảm thiểu**: Sửa `apps/web/vite.config.ts` ngay ở task 1 và kiểm chứng trực tiếp bằng Playwright E2E trên `vite preview`.
- **Rủi ro**: `GET /api/chat/workers` trả thêm `lastMessage` và `probationHints` nếu thiếu RLS hoặc lọc sai phòng/công ty có thể làm lộ dữ liệu.
  - **Giảm thiểu**: Mọi truy vấn đi qua `withCompany`; `lastMessage` lọc chặt `member_id = me` và `kind = 'web' AND status = 'open'`; bổ sung test tích hợp 2 công ty (A không thấy dữ liệu của B) và 2 người cùng công ty (Owner không thấy tin cuối trong cuộc trò chuyện của Nhân viên).

## Open Questions (nêu trong PR propose)

- **Q1**: Cuộc trò chuyện đã đóng có cần xem lại (chỉ đọc) không? *(Đề xuất: Không trong MVP, khớp `web-chat.html`.)*
- **Q2**: Ở cuộc trò chuyện trống, có hiện các nút câu gợi ý mẫu (`.starters`) không hay chỉ hiện lời chào + hướng dẫn? *(Đề xuất: Chỉ hiện lời chào + hướng dẫn ngắn; bỏ nút gợi ý cố định để tránh lệch ngành nghề của từng worker.)*
- **Q3**: Có hiện số tin chưa đọc trong danh sách `/chat` không? *(Đề xuất: Không trong MVP để tránh thêm bảng/cột trạng thái đã đọc.)*
- **Q4**: Kiểm tra trợ năng `axe` trong Playwright E2E: Harry muốn thêm devDependency `@axe-core/playwright` (license MPL-2.0, ngoài danh sách MIT/BSD/Apache/ISC của `CLAUDE.md`), hay dùng bộ kiểm tra ARIA/DOM thuần bằng Playwright?
