## Why

Change 6 (`add-channel-telegram`) và change 12 (`add-channel-zalo-dm`) đã làm xong phần máy chủ của kênh chat: bot riêng mỗi worker, webhook, đăng ký nhóm, ghép tài khoản bằng mã. Nhưng web chưa có màn nào (0.2 #156): muốn gắn bot hay ghép tài khoản phải gọi API bằng `curl`, nên khách thật chưa dùng được Telegram / Zalo. Bản vẽ `docs/design/screens/channel-connect.html` đã merge (PR #129), làm được màn hình ngay.

## What Changes

- **Tab "Kênh chat" trong hồ sơ worker** (thay tab giữ chỗ "sắp có · 6"), theo bản vẽ:
  - Owner / Admin: thẻ Telegram và Zalo có các bước tạo bot, ô token (`password`, không hiện lại), nút "Kiểm tra và gắn", đủ trạng thái bot (chưa gắn, đang chạy, privacy mode bật, mất kết nối, webhook Zalo chưa kiểm được), "Kiểm tra lại", "Gỡ bot" có hộp xác nhận riêng mỗi kênh (Telegram: bot rời mọi nhóm; Zalo: bản ghép với bot này vẫn giữ, gắn lại đúng bot thì dùng tiếp).
  - Owner / Admin: danh sách nhóm Telegram (chờ đăng ký kèm câu tự rời sau 7 ngày, đã đăng ký, đã rời), đăng ký / từ chối / huỷ đăng ký; huỷ đăng ký có hộp xác nhận; thẻ bot hiện số nhóm đếm từ danh sách này.
  - Trưởng phòng / Nhân viên xem được worker: bản chỉ xem gồm tên bot, @username, trạng thái và link tới "Tài khoản chat". Không nút, không nhóm, không số đếm, không "Gắn từ" / "Token".
  - Câu theo vòng đời: Thử việc (gắn được nhưng chưa nhận việc trên kênh thật, #146), Đã nghỉ việc (không gắn bot mới, bot đã rời nhóm, #154).
- **Trang "Tài khoản chat"** cho mọi thành viên (mục mới "Của tôi → Tài khoản chat" ở thanh bên): nhập mã 8 ký tự, xem tên + username trên app chat (Zalo: kèm bot của worker nào) trước khi ghép, xác nhận; câu tiếng Việt cho `CODE_INVALID`, `ACCOUNT_TAKEN`, `TOO_MANY_ATTEMPTS`; danh sách tài khoản đã ghép, gỡ có xác nhận.
- **Tài khoản chat của người khác** (Owner / Admin): hộp "Tài khoản chat" mở từ hàng thành viên ở trang Người dùng; gỡ có xác nhận nêu tên người đó.
- **API đọc mới** `GET /api/workers/:id/channels` (quyền `worker.view`): mỗi kênh chỉ có `status`, `botName`, `botUsername`. Không token, không `connectedAt`, không nhóm. Owner / Admin vẫn dùng các route sẵn có.
- e2e server trỏ Telegram / Zalo vào bản giả có sẵn (`startFakeTelegram`, `startFakeZalo`), không gọi API thật.
- **Không làm** (để sau): route "thay token" giữ nguyên nhóm (ghi `docs/requirements.md` mục 5); hiện tin gửi lỗi (`delivery_status`) cho người quản lý (#328: làm sau ở tab "Việc đã làm"); số người đã ghép mỗi bot.

## Capabilities

### New Capabilities
- `channel-screen`: màn kênh chat trên web — tab "Kênh chat" của worker (ai thấy gì, gắn bot, trạng thái bot, kiểm tra lại / gỡ, nhóm, câu theo vòng đời), trang "Tài khoản chat", tài khoản chat của người khác, câu báo lỗi tiếng Việt.

### Modified Capabilities
- `channel-telegram`: thêm requirement "Xem gọn kênh chat của worker" (một route cho cả Telegram và Zalo) cho người xem được worker.

## Impact

- `apps/web`:
  - `pages/worker-profile.tsx` bỏ tab "sắp có" và thêm tab mới.
  - Thêm `components/channels/*`, `lib/channels.ts`, trang mới `pages/chat-accounts.tsx` (route trong `router.tsx`) và một mục ở thanh bên (`components/app/app-shell.tsx`).
  - Trang Người dùng thêm một hộp thoại trong `components/users/*`.
  - Thêm file i18n `channels.vi.ts`.
- `apps/api`: thêm route mới trong `routes/channels.ts` và một service nhỏ trong `channels/`. Test tích hợp kiểm tách công ty, phạm vi vai trò và JSON không có bí mật.
- `apps/api/test/e2e-server.ts`:
  - `TELEGRAM_API_ROOT` / `ZALO_API_BASE` trỏ vào bản giả chạy trong tiến trình, `PUBLIC_BASE_URL` là một địa chỉ `https` giả.
  - Thêm route chỉ dùng cho test để giả "bot được thêm vào nhóm".
- Không thêm thư viện. Không đổi schema.
- Quyết định ghi vào `docs/requirements.md` 0.2 #324 – #328. Việc "thay token" ghi vào mục 5 "Ngoài phạm vi MVP".
