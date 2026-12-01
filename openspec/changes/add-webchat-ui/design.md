# Design: add-webchat-ui (change 5b)

## Context

Change 5 (`add-worker-runtime-webchat`) đã cung cấp đủ API và WebSocket cho web chat:
- `GET /api/chat/workers`
- `POST /api/chat/workers/:workerId/conversations` (`{ fresh?: boolean }`)
- `GET /api/chat/conversations/:id/messages?after=<uuid>&limit=<n>` (`limit` mặc định 100, tối đa 200)
- `POST /api/chat/conversations/:id/messages` (`{ text, clientMessageId }`)
- `GET /api/chat/ws` (`subscribe` / `ping` → `subscribed` / `message` / `typing` / `error`)

Bản vẽ giao diện đã có trong `docs/design/screens/web-chat.html`. Change 5b dựng giao diện trên `apps/web`, mở rộng nhẹ các endpoint có sẵn để tránh N+1 call từ trình duyệt và để giao diện không phải đoán từ câu chữ, cho runner lặp lại "đang làm…" trên web, và nối mô hình giả vào harness E2E để kiểm thử trọn luồng thời gian thực.

## Goals / Non-Goals

### Goals
- Đủ luồng sử dụng trên `/chat`, `/chat/:workerId` và nút **Trò chuyện** ở `/workers/:id`, khớp bố cục và trạng thái trong `docs/design/screens/web-chat.html`.
- Tin của worker hiển thị an toàn (dữ liệu thuần, không HTML/XSS), tin hệ thống phân biệt rõ với tin worker, màu câu báo lấy từ dữ liệu server.
- "Đang làm…" hiện suốt thời gian `Task` chạy, kể cả việc dài tới `TASK_MAX_SECONDS`.
- Không mất tin: đồng bộ `after=` sau **mọi** lần `subscribed` (kể cả lần đầu), đọc hết các trang; gửi lại tin lỗi dùng đúng `clientMessageId` cũ (0.2 #135).
- Hỗ trợ bàn phím (`Enter` / `Shift+Enter`, an toàn với bộ gõ IME tiếng Việt) và đạt kiểm tra trợ năng, không tràn ngang ở 320 / 768 / 1024 / 1440px.

### Non-Goals
- Không thêm tính năng gửi file / ảnh (0.2 #133).
- Không làm màn hình xem lại các cuộc trò chuyện đã đóng (0.2 #170).
- Không làm bộ đếm tin chưa đọc theo từng worker (0.2 #172).
- Không đổi bảng dữ liệu PostgreSQL (không migration). Thay đổi duy nhất ở runtime là lặp `typing` cho web (D9).

## Decisions

### D1. Mở rộng API đọc thay vì để client tự tính
- **Phương án cân nhắc**:
  1. Giữ nguyên API cũ, client gọi thêm `GET /api/workers` và mở từng cuộc trò chuyện để lấy tin cuối, phòng ban, người quản lý; tự đoán màu câu báo từ câu chữ.
  2. Mở rộng `GET /api/chat/workers` trả sẵn thông tin hiển thị và `probationHints`; thêm `canChat: boolean` vào `GET /api/workers/:id`; thêm `noticeKind` vào DTO tin.
- **Lý do chọn phương án 2**:
  - Phương án 1 gây N+1 request, tự động tạo cuộc trò chuyện trống khi chỉ mới mở danh sách, buộc client tự nhân bản logic `canChatWith` (vi phạm nguyên tắc kiểm tra quyền ở server), và đoán màu theo câu chữ sẽ vỡ khi đổi câu báo.
  - Phương án 2 không cần migration DB: trong cùng giao dịch `withCompany`, `GET /api/chat/workers` join `departments`, `members` (manager) và lấy tin mới nhất của cuộc trò chuyện `kind = 'web' AND status = 'open' AND member_id = me` cho từng worker.
- Hình dạng trả về mở rộng của `GET /api/chat/workers`:
  - `workers[]`: `{ id, name, avatarColor, status, departmentId, departmentName, managerName, lastMessage: { content, role, createdAt } | null }`, sắp theo `lastMessage.createdAt DESC NULLS LAST, name ASC`.
  - `probationHints[]`: `{ id, name }[]` — chỉ điền khi người gọi là `owner` hoặc `admin`, liệt kê các worker đang `probation` mà người gọi chưa có tên trong `worker_testers` (0.2 #121). Vai trò khác luôn nhận `[]`.
- `GET /api/workers/:id` thêm `canChat: boolean` tính từ `canChatWith(...) === 'ok'`.
- **DTO tin thêm `noticeKind: 'stop' | 'warn' | null`** (0.2 #166), dùng chung cho `GET …/messages`, response của `POST …/messages` và khung `message` của WebSocket. Mã câu báo (`NoticeKind`) hiện **không được lưu** trong `task_messages`, nên server suy từ dữ liệu đã lưu, không cần migration:
  - `role !== 'notice'` → `null`.
  - Câu báo gắn `task_id` mà `tasks.status IN ('stopped', 'failed')` (vượt giới hạn bước / thời gian / chi phí, hết credit giữa chừng, runner mất liên lạc, lỗi) → `'stop'`.
  - Câu báo không có `task_id` (intake từ chối: tạm nghỉ, nghỉ việc, hết credit, hết ngân sách, chưa được giao, Nháp…) hoặc `tasks.status = 'cancelled'` (huỷ việc trong hàng đợi vì worker đổi trạng thái) → `'warn'`.
  - Câu báo gắn `Task` đã `succeeded` (vd. "đã gửi riêng" trên Telegram) → `null` (trung tính).
  - Truy vấn: `LEFT JOIN tasks ON tasks.id = task_messages.task_id` trong cùng `withCompany`; logic phân loại là hàm thuần `noticeKindOf(role, taskStatus, hasTask)` để unit test.

### D2. Đường dẫn, bố cục toàn màn hình và responsive
- Thêm hai route trong `apps/web/src/router.tsx` (cùng guard `requireCompany`):
  - `/chat`: trên màn rộng (`≥ 901px`), tự chuyển tới worker đầu tiên trong danh sách (nếu có) hoặc hiển thị trạng thái rỗng "Bạn chưa được giao việc cho nhân viên số nào"; trên màn hẹp (`< 900px`), hiển thị danh sách worker.
  - `/chat/$workerId`: trên màn rộng hiện cả danh sách bên trái + cuộc trò chuyện bên phải; trên màn hẹp chỉ hiện cuộc trò chuyện kèm nút quay lại `/chat`.
- `AppShell` thêm prop `fullBleed?: boolean` (mặc định `false`): khi `true` (chỉ dùng cho `/chat*`), bỏ `max-w-[76rem]` và padding trang thường, đặt chiều cao `100dvh` trên màn rộng để chỉ khung tin `.log` cuộn như `web-chat.html`.
- Thêm liên kết **Trò chuyện** (icon `MessageSquare` từ `lucide-react`) ở nhóm *Làm việc* trong `AppShell`.
- Cuộc trò chuyện trống chỉ hiện lời chào + hướng dẫn ngắn, không có nút câu gợi ý (0.2 #171).

### D3. Kết nối WebSocket, lùi thời gian và đồng bộ `after=`
- Bật `ws: true` trong `apps/web/vite.config.ts` (`'/api': { target: apiTarget, ws: true }`) để dev và Playwright `vite preview` proxy được `/api/chat/ws` cùng origin với cookie phiên.
- Tạo module `apps/web/src/lib/chat-socket.ts` + hook `useChatSocket`:
  - Mở `ws://` (hoặc `wss://` khi trang là `https:`) tới `/api/chat/ws`.
  - Khi mở kết nối: gửi `{ type: 'subscribe', conversationId }`. Gửi `{ type: 'ping' }` mỗi 30 giây để giữ kết nối qua proxy/Caddy.
  - Nhận khung:
    - `subscribed`: đánh dấu `connected` rồi **luôn** đồng bộ bù (0.2 #168) — kể cả lần đăng ký đầu tiên, vì tin có thể tới giữa lúc tải ban đầu và lúc `subscribed`. Gọi `GET …/messages?after=<lastServerId>&limit=200` (chưa có tin nào thì bỏ `after=`), **lặp lại** với `after=` là `id` cuối của trang vừa nhận cho tới khi số tin trả về `< limit`. Hợp nhất theo `id`, sắp theo `seq` tăng dần.
    - `message`: hợp nhất tin vào danh sách theo `id`/`seq`; nếu `role === 'worker'` hoặc `role === 'notice'` thì tắt "đang làm…".
    - `typing`: bật "đang làm…" và **đặt lại** bộ đếm an toàn 20 giây. Runner lặp `typing` cho web mỗi 10 giây trong suốt `Task` (D9), nên chỉ khi mất ≥ 2 lần `typing` liên tiếp (rớt gói, runner chết) thì trạng thái mới tự ẩn.
    - `error` với `code === 'NOT_FOUND'`: báo mất quyền hoặc cuộc trò chuyện đã đóng, buộc đồng bộ lại trạng thái.
  - Đồng bộ bù chạy tuần tự (không chồng hai lần đồng bộ); `subscribed` mới tới khi đang đồng bộ thì đánh dấu chạy lại một lần sau khi xong.
  - Khi socket đóng bất ngờ:
    - Nếu mã đóng là `4401` (phiên hết hạn / tài khoản bị khoá): không nối lại vô hạn; invalidate `meQuery` để router đưa về `/login`.
    - Các mã khác: hiện dải "Mất kết nối. Đang nối lại…" (`role="status"`), lên lịch nối lại với lùi thời gian 1s → 2s → 4s → 8s → tối đa 15s (kèm jitter ±20%), reset về 1s khi `subscribed` thành công.
  - Lắng nghe thêm sự kiện `online` / `offline` của trình duyệt để cập nhật trạng thái ngay lập tức và kích hoạt nối lại khi có mạng.

### D4. Gửi tin lạc quan, `clientMessageId` và xử lý lỗi
- Mỗi tin người dùng gõ tạo một bản ghi cục bộ `PendingMessage`: `{ clientMessageId: crypto.randomUUID(), text, createdAt, state: 'sending' | 'queued' | 'failed' }`.
- Gửi tin đi qua HTTP (`POST`), **không phụ thuộc WebSocket** (0.2 #169): socket đang nối lại vẫn gửi bình thường. Chỉ giữ ở `queued` ("Đang chờ mạng…") khi `navigator.onLine === false`; khi có sự kiện `online`, gửi tuần tự từng tin `queued` với **đúng `clientMessageId` đã sinh**.
- Khi gọi `POST /api/chat/conversations/:id/messages`:
  - **200 / 201**: xoá bản ghi cục bộ, hợp nhất `message` (và `notice` nếu có) từ response vào danh sách tin chính thức (khử trùng theo `id` nếu WebSocket cũng vừa đẩy tới).
  - DTO tin trả kèm `clientMessageId` (rỗng với tin không phải của người dùng): bản sao của server tới qua WebSocket / tải bù trước phản hồi `POST` thì gỡ ngay bản ghi cục bộ cùng `clientMessageId`, không hiện tin 2 lần (review PR #62).
  - Tin đang chờ / lỗi và chữ đang gõ được giữ theo cuộc trò chuyện khi người dùng chuyển sang worker khác; khi có mạng trở lại, mọi tin `queued` vẫn được gửi dù màn đã đổi (review PR #62).
  - **Lỗi mạng / 5xx**: chuyển sang `failed` ("Chưa gửi được · Gửi lại"); bấm **Gửi lại** gửi lại đúng `clientMessageId` đó (0.2 #135).
  - **400** (rỗng / quá 4.000 ký tự) hoặc **429** (vượt 20 tin / phút): xoá bản ghi cục bộ, giữ nguyên nội dung trong ô nhập và hiện thông báo lỗi `role="alert"` ngay trên ô nhập.
  - **403** (`NOT_A_TESTER`, `WORKER_NOT_STARTED`, `FORBIDDEN`): thay khung nhập bằng câu báo không còn quyền giao việc cho worker này.
  - **409** (`CONVERSATION_CLOSED`): tự gọi `POST /api/chat/workers/:workerId/conversations` (`fresh: false`) để đồng bộ sang cuộc trò chuyện mới nhất.

### D5. Hiển thị nội dung an toàn và phân biệt 3 loại tin
- **Tin người dùng (`role: 'user'`)**: căn phải, nền `--primary`, `white-space: pre-wrap`, `overflow-wrap: anywhere`.
- **Tin worker (`role: 'worker'`)**: căn trái, có `WorkerAvatar` (squircle), thẻ trắng viền `--border`. Nội dung được phân tích thành các khối văn bản thuần bằng hàm thuần `parseWorkerText(text)` (đoạn văn bản và danh sách bắt đầu bằng `- ` hoặc `* `), render hoàn toàn bằng JSX text node — **tuyệt đối không** dùng `dangerouslySetInnerHTML`, không chuyển URL thành thẻ `<a>`.
- **Tin hệ thống (`role: 'notice'`)**: căn giữa, không bong bóng, có biểu tượng; màu lấy **chỉ** từ `noticeKind` của server (D1): `'stop'` → đỏ, `'warn'` → vàng, `null` → trung tính. Client không đọc câu chữ để đoán màu.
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
- Kịch bản "Task chạy hơn 20 giây" không chạy bằng thời gian thật trong E2E: kiểm bằng unit test runner (D9, fake timers) và unit test hook `useChatSocket` (fake timers, `typing` lặp mỗi 10 giây → trạng thái vẫn hiện ở giây 25 / 60 / 180).

### D8. Thư viện và kiểm tra trợ năng (`axe`)
- Không thêm thư viện runtime nào ngoài danh sách `CLAUDE.md`.
- Dùng `@axe-core/playwright` **chỉ làm devDependency** của `apps/web` (0.2 #173): license MPL-2.0 nằm ngoài danh sách MIT / BSD / Apache / ISC, được ngoại lệ vì là công cụ test, không phát hành cùng sản phẩm và dùng nguyên bản không sửa. Cập nhật dòng license trong `CLAUDE.md` ghi ngoại lệ này.
- Playwright chạy `AxeBuilder` trên `/chat` và `/chat/:workerId` (danh sách, cuộc trò chuyện có đủ 3 loại tin, hộp thoại mở); không cho phép vi phạm mức `serious` / `critical`.

### D9. Runner lặp "đang làm…" cho web
- Hiện runner (`apps/runner/src/tasks.ts`) chỉ lặp `sendTyping` mỗi 4 giây cho kênh khác `web`; web nhận đúng một `typing` trong khi `Task` chạy tới `TASK_MAX_SECONDS` (mặc định 180 giây) → giao diện tự ẩn "đang làm…" sau 20 giây khi worker vẫn đang làm.
- **Phương án cân nhắc**:
  1. Runner lặp `typing` cho web (mỗi 10 giây) — UI chỉ cần bộ đếm an toàn 20 giây đặt lại theo mỗi `typing`.
  2. UI giữ "đang làm…" tới khi có tin `worker` / `notice` của `Task`, hạn an toàn `TASK_MAX_SECONDS + 20` giây.
- **Lý do chọn phương án 1** (0.2 #167):
  - Tải lại trang hoặc nối lại socket giữa lúc `Task` chạy vẫn thấy "đang làm…" trong ≤ 10 giây (phương án 2 mất trạng thái vì `typing` duy nhất đã qua).
  - UI không cần biết `TASK_MAX_SECONDS` (cấu hình được tới 3.600 giây) và tự ẩn nhanh khi runner chết.
  - Giống luật đã có cho Telegram (spec `channel-adapter`), chỉ khác chu kỳ: thêm `webTypingRepeatMs` (mặc định `10_000`) cạnh `typingRepeatMs`; `ChatHub.dispatch` của `typing` rẻ (chỉ đẩy khung tới người đang theo dõi), không ghi DB.
- Bộ đếm dừng ở cùng chỗ đang dừng bộ đếm Telegram (`clearInterval` khi `Task` kết thúc mọi nhánh).

## Risks / Trade-offs

- **Rủi ro**: Nếu người dùng gửi tin lúc vừa bấm "Cuộc trò chuyện mới" từ tab khác, API trả `409 CONVERSATION_CLOSED`.
  - **Giảm thiểu**: Client bắt mã `409`, gọi lại `openConversation` (`fresh: false`) để đồng bộ cuộc trò chuyện đang mở mới nhất và giữ nguyên chữ người dùng vừa gõ.
- **Rủi ro**: WebSocket kết nối qua Vite proxy trong môi trường dev/E2E có thể ngắt nếu thiếu `ws: true`.
  - **Giảm thiểu**: Sửa `apps/web/vite.config.ts` ngay ở task 1 và kiểm chứng trực tiếp bằng Playwright E2E trên `vite preview`.
- **Rủi ro**: `GET /api/chat/workers` trả thêm `lastMessage` và `probationHints` nếu thiếu RLS hoặc lọc sai phòng/công ty có thể làm lộ dữ liệu.
  - **Giảm thiểu**: Mọi truy vấn đi qua `withCompany`; `lastMessage` lọc chặt `member_id = me` và `kind = 'web' AND status = 'open'`; bổ sung test tích hợp 2 công ty (A không thấy dữ liệu của B) và 2 người cùng công ty (Owner không thấy tin cuối trong cuộc trò chuyện của Nhân viên).
- **Rủi ro**: `noticeKind` suy từ `tasks.status` sẽ sai nếu sau này có câu báo mới không theo quy ước (vd. câu báo gắn `Task` đang chạy).
  - **Giảm thiểu**: Hàm thuần `noticeKindOf` có unit test phủ mọi `NoticeKind` hiện có; câu báo không khớp quy tắc rơi về `null` (trung tính), không tô sai màu đỏ. Khi cần phân loại chi tiết hơn thì lưu mã câu báo bằng migration riêng.
- **Rủi ro**: Đồng bộ bù nhiều trang khi mất kết nối rất lâu làm chậm lúc nối lại.
  - **Giảm thiểu**: Trang 200 tin; mỗi trang hợp nhất và hiển thị ngay, không chờ đọc hết.

## Câu hỏi đã chốt (review PR #61)

- **Q1** Không xem lại cuộc trò chuyện đã đóng trong MVP → 0.2 #170.
- **Q2** Cuộc trò chuyện trống chỉ hiện lời chào + hướng dẫn ngắn, không nút gợi ý → 0.2 #171.
- **Q3** Không đếm tin chưa đọc trong MVP → 0.2 #172.
- **Q4** Dùng `@axe-core/playwright` chỉ làm devDependency (ngoại lệ license MPL-2.0) → 0.2 #173.
