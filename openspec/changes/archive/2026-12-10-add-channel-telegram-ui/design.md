## Context

Xem proposal.md (Why). Hiện trạng liên quan:

- **API của change 6 và 12** (đã chạy), trong `apps/api/src/routes/channels.ts`:
  - `GET|POST|DELETE /api/workers/:id/channels/telegram`, `POST …/telegram/check`; cùng bộ cho `…/zalo`. Quyền `channel.connect` (Owner / Admin; 0.2 #147 ghi tên cũ `channel.manage`, code dùng `channel.connect`).
  - `BotView`: `kind`, `status` (`pending` / `active` / `error` / `disconnected`), `botName`, `botUsername`, `tokenConfigured`, `canReadAllGroupMessages`, `privacyWarning`, `connectedAt`, `warning?: 'webhook_unverified'` (Zalo).
  - Mã lỗi: 404 `NOT_FOUND`; 400 `TOKEN_INVALID` / `NOT_A_BOT`; 409 `WORKER_OFFBOARDED` / `CHANNEL_EXISTS` / `BOT_IN_USE` / `NO_CHANNEL`; 500 `PUBLIC_URL_NOT_HTTPS`; 502 `TELEGRAM_UNAVAILABLE` / `ZALO_UNAVAILABLE`; 503 `PUBLIC_URL_NOT_CONFIGURED`.
  - Nhóm: `GET …/telegram/groups` → `GroupView` (`status` `pending` / `registered` / `rejected` / `left`, `leftReason`, `createdAt`, `decidedAt`); `POST …/groups/:groupId/register|reject|unregister`; 409 `GROUP_STATE`.
  - Ghép: `POST /api/me/channel-links/preview` → `LinkPreview` (`kind`, `displayName`, `username`, `expiresAt`, `workerName?`); `POST /api/me/channel-links`; `GET /api/me/channel-links`; `DELETE /api/me/channel-links/:id` (`channel.link`, mọi vai trò). Lỗi 400 `CODE_INVALID`, 409 `ACCOUNT_TAKEN`, 429 `TOO_MANY_ATTEMPTS`. Của người khác: `GET|DELETE /api/members/:id/channel-links[/:linkId]` (`org.manage`).
- Gỡ bot Telegram cho bot rời nhóm và chuyển nhóm `pending` / `registered` sang `left` (`leftReason = 'disconnected'`); gỡ bot Zalo giữ bản ghép (spec `channel-identity` "Ghép tài khoản Zalo").
- **Web**: hồ sơ worker có tab giữ chỗ `profile.tab.channels` trong `SOON_TABS`; trang Người dùng có hàng thành viên kèm hộp vai trò / chuyển phòng / khoá (`components/users/member-dialogs.tsx`); thanh bên ở `components/app/app-shell.tsx` chưa có nhóm "Của tôi".
- **Test**: `@dw/channels` có `startFakeTelegram` và `startFakeZalo` (dùng trong test tích hợp); e2e server chưa trỏ vào chúng.
- Bản vẽ `channel-connect.html` (PR #129) và bốn quyết định của Harry ngày 10/12 (#324 – #327).

## Goals / Non-Goals

**Goals:**
- Owner / Admin làm được trên web mọi việc của kênh chat mà trước đây phải dùng `curl`.
- Mọi thành viên tự ghép tài khoản; người xem được worker biết nhắn bot nào.
- Quyền và dữ liệu vẫn do API kiểm; web chỉ phản chiếu. Token không lưu lại ở đâu trên trình duyệt.
- Không thêm thư viện, không đổi schema.

**Non-Goals:**
- Route thay token giữ nguyên nhóm (#326, ghi mục 5 của `requirements.md`).
- Hiện tin gửi lỗi (`delivery_status`) cho người quản lý (0.2 #328).
- Số người đã ghép mỗi bot (#325).
- Gắn bot cho Trưởng phòng (vẫn theo #147).

## Decisions

### D1. Một route đọc gọn cho người xem worker

`GET /api/workers/:id/channels` với quyền `worker.view` và cùng phạm vi phòng như các route xem worker khác (ngoài phạm vi → 404). Trả `{ telegram: Brief | null, zalo: Brief | null }`, `Brief = { status: 'pending' | 'active' | 'error', botName, botUsername }`; kênh `disconnected` hoặc chưa có → `null`. Đọc qua helper `app.company_id`, một truy vấn trên `worker_channels`.

Đã cân nhắc:
- (a) Mở `GET …/telegram` và `…/zalo` cho `worker.view` rồi lọc trường theo vai trò. Bỏ: một route trả hai hình dạng khác nhau theo vai trò dễ lộ trường khi sửa sau này. Route gọn có danh sách khoá cố định nên test được bằng so khớp đúng khoá.
- (b) Nhét vào `GET /api/workers/:id`. Bỏ: chi tiết worker được gọi ở nhiều nơi, thêm truy vấn kênh cho mọi lần gọi là thừa.

### D2. Tab tải gì theo vai trò

Web biết vai trò từ phiên (như các tab khác) để chọn bản:
- Owner / Admin: song song `GET …/telegram`, `GET …/zalo`, `GET …/telegram/groups` (groups chỉ khi Telegram đã gắn). Số nhóm trên thẻ đếm từ danh sách nhóm (#325), không có trường mới.
- Người khác: một lần gọi `GET /api/workers/:id/channels`.

Sau mỗi thao tác (gắn, kiểm tra lại, gỡ, đăng ký / từ chối / huỷ nhóm), web `invalidate` các query kênh của worker đó. Không hỏi lại định kỳ: trạng thái bot ít đổi, nhóm mới chờ đăng ký thì Owner / Admin đã có email (#150), mở lại tab sẽ thấy.

### D3. Token không ở lại trình duyệt

- Ô token `type="password"`, `autocomplete="off"`, `spellcheck="false"`, không nằm trong `<form>` có `action` (không lọt vào URL).
- Gửi token bằng một lời gọi `api` trực tiếp trong handler, **không** qua `useMutation`: TanStack Query giữ `variables` của mutation trong mutation cache (devtools thấy được). Ô được xoá ở `finally`, cả khi lỗi; thẻ chuyển trạng thái bằng `invalidate` query.
- Không ghi token vào log hay thông báo lỗi; câu lỗi lấy từ mã (D4).

Đã cân nhắc `useMutation` với `gcTime: 0`. Bỏ: vẫn giữ `variables` trong lúc mutation chạy và khi lỗi; gọi trực tiếp đơn giản hơn và chắc hơn.

### D4. Một bảng ánh xạ mã lỗi → câu

`lib/channels.ts` có bảng mã → khoá i18n (`channels.error.<code>`) dùng chung cho thẻ bot, nhóm và trang ghép. Mã lạ → câu chung "Chưa làm được, hãy thử lại." Lỗi hiện ngay tại chỗ thao tác: dưới ô token, trên hàng nhóm, dưới ô mã.

| Mã | Câu (tóm tắt) |
|---|---|
| `TOKEN_INVALID`, `NOT_A_BOT` | Telegram / Zalo không nhận token này, chép lại nguyên dòng |
| `BOT_IN_USE` | Bot này đã gắn cho một worker khác |
| `CHANNEL_EXISTS` | Worker đã có bot kênh này, gỡ trước khi gắn bot khác |
| `WORKER_OFFBOARDED` | Worker đã nghỉ việc, không gắn bot mới |
| `TELEGRAM_UNAVAILABLE`, `ZALO_UNAVAILABLE` | Telegram / Zalo chưa trả lời, thử lại sau ít phút |
| `PUBLIC_URL_NOT_CONFIGURED`, `PUBLIC_URL_NOT_HTTPS` | Máy chủ chưa sẵn sàng nhận tin, báo quản trị platform |
| `NO_CHANNEL`, `GROUP_STATE` | Đã đổi ở nơi khác, nạp lại |
| `CODE_INVALID` | Mã không đúng hoặc đã hết hạn, nhắn bot để lấy mã mới |
| `ACCOUNT_TAKEN` | Tài khoản đã ghép với người khác, nhờ Owner / Admin gỡ |
| `TOO_MANY_ATTEMPTS` | Sai quá nhiều lần, thử lại sau ít phút (tối đa 1 giờ); khoá nút Tiếp tục tới khi tải lại trang |

### D5. Trang Tài khoản chat

- Route `/chat-accounts`, mục "Tài khoản chat" trong nhóm thanh bên mới "Của tôi" (mọi vai trò).
- Ba bước trong một khối: nhập mã → xác nhận → xong. Ô mã: chữ in hoa, bỏ dấu cách và gạch ngang khi nhập / dán; đủ 8 ký tự mới bật Tiếp tục. Tiếp tục gọi `preview`; "Không phải tôi" xoá ô và quay về bước nhập (không gọi API gỡ gì); "Ghép tài khoản" gọi `POST /api/me/channel-links` với cùng mã.
- Hiện "Mã hết hạn lúc hh:mm" từ `expiresAt`. Hết hạn giữa chừng → API trả `CODE_INVALID`, hiện câu như D4.
- Danh sách đã ghép: `GET /api/me/channel-links`, mỗi dòng nút Gỡ qua hộp xác nhận.

### D6. Tài khoản chat của người khác

Mục "Tài khoản chat" trong menu hàng thành viên ở trang Người dùng, chỉ khi người xem có `org.manage`. Hộp thoại liệt kê `GET /api/members/:id/channel-links`, nút Gỡ qua hộp xác nhận ghi tên thành viên. Không thêm trang chi tiết thành viên (bản vẽ gọi là "khối trong chi tiết người dùng"; trang Người dùng chưa có trang chi tiết, hộp thoại theo đúng cách các thao tác khác trên hàng).

### D7. e2e không gọi Telegram / Zalo thật

`e2e-server.ts`:
- Chạy `startFakeTelegram()` và `startFakeZalo()` trong tiến trình. `TELEGRAM_API_ROOT` / `ZALO_API_BASE` trỏ vào chúng, `PUBLIC_BASE_URL = https://e2e.invalid` (chỉ để qua kiểm `https`; bản giả không gọi lại).
- Route chỉ dùng cho test:
  - `POST /__e2e/bots`: thêm bot vào bản giả và trả token.
  - `POST /__e2e/telegram-group-pending`: ghi một nhóm chờ cho kênh, như webhook làm khi bot được thêm vào nhóm.
  - `POST /__e2e/link-code`: sinh mã ghép như khi người lạ nhắn bot.

  Các route này chỉ có trong e2e server, như các route `__e2e` sẵn có.

### D8. Chia làm hai nửa

Ước lượng hơn một buổi nên apply làm hai PR:
- Nửa 1: API đọc gọn + tab Kênh chat (cả hai kênh, nhóm, hộp thoại) + e2e tab.
- Nửa 2: trang Tài khoản chat + hộp của người khác ở trang Người dùng + e2e ghép.

Nửa 1 dùng được ngay: Owner gắn bot trên web, ghép tài khoản vẫn qua API cho tới nửa 2.

## Risks / Trade-offs

- [Trưởng phòng thấy tên bot của worker phòng mình] → chỉ tên / username / trạng thái, đúng thứ họ cần để nhắn bot; bot là của công ty, không phải bí mật.
- [Token bị giữ trong trình duyệt] → D3: không qua mutation cache, xoá ô ở `finally`, test kiểm không còn token trong DOM sau khi gắn.
- [Gỡ bot Telegram khi token đã chết thì phải đăng ký lại nhóm] → chấp nhận cho 6b (#326); hộp xác nhận nói trước; route thay token ghi ở mục 5 của `requirements.md`.
- [Cảnh báo "Chưa nhận tin thử" của Zalo chỉ có trong câu trả lời gắn bot / Kiểm tra lại; tải lại trang thì thẻ hiện "Đang chạy"] → chấp nhận cho 6b: thẻ giữ cảnh báo tới khi tải lại, Owner bấm Kiểm tra lại là thấy lại. Để GET trả cảnh báo này cần lưu trạng thái webhook — ghi ở mục 5 của `requirements.md`.
- [Bot Telegram mất kết nối (token bị thu hồi) mà nhóm vẫn đăng ký / huỷ được] → ẩn danh sách nhóm khi bot ở trạng thái lỗi, đúng bản vẽ; thẻ bảo gỡ bot rồi gắn lại bằng token mới (#326).
- [Mã ghép sai đếm vào giới hạn 10 lần / giờ cả ở bước xem trước] → đúng ý #148; khoá nút sau 429 để không phí lượt.

## Migration Plan

Không có migration. Triển khai như bình thường; tab giữ chỗ "sắp có · 6" mất khi bản mới chạy. Rollback về bản trước: chỉ mất màn hình, API cũ vẫn chạy.

## Open Questions

Không còn. Tin gửi lỗi (`delivery_status`, change 6 D1a) đã chốt không làm trong 6b: để change sau hiện dấu "gửi lỗi" ở từng việc trong tab "Việc đã làm" (0.2 #328).
