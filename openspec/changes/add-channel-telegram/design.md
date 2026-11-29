# Design: add-channel-telegram

## Context

- Change 5 đã có `ChannelAdapter`, `IncomingMessage`, `splitText`, kênh giả (`packages/channels`), và luồng nhận tin chung `receiveMessage` / `readIntake` (kiểm quyền, trạng thái worker, credit, ngân sách, gom tin, `Task`). Runner hiện chỉ có kênh web (`apps/runner/src/main.ts` tạo `createWebChannel`, `ChannelTarget.chatExternalId` = id cuộc trò chuyện).
- `chat_conversations` giả định web: `member_id NOT NULL`, chỉ mục duy nhất `chat_conversations_one_open_uq (company_id, worker_id, member_id) WHERE status='open'`. Code không tham chiếu tên chỉ mục này (chỉ `onConflict` trên `task_messages`).
- `task_source` đã có `telegram`. Tra cứu trước khi biết công ty dùng hàm `SECURITY DEFINER` (mẫu `app.invitation_by_token_hash`).
- Staging có HTTPS công khai (change 5a). Webhook Telegram bắt buộc HTTPS.
- `docs/design/screens/channel-connect.html` **chưa có** → màn hình tách sang change 6b (D12).

## Goals / Non-Goals

**Goals:** bot Telegram riêng cho mỗi worker (1:1 + nhóm), ghép tài khoản, nhóm phải đăng ký, chỉ phản hồi khi được gọi, gửi riêng theo #017, test bằng Bot API giả.

**Non-Goals:** màn hình web (6b); nút duyệt inline keyboard (change 7 — `capabilities.buttons = true` khai báo sẵn nhưng chưa dùng); nhận / gửi file; tin đã sửa; Zalo (change 12); xem nội dung chat Telegram trên web.

## Decisions

### D1. `ChannelAdapter` Telegram bằng grammY, không chạy `Bot`

- Dùng `new Api(token, { apiRoot })` của grammY — chỉ client Bot API, **không** `bot.start()` / polling, không middleware của grammY. Một tiến trình phục vụ mọi bot (architecture §5).
- Biên api (`apps/api`) **parse** update → `IncomingMessage`; runtime chỉ biết `IncomingMessage` và `ChannelAdapter` (giữ nguyên hợp đồng change 5). Kiểu update lấy từ `grammy/types`; payload kiểm bằng Zod tối thiểu (chỉ các trường dùng tới), trường lạ bỏ qua.
- `createTelegramChannel(database, crypto, { apiRoot })` cài `ChannelAdapter`: `maxTextLength = 4096`, `capabilities = { groups: true, buttons: true, files: false }`. `send` tra cuộc trò chuyện → `WorkerChannel` + `external_chat_id`, **mỗi lần gửi đọc lại `worker_channels.status`** — khác `active` thì không gửi, tin sang `failed` (review #6); token giải mã được cache trong bộ nhớ 5 phút theo `worker_channel_id` + `updated_at`, nhưng cache không thay cho kiểm trạng thái. `splitText` 4.096; mỗi phần được lưu vào `task_messages` với `delivery_status = 'pending'` **trước** khi gọi `sendMessage` (`reply_parameters` khi có `replyToExternalId`, `allow_sending_without_reply: true`), rồi cập nhật `delivered` + `external_message_id` hoặc `failed` (D1a). `sendTyping` = `sendChatAction('typing')`; runner lặp mỗi 4 giây tới khi gửi xong / `Task` dừng.
- Runner có **sổ kênh** `{ web, telegram }`; chọn theo `chat_conversations.kind` (spec channel-adapter). `ChannelTarget` giữ nguyên (`chatExternalId` = id cuộc trò chuyện).
- Giới hạn tốc độ Telegram (theo bot): ~1 tin/giây mỗi chat, 20 tin/phút mỗi nhóm, 30 tin/giây toàn bot. Runner giữ bộ hẹn giờ nhỏ theo `(bot, chat)`; lỗi 429 → chờ `retry_after` rồi gửi lại (tối đa 3 lần). Lỗi 401/404 (token chết) → kênh `error`, email Owner / Admin một lần (spec "Token bị thu hồi"). Lỗi 403 khi gửi riêng → fallback D9.

### D1a. Trạng thái gửi tin (review #3)

- `task_messages.delivery_status`: `pending` / `delivered` / `failed` (NULL cho tin web và tin `user`), `delivery_error` (mã lỗi Telegram, không nội dung), `delivery_attempts`.
- Chỉ **429** (theo `retry_after`) và lỗi mạng **chắc chắn chưa gửi** (ECONNREFUSED, ENOTFOUND, EAI_AGAIN…) được thử lại, tối đa 3 lần. Hết giờ chờ, 5xx và lỗi lạ → `failed` ngay: Telegram có thể đã nhận tin, gửi lại sẽ thành tin trùng (#164, sửa sau review). Lỗi hẳn (400, 403, 401/404 token chết, kênh không còn `active`): `failed` ngay.
- `failed` → log `warn` (`company_id`, `task_id`, `message_id`, mã lỗi). `Task` giữ kết quả của nó; không chạy lại, không trừ credit thêm. Câu trả lời nhiều phần: phần lỗi dừng các phần sau (cũng `failed`) để người nhận không nhận nửa câu.
- Tin `pending` quá 10 phút (runner chết giữa lúc gửi) → reaper chuyển `failed`, không gửi lại (tránh gửi trùng: không biết Telegram đã nhận chưa).
- Màn hình 6b hiện trạng thái này cho người quản lý; change 6 chỉ có dữ liệu + log.
- *Đã cân nhắc*: dùng `Bot` + `webhookCallback` của grammY — gắn một `Bot` cho mỗi token, khó phục vụ hàng trăm bot động và trộn kiểm quyền vào middleware; Chat SDK — loại theo #014.

### D2. Webhook `/webhooks/telegram/{workerChannelId}` + `secret_token` riêng

1. Route không cần đăng nhập, `bodyLimit` 1 MB. **Chỉ yêu cầu sai secret / kênh không tồn tại bị đếm**: 30 lần / phút theo `(IP, workerChannelId)` → 429 (review #2). Yêu cầu đúng secret **không giới hạn** — privacy mode tắt (#151) nên nhóm đông có thể gửi hàng trăm update / phút, và tin không gọi worker bị bỏ ngay nên rẻ. Bộ đếm trong bộ nhớ (dùng lại `createFailedLoginLimiter` của đăng nhập: chỉ lỗi mới đếm; một tiến trình api, NFR-10), kiểm **sau** khi xác thực để update đúng secret không bao giờ bị chặn.
2. Gọi `app.worker_channel_for_webhook(id)` (`SECURITY DEFINER`, trả đúng một dòng: `company_id`, `worker_id`, `status`, `webhook_secret_hash`, `bot_external_id`, `bot_username`). Không có / `disconnected` / sai secret → **401**, không lưu gì. So header `X-Telegram-Bot-Api-Secret-Token`: SHA-256 rồi `timingSafeEqual` với hash lưu.
3. Chèn `channel_updates (worker_channel_id, update_id)` `ON CONFLICT DO NOTHING` và **toàn bộ xử lý update (bước 4) nằm trong cùng một giao dịch** `withCompany(company_id)` (review #5). Trùng → trả 200 ngay. Lỗi bất kỳ → rollback (mất cả dấu `channel_updates`) → trả **500** để Telegram gửi lại và lần sau không bị coi là trùng. Job gửi đưa vào pg-boss **trong cùng giao dịch** (tuỳ chọn `db` của `boss.send` gắn vào client của giao dịch) nên rollback không để lại job mồ côi. Task 4.5 kiểm tuỳ chọn này với Drizzle; nếu không dùng được thì theo cách của change 5: gửi job sau commit, reaper gửi lại job còn thiếu sau 2 phút (#137) — khi đó lỗi sau commit không còn trả 5xx được, chỉ log.
4. Phân loại update (D5–D8) → `receiveMessage` (nhận tin) hoặc ghi nhóm / mã ghép. Câu cố định cần gửi (hướng dẫn ghép, nhóm chưa đăng ký, file…) được **đưa vào hàng đợi** `telegram.send` (pg-boss, gửi sau commit); runner gửi. Webhook trả 200 trong vài chục ms, không gọi Telegram trong request.
5. Update không hỗ trợ / parse lỗi → 200 + log (không có nội dung tin) để Telegram không gửi lại vô hạn.
6. **Update lỗi mãi** (#165, review khi apply): lỗi được đếm ở `channel_update_failures (worker_channel_id, update_id)` trong một giao dịch **riêng** (giao dịch xử lý đã rollback); từ lần thứ 6 chỉ ghi `channel_updates` + log `telegram update dead_letter` (id, số lần) rồi trả 200. Parse bỏ U+0000 khỏi văn bản, tên nhóm, tên, username (PostgreSQL `text` không chứa được), sau khi đã tính vị trí mention.
- `secret_token`: 32 byte ngẫu nhiên, base64url (43 ký tự, nằm trong `[A-Za-z0-9_-]` Telegram cho phép). Chỉ lưu hash; secret gốc chỉ tồn tại lúc gọi `setWebhook`.
- `channel_updates` xoá sau 7 ngày (job dọn của runner).
- *Đã cân nhắc*: một URL chung + phân biệt bằng secret — phải tra theo secret trên mọi bot; URL theo kênh cho biết ngay kênh nào, secret chỉ để xác thực (architecture §5).

### D3. Mỗi worker một bot (#013): luồng gắn bot

`POST /api/workers/:id/channels/telegram { token }` (Owner / Admin, permission `channel.connect` — đã có sẵn cho hàng "Kết nối kênh chat, connector" của ma trận, nên dùng lại thay vì thêm `channel.manage`):

1. Zod: `^\d{5,16}:[A-Za-z0-9_-]{30,64}$`. Worker phải thuộc công ty (404 nếu không), chưa Nghỉ việc (409), chưa có kênh Telegram đang gắn (409).
2. `getMe` (timeout 10 giây). Lỗi 401 → 400 "token không hợp lệ"; hết giờ / mạng → 502 "chưa kiểm tra được token, thử lại". `is_bot` phải true.
3. Chèn `worker_channels` trạng thái `pending` với `bot_external_id` = `getMe.id`. Chỉ mục duy nhất **toàn hệ thống** `(kind, bot_external_id) WHERE status <> 'disconnected'` (RLS không che ràng buộc duy nhất) → vi phạm = 409 "bot này đã được gắn cho một worker khác" (không nêu công ty). Token mã hoá bằng `packages/crypto`.
4. `setWebhook(url = PUBLIC_BASE_URL + /webhooks/telegram/{id}, secret_token, allowed_updates = ['message','my_chat_member'], drop_pending_updates = true, max_connections = 10)`. Thành công → `active` + `AuditEvent channel.connected`. Lỗi → xoá dòng `pending`, trả 502.
5. Phản hồi: `{ botName, botUsername, status, tokenConfigured: true, canReadAllGroupMessages }`; `canReadAllGroupMessages = false` kèm cảnh báo privacy mode (D6).

- **Kiểm tra lại** `POST …/telegram/check`: `getMe` + `getWebhookInfo`; sửa webhook nếu URL lệch; cập nhật tên bot, cờ privacy; kênh `error` → `active` nếu token sống lại.
- **Gỡ bot** `DELETE …/telegram`: `leaveChat` mọi nhóm `pending` / `registered` (sau khi xoá token bot không rời được nữa, và chủ mới của bot sẽ thấy các nhóm cũ — review), `deleteWebhook` (lỗi vẫn tiếp tục), xoá `token_ciphertext`, `status = disconnected`, nhóm sang `left`, `AuditEvent`. Dòng giữ để tra cứu; chỉ mục duy nhất bỏ qua dòng đã gỡ nên bot gắn lại được cho worker khác.
- **Đổi bot** = gỡ rồi gắn (nhóm thuộc bot cũ, không chuyển).
- **Giới hạn số bot cần lưu ý** (trả lời mục còn mở ở architecture §12):
  - BotFather cho **mỗi tài khoản Telegram tối đa 20 bot**. Harry làm hộ (#022) không được tạo bot trên tài khoản của mình cho nhiều khách → hướng dẫn: Admin của khách tạo bot trên tài khoản Telegram của khách (hoặc Harry tạo rồi chuyển quyền sở hữu bot bằng BotFather). Platform không giới hạn số bot mỗi công ty ở MVP.
  - Giới hạn tốc độ tính **theo bot**, nên nhiều worker không chia nhau hạn mức; một worker bận trong một nhóm bị chặn ở 20 tin/phút (D1).
  - Mỗi bot một webhook; `max_connections = 10` đủ cho MVP.

### D4. Mô hình dữ liệu (migration chỉ thêm)

| Bảng / cột | Nội dung |
|---|---|
| `worker_channels` | `id, company_id, worker_id, kind ('telegram'), status (pending/active/error/disconnected), bot_external_id, bot_username, bot_name, token_ciphertext (NULL khi gỡ), webhook_secret_hash, can_read_all_group_messages, error_notified_at, connected_by_member_id, connected_at, disconnected_at, updated_at`. Duy nhất: `(company_id, worker_id, kind) WHERE status <> 'disconnected'`; `(kind, bot_external_id) WHERE status <> 'disconnected'`. |
| `channel_identities` | `id, company_id, member_id, kind, external_user_id, display_name, username, linked_at`. Duy nhất `(company_id, kind, external_user_id)` và `(company_id, kind, member_id)`. |
| `channel_link_codes` | `id, company_id, worker_channel_id, kind, external_user_id, display_name, username, code_hash, expires_at, used_at, created_at`. Xoá sau 1 ngày. |
| `channel_link_attempts` | `company_id, member_id, attempted_at, ok` — đếm nhập sai 10 lần / giờ. |
| `chat_groups` | `id, company_id, worker_channel_id, external_chat_id, title, status (pending/registered/rejected/left), left_reason (rejected / unregistered / pending_limit / pending_expired / kicked / offboarded / disconnected), added_by_external_id, admins_notified_at, decided_by_member_id, decided_at, created_at`. Duy nhất `(worker_channel_id, external_chat_id)`. |
| `channel_group_alerts` | `company_id, hour (timestamptz cắt giờ), sent_at` — PK `(company_id, hour)`: email nhóm mới tối đa 1 lần / giờ / công ty. |
| `channel_updates` | `company_id, worker_channel_id, update_id, received_at`; PK `(worker_channel_id, update_id)`. |
| `chat_conversations` + | `kind` (`web` mặc định), `worker_channel_id`, `external_chat_id`, `chat_group_id`; `member_id` **cho phép NULL** (cuộc trò chuyện nhóm). CHECK: `kind='web'` ⇒ `member_id NOT NULL`; nhóm ⇒ `chat_group_id NOT NULL`. |
| `task_messages` + | `sender_member_id` (ai gửi tin user trong nhóm), `external_message_id` (id tin Telegram, để trả lời vào và nhận ra "trả lời tin của bot"), `delivery_status`, `delivery_error`, `delivery_attempts` (D1a). |

- Mọi bảng mới: `company_id NOT NULL`, khoá ngoại ghép `(company_id, …)`, RLS ENABLE + FORCE như change 5.
- Chỉ mục mở của cuộc trò chuyện: thay `chat_conversations_one_open_uq` bằng hai chỉ mục — web/Telegram 1:1: `(company_id, worker_id, member_id, kind) WHERE status='open' AND chat_group_id IS NULL`; nhóm: `(company_id, chat_group_id) WHERE status='open'`. Bản đang chạy chỉ tạo cuộc trò chuyện web nên vẫn đúng ràng buộc cũ khi rollback (không tham chiếu tên chỉ mục). Đây là đổi chỉ mục, không xoá / đổi tên cột hay bảng.
- Hàm `SECURITY DEFINER`: `app.worker_channel_for_webhook(uuid)` (D2). Mã ghép tra **trong công ty của người nhập** (RLS bình thường), nên không cần hàm định nghĩa riêng.

### D5. Luồng mã ghép tài khoản (FR-05-03)

1. Tin 1:1 từ `external_user_id` chưa có `channel_identities` trong công ty của bot → **không lưu nội dung, không `Task`**. Nếu còn mã chưa dùng, chưa hết hạn cho `(company, kind, external_user_id)` → gửi lại hướng dẫn với mã đó. Nếu không → sinh mã mới, tối đa **5 mã / giờ** mỗi tài khoản chat; quá → chỉ gửi hướng dẫn không mã.
   - Để "gửi lại mã đang còn hạn" mà không lưu mã rõ: mã = HMAC(khoá chính, `code_id`) cắt 8 ký tự; lưu `code_id`, tính lại được khi cần, so khớp bằng hash. *Đã cân nhắc*: lưu mã rõ 10 phút — đơn giản nhưng là bí mật dùng để chiếm danh tính; lưu mã mã hoá bằng `packages/crypto` — tương đương, chọn HMAC vì không cần giải mã.
2. Mã: 8 ký tự bảng `ABCDEFGHJKLMNPQRSTUVWXYZ23456789` (không 0/O, 1/I), hiện dạng `ABCD-EFGH`. Hướng dẫn: "Vào <WEB_ORIGIN>/account/channels, nhập mã ABCD-EFGH trong 10 phút."
   - Trả lời người chưa ghép (hướng dẫn 1:1 hoặc câu "nhắn riêng" trong nhóm) tối đa **1 lần / 30 giây** mỗi (bot, người) (#163, review): bộ đếm trong bộ nhớ, chỉ ghi khi giao dịch commit.
3. Web: `POST /api/me/channel-links/preview { code }` → tên + username Telegram (chưa ghép). `POST /api/me/channel-links { code }` → trong một giao dịch: khoá mã, kiểm hạn, chưa dùng, cùng công ty; chèn `channel_identities` (tài khoản chat đã thuộc người khác → 409; thành viên đã có tài khoản kênh này → thay); `used_at`; `AuditEvent channel_identity.linked`. Sau commit → job gửi xác nhận "Đã ghép với <tên thành viên> (<email che bớt>). Không phải bạn? Báo Admin." qua bot đã sinh mã.
4. Nhập sai: 10 lần / giờ / thành viên → 429 (spec); đếm dưới khoá tư vấn theo thành viên để các lần thử song song không cùng lọt. Mã không tồn tại, hết hạn, đã dùng, công ty khác → cùng một lỗi 400.
5. Ghép theo **công ty**, dùng cho mọi bot worker của công ty. Gỡ: `DELETE /api/me/channel-links/:id` (của mình) hoặc `DELETE /api/members/:id/channel-links/:linkId` (Owner / Admin).
- **Rủi ro lừa đảo**: kẻ xấu nhắn bot lấy mã rồi dụ nhân viên nhập → Telegram của kẻ xấu đóng vai nhân viên. Giảm bằng: bước preview hiện tên Telegram ("Bạn sắp ghép với Telegram **Nguyễn A (@nguyena)**. Đây đúng là bạn?"), tin xác nhận gửi về Telegram, `AuditEvent`, gỡ được ngay.
- Trong nhóm: người chưa ghép gọi bot → chỉ câu "nhắn riêng cho bot để ghép"; **không bao giờ** gửi mã trong nhóm.

### D6. Nhóm, privacy mode, nhận diện "được gọi"

- **Privacy mode**: khi bật (mặc định), Telegram chỉ gửi cho bot lệnh `/x@bot` và tin trả lời tin của bot — **không** gửi tin chỉ mention `@bot` bằng chữ. Để đúng FR-05-04 (mention), Admin phải tắt privacy mode (`/setprivacy` → Disable) **trước khi** thêm bot vào nhóm. Hệ thống đọc `can_read_all_group_messages` từ `getMe` và cảnh báo (không chặn). Hệ quả: bot nhận **mọi** tin nhóm → code bỏ ngay tin không gửi cho worker, **không lưu nội dung**, chỉ đánh dấu `channel_updates`.
- `addressedToWorker` (thuần, `packages/core`, test đơn vị): `entities` có `mention` khớp `@bot_username` (không phân biệt hoa thường) · `text_mention` với `user.id = bot_external_id` · `bot_command` dạng `/x@bot_username` · `reply_to_message.from.id = bot_external_id`. 1:1 luôn true. Phần `@bot_username` bị bỏ khỏi văn bản đưa cho mô hình.
- **Nhóm chưa đăng ký**: `my_chat_member` (bot thành `member` / `administrator`) hoặc tin đầu tiên từ một `chat.id` lạ → chèn `chat_groups` `pending` (nếu chưa có). Mọi tin trong nhóm `pending` / `rejected` / `left` → bỏ, không lưu, không trả lời.
- **Chống spam thêm bot vào nhóm lạ** (review #1 — username bot công khai, ai cũng thêm được):
  - Mỗi bot tối đa **10 nhóm `pending`**. Nhóm thứ 11 trở đi → `left` (`pending_limit`) + job `leaveChat` ngay; **không email, không nói gì** trong nhóm. Đếm dưới khoá tư vấn theo `worker_channel_id` để hai update đồng thời không cùng lọt.
  - Nhóm trong hạn mức: job gửi **một câu** trong nhóm ("Nhóm này chưa được đăng ký cho <worker>. Admin của công ty cần đăng ký trên web.").
  - Email Owner + Admin **gom**: job `telegram.group-alert` chạy trễ tới đầu giờ kế tiếp; `channel_group_alerts (company_id, hour)` bảo đảm tối đa 1 email / giờ / công ty, liệt kê mọi nhóm `pending` có `admins_notified_at IS NULL` rồi đánh dấu.
  - Nhóm `pending` quá **7 ngày** → job dọn hằng ngày đổi sang `left` (`pending_expired`) + `leaveChat`.
  - Admin bị làm phiền vẫn dọn được nhanh bằng "Từ chối" (bot rời) — nhóm đã từ chối mà bị thêm lại → rời ngay, không báo.
- Đăng ký / từ chối / huỷ: `GET /api/workers/:id/channels/telegram/groups`, `POST …/groups/:groupId/register`, `POST …/groups/:groupId/reject`, `POST …/groups/:groupId/unregister` (Owner / Admin). Từ chối / huỷ → job `leaveChat`. Bot bị kick (`my_chat_member` → `left` / `kicked`) → nhóm `left`. Nhóm đổi thành siêu nhóm (`migrate_to_chat_id`) → cập nhật `external_chat_id`.
- Cuộc trò chuyện nhóm: một cuộc mở mỗi `chat_group`, `member_id NULL`; `Task` vẫn có `requested_by_member_id`; gom tin (#124) theo `(conversation, member)` như cũ.

### D7. Kiểm quyền và trạng thái worker

- Tin gửi cho worker từ người đã ghép → `receiveMessage` với `memberId` = `channel_identities.member_id`, `source = 'telegram'`, `clientMessageId` = UUID v5 của `(worker_channel_id, chat.id, message_id)` để dùng lại chống trùng của change 5 (#135).
- `readIntake` / `canChatWith` dùng chung với web; thêm luật **kênh thật**: worker Nháp / Thử việc → câu cố định (spec), dù người gửi có trong danh sách người được giao thử (FR-02-03, CLAUDE.md "không active → không nhận việc từ kênh thật"). Luật nằm trong `evaluateIntake` (thêm tham số `channel: 'web' | 'real'`), test đơn vị.
- Thành viên bị khoá / chưa được giao việc → câu "Bạn chưa được giao việc cho <worker>." (thay cho 403 của web), lưu tin user + câu báo không `Task` (#134).

### D8. Câu cố định và i18n

Mọi câu bot gửi (hướng dẫn ghép, nhóm chưa đăng ký, chưa giao việc, chỉ văn bản, đã gửi riêng, không gửi riêng được, thử việc / nháp, xác nhận ghép) nằm trong file i18n `packages/core` cạnh `noticeText` hiện có; không viết cứng ở adapter.

### D9. Gửi riêng khi dữ liệu không dành cho cả nhóm (#017)

- **Code quyết định, không phải prompt.** Mỗi tool khai báo tĩnh nhãn kết quả `visibility: 'group' | 'private'`. Runner gộp nhãn của mọi kết quả tool trong `Task` → `taskVisibility = private` nếu có một kết quả `private`. Nội dung tin trong nhóm là `group`.
  - Change này: `load_skill` (hướng dẫn chính `SKILL.md` — cách làm việc) nhãn `group`; **`read_skill_file` (file đính kèm: bảng giá, mẫu hợp đồng…) nhãn `private`** (review #4) — nhóm có thể có khách hàng / đối tác chưa ghép tài khoản. *Đã cân nhắc*: bắt Admin xác nhận "mọi người trong nhóm thấy câu trả lời dựa trên kỹ năng" khi đăng ký nhóm — dễ bấm qua, và Admin không kiểm được file nào sẽ được đọc; mặc định `private` an toàn hơn. Cho file đính kèm dùng trong nhóm là cờ theo kỹ năng, để sau nếu khách cần.
  - Connector (change 9) **mặc định `private`**; muốn cho nhóm xem phải là cấu hình rõ của grant (quyết định ở change 9).
- Mô hình được **nâng** lên riêng: kết thúc câu trả lời bằng tool `reply_privately` (hoặc cờ trong kết quả cuối) → riêng. Mô hình **không hạ** được: `private` từ code luôn thắng.
- Đích gửi riêng: cuộc trò chuyện Telegram 1:1 của người giao việc với **bot của worker đó** (tạo nếu chưa có, `kind='telegram'`, `external_chat_id = external_user_id`). Nhóm nhận "Đã gửi riêng cho <tên>." trả lời vào tin giao việc.
- Chỉ một phần tới người giao việc (phần sau lỗi) → nhóm nhận "Đã gửi riêng cho … nhưng chưa gửi được hết. Vui lòng hỏi lại." (review khi apply).
- Telegram từ chối (403 — người đó chưa từng bấm Start với bot này) → nhóm nhận "Không gửi riêng được, hãy nhắn riêng cho bot @<username> rồi hỏi lại." Nội dung **không** vào nhóm và không được giữ lại để gửi sau (tránh gửi trễ ngoài ngữ cảnh); `Task` vẫn kết thúc bình thường.
- Web chat không có nhóm → luôn gửi tại chỗ.
- *Đã cân nhắc*: (a) để mô hình phân loại nhạy cảm — trái luật "quyền trong code"; (b) luôn gửi riêng mọi câu trả lời trong nhóm — an toàn nhưng làm nhóm vô dụng; (c) danh sách từ khoá nhạy cảm — dễ lọt, dễ báo nhầm. Chọn nhãn theo nguồn dữ liệu: biết chắc dữ liệu đến từ đâu, mở rộng tự nhiên khi có connector.

### D10. Lịch sử nhóm đưa cho mô hình (FR-05-07)

30 tin gần nhất của cuộc trò chuyện nhóm (#126) chỉ gồm tin đã lưu (tin gửi cho worker + câu trả lời). Tin `user` có `sender_member_id` ≠ người giao `Task` → bọc `<data source="telegram-group">` (dùng hàm bọc + vô hiệu `</data>` của change 5). Tin được trả lời vào (`reply_to_message.text`) **chưa đưa cho mô hình ở change 6**: khi trả lời tin của bot, tin đó đã nằm trong lịch sử; trả lời tin của người khác (không lưu, #151) để sau nếu khách cần.

### D11. Worker Nghỉ việc

Chuyển sang Nghỉ việc (cùng giao dịch) → đưa job `telegram.leave-groups` cho mọi `chat_groups` `pending` / `registered` của bot; job gọi `leaveChat`, lỗi thì pg-boss thử lại (5 lần, lùi dần); nhóm `left` ngay trong DB nên tin trong nhóm bị bỏ dù Telegram chưa rời. Webhook giữ để 1:1 trả "… đã nghỉ việc." tới khi Owner / Admin gỡ bot (khớp màn hình `worker-profile.html`).

### D12. Màn hình tách sang change 6b

`channel-connect.html` chưa có. Như #128 / #142: change 6 gồm DB, adapter, webhook, API, runner, test; change **6b `add-channel-telegram-ui`** (tab "Kênh chat" của hồ sơ worker + trang "Tài khoản chat" của tôi) propose sau PR vẽ `docs/design/screens/channel-connect.html`. Demo change 6 trên staging: gắn bot bằng `curl` API (script `scripts/telegram-connect.sh` đọc token từ stdin, không nằm trong lịch sử shell), ghép mã bằng API.

### D13. Test bằng Bot API giả

- `TELEGRAM_API_ROOT` cấu hình được; test dựng Fastify giả cài `getMe`, `setWebhook`, `deleteWebhook`, `getWebhookInfo`, `sendMessage`, `sendChatAction`, `leaveChat`, ghi lại mọi lời gọi, giả lập lỗi 401 / 403 / 429. Không gọi Telegram thật trong test (CLAUDE.md).
- Update mẫu (1:1, nhóm mention, nhóm không mention, trả lời tin bot, `my_chat_member`, ảnh, tin sửa) là fixture JSON.
- Ba test bắt buộc + test tách công ty là test tích hợp (Testcontainers) qua route webhook thật + runner với mô hình giả.

## Risks / Trade-offs

- [Privacy mode tắt → bot nhận mọi tin nhóm] → bỏ ngay tin không gửi cho worker, không lưu nội dung, không log nội dung; chỉ lưu `update_id` 7 ngày.
- [Admin quên tắt privacy mode → mention không tới] → cảnh báo khi gắn và khi kiểm tra lại; trả lời tin của bot / lệnh vẫn hoạt động.
- [Lừa ghép tài khoản bằng mã] → preview tên Telegram, tin xác nhận về Telegram, `AuditEvent`, gỡ được (D5).
- [Telegram thay đổi Bot API] → chỉ dùng phương thức ổn định; kiểu từ `grammy/types`; parse Zod bỏ qua trường lạ.
- [Webhook bị dò id] → id là UUID, sai secret → 401, đếm 30 lần sai / phút theo IP + kênh; tra cứu chỉ qua hàm trả đúng một dòng.
- [Bị thêm vào hàng loạt nhóm lạ] → 10 nhóm chờ / bot, email gom 1 lần / giờ / công ty, chờ quá 7 ngày tự rời (D6).
- [Gửi lên Telegram lỗi mà không ai biết] → `delivery_status` + log; màn hình 6b hiện cho người quản lý (D1a).
- [Không thử lại tin `pending` khi runner chết giữa lúc gửi] → chấp nhận mất một tin hơn là gửi trùng; tin sang `failed`, có log.
- [Một worker bận chạm 20 tin/phút trong nhóm] → bộ hẹn giờ theo chat + `retry_after`; câu trả lời dài vẫn chia nhỏ.
- [Đổi chỉ mục cuộc trò chuyện] → tạo chỉ mục mới trước, xoá chỉ mục cũ sau trong cùng migration; bản đang chạy không tham chiếu tên chỉ mục; rollback vẫn đúng vì bản cũ chỉ tạo cuộc trò chuyện web.
- [Gửi riêng thất bại khi người giao việc chưa Start bot] → câu hướng dẫn trong nhóm, không lộ nội dung (D9).

## Migration Plan

1. Migration `0009_channel_telegram.sql` (số theo thư mục hiện tại): bảng mới + RLS, cột mới (NULL / có mặc định), hàm `SECURITY DEFINER`, đổi chỉ mục mở (tạo mới rồi xoá cũ).
2. Deploy api + runner cùng ảnh như 5a; đặt `PUBLIC_BASE_URL` trên staging. Chưa có bot nào → không đổi hành vi web chat.
3. Rollback (`scripts/deploy.sh --rollback`): bản trước chạy được trên schema mới (cột mới có mặc định / NULL, `member_id` NULL chỉ xuất hiện ở cuộc nhóm mà bản cũ không đọc). Webhook Telegram tới bản cũ → 404, Telegram tự thử lại tới 24 giờ; `channel_updates` chống trùng khi bản mới quay lại.
