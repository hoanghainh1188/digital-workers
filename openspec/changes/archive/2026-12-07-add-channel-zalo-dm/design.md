# Design: add-channel-zalo-dm (change 12)

## Context

- Khung kênh đã có (change 5, 6, 7): `ChannelAdapter` (`packages/channels/src/types.ts`), `splitText`, intake chung `receiveInTransaction` (ghép tài khoản, quyền giao việc, trạng thái worker, `Task`), webhook Telegram một giao dịch + `channel_updates` + `channel_update_failures` (#161, #165), gửi có `delivery_status` (#159, #164), gửi yêu cầu duyệt qua `sendApproval` / `updateApproval` (change 7, D8, D11), job mang id không mang nội dung.
- DB đã có `zalo` trong `bot_channel_kind`, `chat_conversation_kind`, `task_source`; **chưa** có trong `approval_via`. `channel_identities` khoá theo `(company_id, kind, external_user_id)` và `(company_id, kind, member_id)`.
- Nhiều chỗ còn cứng `'telegram'`: `packages/db/src/approvals.ts` (`activeTelegramChannel`, `telegramUserIds`, `memberByTelegramUser`), `channels.ts`, route `/api/workers/:id/channels/telegram`.
- Màn hình "Kênh chat" / "Tài khoản chat" chưa có (change 6b `add-channel-telegram-ui`, 0.2 #156) → change này chỉ có API, như change 6.

### Zalo Bot Platform — đọc tài liệu (bot.zaloplatforms.com, 2026-12-06)

| Điều | Tài liệu nói | Trạng thái |
|---|---|---|
| Gọi API | `https://bot-api.zaloplatforms.com/bot<TOKEN>/<method>`, POST JSON, phong bì `{ ok, result, error_code, description }` | Đã thử: HTTP **luôn 200**, lỗi chỉ nằm trong `ok` / `error_code` |
| Token | dạng `<số>:<chữ>` (giống Telegram), không hết hạn tới khi đặt lại | Đã đọc |
| `setWebhook` | `url` HTTPS công khai + `secret_token` 8–256 ký tự (bảng chữ không nói) | Đã thử: secret `A-Z a-z 0-9 _ -`; **nhận cả `http://`** (ghi đè webhook cũ); bắn sự kiện `webhook.test` |
| Header secret | `X-Bot-Api-Secret-Token` mỗi lần gọi webhook | Đã đọc |
| Update | `{ event_name, message }`; `message.message_id` (chuỗi), `date` (ms), `from {id, display_name, is_bot}`, `chat {id, chat_type: PRIVATE \| GROUP (beta)}`, `text`… **không có `update_id`** | Đã thử; tin link **không có `text`** |
| Loại tin | `message.{text,image,sticker,voice,file,link,unsupported}.received` | Đã đọc |
| `sendMessage` | `chat_id`, `text` 1–2.000 ký tự (không nói đơn vị), `parse_mode` tuỳ chọn; **không có nút / callback** | Đã thử: đếm **UTF-16**; không `parse_mode` → ký tự định dạng hiện nguyên |
| `sendChatAction` | `typing` (thời gian giữ không nói) | Đã thử: hiện ~5 giây |
| Lỗi | 401 token sai, 410 `chat_id` sai, 422 bot không được nhắn người này, 423 nội dung nhạy cảm, **429 = hết hạn mức tin tháng** (không có `retry_after`), 403 = lỗi máy chủ Zalo, 503 bảo trì | Đã đọc |
| Zalo có gửi lại khi webhook trả 5xx không, bao lâu | Không nói | Đã thử: **không gửi lại** |
| `from.id` cùng một người có giống nhau giữa hai bot không | Không nói | Đã thử: **khác nhau theo bot** |
| Bot có nhắn được người chưa từng nhắn bot không (422) | Không nói rõ | Đã thử: không có id để nhắn; id của bot khác → 410 |
| Số bot mỗi tài khoản Zalo, hạn mức tin / tháng | Không nói | ≥ 2 bot; hạn mức **chưa rõ** (cần hỏi Zalo) |

**Đã thử thực tế API ngày 2026-12-06** (tasks nhóm 0, kết quả và mẫu JSON ở `zalo-probe.md`). Bảy điểm trái giả định ban đầu đã sửa vào các quyết định dưới (D1, D2, D3, D4, D6, D8, D9) và spec bằng `/opsx:update`; 0.2 #255 – #260.

## Goals / Non-Goals

**Goals:**
- Bot Zalo của worker Chính thức nhận việc 1:1 từ người đã ghép tài khoản, trả lời đúng chat, cùng luật quyền, trạng thái worker, chi phí như Telegram.
- Duyệt được ngay trên Zalo mà không có nút (#021), vẫn giữ bước xác nhận Đồng ý (#192) và kiểm quyền trong code.
- Dùng lại tối đa đường Telegram (intake, webhook một giao dịch, chống trùng, trạng thái gửi; Zalo không gửi lại nên không dùng dead-letter, D2); chỗ cứng `'telegram'` đổi sang theo `kind`.

**Non-Goals:**
- Nhóm Zalo (v0.2), file / ảnh, tin thoại.
- Màn hình web (change 6b gồm cả Zalo).
- Lịch chạy gửi kết quả lên Zalo, báo lỗi lịch qua Zalo (nơi nhận vẫn là web chat / Telegram / email) — có thể thêm sau, không cần đổi thiết kế ở đây.
- Đăng nhập web bằng Zalo (#012).

## Decisions

### D1. Client Zalo riêng bằng `fetch`, mỏng (0.2 #014)
`zalo-client.ts`: một hàm `call(token, method, body, { timeoutMs })` POST JSON tới `https://bot-api.zaloplatforms.com/bot${token}/${method}` với `AbortSignal.timeout`, đọc phong bì, trả `{ ok: true, result } | { ok: false, kind, code }` với `kind ∈ { invalid_token (401), quota (429), forbidden_chat (410/422), rejected (4xx khác), server (5xx, 403), timeout, network }`. **Phân loại theo `error_code` trong phong bì, không theo HTTP status** (Zalo trả HTTP 200 cả khi lỗi — `zalo-probe.md` 0.1); HTTP khác 200 hoặc thân không đọc được → `server`. Năm hàm: `getMe`, `setWebhook`, `deleteWebhook`, `sendMessage`, `sendChatAction`. Token chỉ nằm trong URL của lời gọi; lỗi và log **không bao giờ** in URL (log chỉ `method`, `kind`, `code`). Lỗi của `fetch` (vd. `TypeError` có `cause`, lỗi abort) có thể mang URL có token trong `message` / `cause` → client bắt mọi lỗi ngay tại chỗ gọi, chỉ đổi thành `{ kind: 'network' | 'timeout' }`, **không** ném lại, không gắn `cause`, không log hay trả đối tượng lỗi gốc. Test: `fetch` ném lỗi có URL chứa token → kết quả và log bắt được không chứa token.
- *Đã cân nhắc:* adapter Zalo của Chat SDK (bản cộng đồng, không nút, đã loại ở #014); bọc grammY vì API giống Telegram (khác base URL, khác tên trường update, khác lỗi → dễ sai ngầm). Một client 150 dòng dễ kiểm hơn.
- Base URL lấy từ cấu hình (`ZALO_API_BASE`, mặc định URL trên) để test trỏ vào Zalo giả.

### D2. Webhook `/webhooks/zalo/{workerChannelId}` — dùng chung đường Telegram
- Tra kênh bằng `app.worker_channel_for_webhook` sẵn có, thêm điều kiện `kind = 'zalo'` (URL Zalo không dùng được cho kênh Telegram và ngược lại).
- Secret: sinh 48 ký tự `[A-Za-z0-9]` (Zalo cho 8–256 ký tự `A-Z a-z 0-9 _ -`; chỉ dùng chữ và số), chỉ lưu SHA-256. So sánh: băm header nhận được rồi `crypto.timingSafeEqual` với hash đã lưu (hai buffer 32 byte cùng độ dài → thời gian hằng, không lộ độ dài). Thiếu header → băm chuỗi rỗng, vẫn so như thường.
- Sai secret / kênh không có / đã gỡ → 401, giới hạn 30 yêu cầu sai / phút theo IP + kênh (#158, dùng lại bộ đếm hiện có). Đúng secret không giới hạn.
- Thân webhook đọc bằng Zod (`zalo-update.ts`): trường thừa bỏ qua, thiếu trường bắt buộc → coi là tin không đọc được (200, log `zalo update unparsable`, không lưu).
- Thứ tự trong giao dịch giống Telegram (#161): dấu đã nhận → phân loại → intake → job pg-boss. Lỗi → rollback, trả 500.
- **Zalo không gửi lại khi webhook lỗi** (`zalo-probe.md` 0.3) → đường dead-letter của Telegram (#165, `channel_update_failures`) không dùng cho Zalo (không bao giờ có lần thứ hai). Thay vào đó, sau rollback — **chỉ khi đã qua kiểm secret và tìm được kênh đang hoạt động** (sai secret / kênh lạ → 401, không bao giờ gọi Zalo, nên không ai dùng webhook để bắt bot nhắn người khác) — nếu thân update đọc được là tin 1:1 (`chat_type = 'PRIVATE'`, không phải bot) thì gọi `sendMessage(chat.id, "Có lỗi khi nhận tin, vui lòng gửi lại.")` ngoài giao dịch, không chờ kết quả, không lưu gì; câu không chứa nội dung tin. Giới hạn một câu mỗi phút mỗi (kênh, chat) bằng bộ đếm trong bộ nhớ (mất khi deploy chỉ làm có thể thêm một câu, chấp nhận). Log `zalo update failed` (không nội dung). Người dùng chưa ghép cũng nhận câu này: không lộ gì vì không nêu worker hay công ty.
- `event_name = 'webhook.test'` (Zalo gửi ngay khi `setWebhook`, không có `from` / `chat`, `date` tính bằng giây) → 200, không ghi gì, không log cảnh báo.
- **Đếm người lạ cho bộ theo dõi** (change 11 D12): nhánh "người gửi chưa ghép tài khoản" của tin 1:1 Zalo (văn bản, file, lệnh duyệt từ người chưa ghép) gọi `bumpActivity(tx, workerId, 'strangerMessages')` trong cùng giao dịch, **kể cả khi câu trả lời bị giới hạn 30 giây** (#163) — đúng như Telegram (`apps/api/src/channels/webhook.ts`). Tin nhóm, tin bot, tin "không hỗ trợ" không đếm (bị bỏ trước khi biết người gửi là ai trong công ty). Nhờ vậy cảnh báo "người lạ nhắn bot" của worker Chính thức chạy được với bot Zalo.
- *Đã cân nhắc:* route chung `/webhooks/:kind/:id` — tách hai route giữ header và parser riêng rõ ràng, phần giữa (`handleChannelUpdate`) dùng chung.

### D3. Phân loại tin Zalo
| Tin | Xử lý |
|---|---|
| `chat.chat_type !== 'PRIVATE'` (nhóm, giá trị lạ) | 200, không ghi gì kể cả dấu đã nhận, không trả lời (spec "Chỉ chat 1:1") |
| `from.is_bot = true` | bỏ như nhóm |
| `message.text.received` | văn bản → intake (lệnh duyệt D7 trước) |
| `message.link.received` | Zalo **không gửi `text`**, chữ đi kèm link bị mất (`zalo-probe.md` 0.4) → câu cố định "Zalo không gửi kèm lời nhắn khi tin có link. Vui lòng gõ yêu cầu không kèm link, hoặc gửi qua web chat." (không nhờ "gõ thành văn bản": gõ chữ kèm link thì Zalo lại chuyển thành tin link và bỏ hết chữ), qua intake như file (kiểm ghép, giới hạn 30 giây), không `Task`; `link_url` / `title` / `description` không lưu |
| `image / sticker / voice / file` | "chưa đọc được file, vui lòng gửi văn bản" (qua intake để vẫn kiểm ghép tài khoản, giới hạn 30 giây #163) |
| `message.unsupported.received` | 200, bỏ im (Zalo không gửi nội dung, người gửi thuộc nhóm được bảo vệ) |
| `webhook.test` | 200, bỏ im (D2) |
| `event_name` khác | 200, bỏ, log `zalo update ignored` kèm `event_name` |

U+0000 bỏ khỏi `text`, `display_name` (#165). `date` (ms) → `receivedAt`.

### D4. Chống trùng không có `update_id`: băm `message_id` vào `channel_updates`
`channel_updates.update_id` là `bigint`. Với Zalo: `update_id = BigInt.asIntN(64, đầu 8 byte của SHA-256("zalo:" + message_id))`. Khoá chính `(worker_channel_id, update_id)` đã theo từng kênh nên đụng nhau chỉ xảy ra trong một bot (xác suất ~n²/2⁶⁵, bỏ qua được). `channel_update_failures` dùng cùng khoá → dead-letter sau 5 lần (#165) không đổi code.
- *Đã cân nhắc:* thêm cột `update_key text` + chỉ mục mới (migration, hai đường tra), bảng riêng `zalo_updates` (lặp logic). Băm không đổi schema và giữ một đường.
- Zalo không gửi lại khi webhook lỗi (0.3) nên chống trùng chỉ là lớp phòng hờ (Zalo có thể gửi hai lần vì lỗi mạng phía nó — chưa thấy, rẻ để giữ). `message_id` là chuỗi 20 ký tự, khác nhau giữa các tin đã thử.

### D5. Adapter Zalo (`zalo.ts`) theo `ChannelAdapter`
- `kind: 'zalo'`, `maxTextLength: 2000`, `capabilities: { groups: false, buttons: false, files: false }`.
- **Chia tin**: `splitText(text, 2000)` sẵn có — đếm `string.length` (đơn vị UTF-16) và cắt theo grapheme. Một ký tự ngoài BMP (emoji) tính 2 đơn vị, nên nếu Zalo đếm theo code point hay grapheme thì tin vẫn ≤ 2.000; chỉ thiệt nhẹ số ký tự mỗi tin. Thứ tự ưu tiên cắt: đoạn → dòng → câu → khoảng trắng (spec channel-adapter). Không có `parse_mode` → văn bản thường, `**` / `<b>` hiện nguyên.
  - Đã thử (0.4): Zalo **đếm UTF-16** — 2.000 ASCII được, 2.001 bị 400, 2.000 emoji (3.985 đơn vị) bị từ chối. `splitText` theo UTF-16 khớp đúng, không thiệt ký tự nào.
- **Gửi**: dùng lại vòng gửi của Telegram (#159, #164, #162): mỗi phần `pending` → gọi → `delivered` / `failed`; kiểm kênh `active` trước mỗi lần gửi; chỉ `network` (chưa kết nối được) thử lại ≤ 3 lần lùi 1 / 2 / 4 giây. **429 không thử lại** (khác Telegram: Zalo 429 là hết hạn mức tháng, không có `retry_after`). Phần sau không gửi khi một phần đã lỗi (như Telegram).
- **Đang làm…**: `sendChatAction(chat_id, 'typing')` lặp mỗi 4 giây như Telegram tới khi gửi câu trả lời / `Task` dừng; lỗi typing bỏ qua (không chặn việc). Zalo giữ "typing" ~5 giây (0.4) → lặp 4 giây là đủ.
- `replyToExternalId` bỏ qua (Zalo không có trả lời trích dẫn).
- Sổ adapter của runner thêm `zalo` (chọn theo `chat_conversations.kind`).

### D6. Gắn / xem / gỡ bot Zalo
- API: `PUT /api/workers/:id/channels/zalo` (dán token), `GET`, `POST …/zalo/check`, `DELETE`. Quyền `channel.connect` (Owner / Admin), worker công ty khác → 404.
- Kiểm token: regex `^\d+:[A-Za-z0-9_-]+$` rồi `getMe` ≤ 10 giây. `botExternalId = result.id`, `botName = result.display_name` (tên hiện trong Zalo), `botUsername = result.account_name` (dạng `bot.XXXXXXXX`, 0.1). Một bot một worker: chỉ mục `worker_channels_bot_uq (kind, bot_external_id)` sẵn có.
- URL webhook ghép từ cấu hình URL công khai của API; Zalo **nhận cả `http://`** và ghi đè webhook đang chạy (0.1) → code kiểm URL bắt đầu `https://` trước khi gọi `setWebhook`, sai → 500 lỗi cấu hình, không gọi Zalo (cùng kiểm ở `check`).
- Thứ tự như `connectBot` của Telegram (`apps/api/src/channels/bots.ts`): `getMe` → giao dịch giữ chỗ kênh `pending` với token mã hoá (`packages/crypto`, AAD = `tokenAad`) → `setWebhook` (url, secret) → `active`. `setWebhook` lỗi → kênh sang `disconnected`, xoá token (`dw_app` không xoá dòng kênh), 502 `ZALO_UNAVAILABLE`. `connectBot` / `disconnectBot` / `checkBot` tách phần gọi kênh thành tham số theo `kind`, không chép hai bản. Zalo lưu URL kể cả khi tự kiểm webhook lỗi (`result.verification.ok = false`) → coi là gắn được nhưng trả cảnh báo `webhook_unverified`.
- Gỡ: như Telegram (#154) bỏ phần rời nhóm. Worker Nghỉ việc: 1:1 trả "… đã nghỉ việc." tới khi gỡ bot.
- Token cache 5 phút như Telegram, nhưng mỗi lần gửi vẫn đọc trạng thái kênh (#162).

### D7. Duyệt trên Zalo bằng mã ngắn, xác nhận không lưu gì (#021, #192)
**Gửi yêu cầu.** `sendApproval` của Zalo gửi một tin văn bản:
```
Cần anh/chị duyệt · K7Q2
<worker> muốn <loại hành động>: <tóm tắt>
Hạn: 15:30 07/12
Trả lời "1 K7Q2" để đồng ý, "2 K7Q2" để từ chối.
Xem đủ / sửa: https://…/approvals/<id>
```
Không có nội dung hành động đầy đủ (giống tin Telegram). `updateApproval` của Zalo trả `false` (Zalo không sửa được tin) → không cập nhật tin cũ; ai trả lời mã sau đó nhận "Việc này đã được xử lý".

**Đọc lệnh trước intake.** Trong 1:1, sau khi biết người gửi đã ghép và là thành viên đang hoạt động, văn bản khớp đúng mẫu `^\s*([12])\s+([A-HJ-NP-Z2-9]{4})(?:\s+(\d{3}))?\s*$` (không phân biệt hoa thường; bảng mã không có `0 O 1 I`) là **lệnh duyệt**, xử lý trong code, không tạo `Task`, không tới mô hình, không lưu nội dung như tin chat. Không khớp → tin thường. Người chưa ghép gửi lệnh → hướng dẫn ghép (không lộ việc có tồn tại không).

**Tìm việc.** Mã chỉ tìm trong `Approval` **đang chờ** của **worker sở hữu bot** trong công ty của bot (`withCompany`). Không thấy → "Không tìm thấy việc chờ duyệt với mã này." (cùng câu cho mã sai, mã công ty khác, mã của worker khác).

**Quyết.**
- `2 <mã>` → từ chối ngay (một lần gõ như một chạm của Telegram, **không** thêm bước xác nhận — Harry chốt trên PR #93), không lý do; kiểm quyền và "lần bấm đầu thắng" trong cùng hàm quyết của change 7 (`apps/api/src/approvals/inbox.ts`, dùng chung với nút Telegram) với `via = 'zalo'`.
- `1 <mã>` → không quyết; bot trả "Chắc chắn đồng ý K7Q2? Việc này không lấy lại được. Trả lời "1 K7Q2 384" trong 5 phút để gửi." Mã xác nhận = `HMAC-SHA256(key, approvalId | memberId | khung 5 phút)` lấy 3 chữ số; chấp nhận khung hiện tại và khung trước (hạn thực 5–10 phút; câu bot nói "trong 5 phút" là hạn tối thiểu). Vì vậy mỗi lần đoán có 2 mã đúng trong 1.000: với 10 lần sai / giờ, xác suất đoán trúng trong một giờ ≈ 2 % — chấp nhận, vì chỉ người đã ghép, đúng quyền mới tới bước này (review PR #95). Khoá: `deriveKey(ENCRYPTION_KEY, 'zalo-approval-confirm')` (như `deriveLinkKey`). **Không lưu gì** (đúng #192: bước xác nhận không lưu).
  - Người không có quyền nhắn `1 <mã>` → trả ngay "Bạn không có quyền duyệt việc này." + `AuditEvent` (không đưa mã xác nhận cho người không có quyền).
- `1 <mã> <xác nhận>` đúng → quyết Đồng ý với `via = 'zalo'`; sai / hết hạn → "Mã xác nhận không đúng hoặc đã hết hạn. Trả lời "1 K7Q2" để lấy mã mới." Sai mã xác nhận bị giới hạn **10 lần / giờ / thành viên / bot, đếm trong DB** (không đếm trong bộ nhớ API: bộ nhớ mất khi deploy và sai khi chạy nhiều tiến trình, mà không gian chỉ 1.000 mã):
  - Bảng `zalo_confirm_failures (id, company_id, worker_channel_id, member_id, attempted_at)` theo mẫu `channel_link_attempts`: FK `(company_id, worker_channel_id)` → `worker_channels`, `(company_id, member_id)` → `members`, chỉ mục `(company_id, worker_channel_id, member_id, attempted_at)`, RLS theo `app.company_id`, `dw_app` chỉ SELECT / INSERT.
  - Mỗi lệnh `1 <mã> <xác nhận>`: trước khi so mã, đếm dòng của (bot, thành viên) trong 60 phút qua; ≥ 10 → trả "Bạn đã nhập sai quá nhiều lần, thử lại sau một giờ." mỗi lần bị chặn (lần bị chặn không ghi dòng mới; chỉ người đã ghép, đúng quyền mới tới đây nên trả mỗi lần không thành spam) và không so mã. Sai → thêm một dòng **trong cùng giao dịch webhook** (giao dịch vẫn commit vì webhook trả 200). Đúng → không ghi gì.
  - Dọn: job dọn kênh hằng ngày sẵn có (`packages/db/src/channels.ts`, xoá `channel_link_attempts` quá một ngày) xoá thêm dòng `zalo_confirm_failures` quá một ngày.
  - *Chấp nhận:* bảng đếm theo `worker_channel_id` (đổi mỗi lần gắn lại bot, D9) → gỡ rồi gắn lại bot làm bộ đếm sai mã reset. Chỉ Owner / Admin gỡ / gắn được bot nên không dùng được để dò mã; ảnh hưởng không đáng kể (review PR #94).
  - *Đã cân nhắc:* đếm trong bộ nhớ (như giới hạn sai secret) — được cho secret vì không gian 2²⁸⁸ và chỉ chậm kẻ dò; với 1.000 mã, deploy hay thêm tiến trình làm giới hạn vô nghĩa.
- Kết quả **nêu mã và tóm tắt việc**, để người duyệt thấy ngay nếu gõ nhầm sang việc khác và báo người giao việc giao lại (Harry chốt trên PR #93): "Đã từ chối · K7Q2 — <worker> muốn <loại hành động>: <tóm tắt>" / "Đã đồng ý · K7Q2 — <worker> muốn <loại hành động>: <tóm tắt>". Tóm tắt là đúng tóm tắt đã gửi trong tin yêu cầu (không có nội dung hành động đầy đủ). Quyết trên Zalo cập nhật web và Telegram như các nơi khác (change 7).
- *Đã cân nhắc:*
  - **Chỉ link web** (#021 cho phép) — đơn giản nhất nhưng người duyệt phải đăng nhập web trên điện thoại; mã ngắn là lý do chính dùng Zalo. Giữ link làm đường dự phòng và để "sửa".
  - **Đồng ý một chạm `1 K7Q2`** — trái #192 (Đồng ý phải xác nhận); trên Zalo gõ nhầm mã dễ hơn bấm nhầm nút.
  - **Lưu trạng thái "đang chờ xác nhận" trong DB** — thêm bảng và dọn dẹp; HMAC theo khung giờ cho cùng kết quả không lưu gì.
  - **Lệnh dạng chữ (`DONG Y K7Q2`)** — dài, có dấu / không dấu dễ lệch; `1` / `2` đúng như #021.
- Rủi ro "tin thường trùng mẫu lệnh" (người giao việc gõ đúng `1 ABCD` mà không phải lệnh): mẫu rất hẹp (một chữ số + 4 ký tự mã + tuỳ chọn 3 số, không gì khác) và kết quả chỉ là câu "Không tìm thấy việc chờ duyệt…", không mất việc gì.

### D8. Ai nhận yêu cầu duyệt qua đâu
Thứ tự mỗi người duyệt: Telegram (có nút) → Zalo → email, mỗi nơi cần: người đó đã ghép kênh, worker **Chính thức** có bot kênh đó đang hoạt động, tin gửi được. Người duyệt chỉ "đã ghép Zalo" khi có bản ghép với **chính bot Zalo của worker** tạo `Approval` (D9). Zalo trả 410 / 422 / lỗi khác → email thay thế, lời nhắc 24 giờ đi theo nơi đã gửi được (change 7). Lời nhắc qua Zalo là một tin như trên có chữ "Nhắc lại". `approval_via` thêm `zalo` (migration). `packages/db/src/approvals.ts`: `activeTelegramChannel` / `telegramUserIds` / `memberByTelegramUser` thành `activeBotChannel(kind)` / `chatUserIds(kind, botExternalId)` / `memberByChatUser(kind, botExternalId)` (Telegram bỏ qua `botExternalId`).

### D9. Ghép tài khoản Zalo — theo từng bot (phương án B)
**Thử thật (0.2):** cùng một người nhắn hai bot → `from.id` **khác nhau theo bot**; id lấy từ bot này gửi bằng bot kia → 410. Giả định ban đầu (ghép một lần cho mọi bot Zalo của công ty) sai → ghép **theo từng bot**.
- Bản ghép gắn với **bot** (`bot_external_id` = `getMe.id`), **không** với lần gắn (`worker_channels.id`): `connectBot` tạo dòng `worker_channels` mới với id mới mỗi lần gắn (`apps/api/src/channels/bots.ts`, `randomUUID()`), gỡ chỉ đổi dòng cũ sang `disconnected`. Gắn theo id kênh thì gỡ rồi gắn lại cùng bot sẽ bắt mọi người ghép lại và người duyệt âm thầm rơi về email; id người dùng Zalo gắn với bot nên gắn theo bot là đúng.
- Dùng nguyên đường mã ghép (#163, `deriveLinkKey`) với `kind = 'zalo'`. `channel_link_codes` đã có `worker_channel_id` → lúc xác nhận lấy `bot_external_id` của kênh đó ghi vào bản ghép. `channel_link_codes` lưu tên hiển thị (`display_name`), username rỗng; API xác nhận trả `{ kind: 'zalo', displayName, username: null, workerName }` (tên worker để người dùng biết đang ghép với bot nào). Ghép xong bot Zalo nhắn xác nhận.
- **Schema** (`channel_identities`): thêm cột `bot_external_id text NULL`; `CHECK ((kind = 'zalo') = (bot_external_id IS NOT NULL))`. Hai ràng buộc duy nhất `(company_id, kind, external_user_id)` và `(company_id, kind, member_id)` thay bằng bốn chỉ mục duy nhất một phần: hai cái cũ `WHERE kind <> 'zalo'`, và `(company_id, bot_external_id, external_user_id)`, `(company_id, bot_external_id, member_id)` `WHERE kind = 'zalo'`. Không FK (bot không có bảng riêng; `worker_channels` có nhiều dòng cho cùng bot). Bản đang chạy không có dòng `zalo` và không dùng `ON CONFLICT` hay tên ràng buộc trên bảng này (`apps/api/src/channels/links.ts` xoá rồi thêm) → `--rollback` chạy được trên schema mới.
- **Ghép / thay**: ghép Zalo xoá bản ghép cũ của (thành viên, bot) rồi thêm — không đụng bản ghép với bot khác. Kiểm 409 `ACCOUNT_TAKEN` (tài khoản đã thuộc thành viên khác) theo `(kind, external_user_id)` và với Zalo thêm `bot_external_id`. Telegram giữ nguyên theo (thành viên, kind).
- **Tra người gửi** ở webhook Zalo: `(company_id, kind = 'zalo', bot_external_id = worker_channels.bot_external_id của kênh nhận tin, external_user_id = from.id)`. Báo người duyệt qua Zalo (D8): bản ghép có `bot_external_id` = bot Zalo đang hoạt động của worker tạo `Approval`.
- **Gỡ bot**: bản ghép Zalo **giữ nguyên** (Harry chốt trên PR #94) → gắn lại cùng bot thì người đã ghép nhắn được ngay, người duyệt vẫn nhận tin Zalo; thành viên tự gỡ được ở "Tài khoản chat". API "Tài khoản chat" liệt kê mỗi bản ghép Zalo kèm tên worker đang dùng bot (hoặc "bot đã gỡ").
- **Bot chuyển sang worker khác cùng công ty** (gỡ ở worker A, gắn cho worker B): bản ghép đi theo bot — người đã ghép nhắn bot là nhắn worker B. Quyền giao việc / quyền duyệt vẫn kiểm trong code theo worker B, nên bản ghép không cho thêm quyền gì. Bot sang công ty khác: bản ghép theo `company_id` nên công ty mới coi mọi người là chưa ghép.
- Ràng buộc "một tài khoản mỗi kênh" (channel-identity) đổi thành "Zalo: mỗi bot" — MODIFIED trong spec delta.
- *Đã cân nhắc:* ghép một lần rồi tự ánh xạ sang bot khác — Zalo không cho cách nào biết hai id của hai bot là một người (không có số điện thoại, không có id chung). Gắn theo `worker_channel_id` — mất bản ghép mỗi lần gắn lại (xem trên).

### D10. Hết hạn mức tin (429) và token thu hồi (401)
- 401 → kênh `error`, email Owner / Admin một lần (đường Telegram sẵn có).
- 429 → tin `failed`; ghi `zalo_quota_notices (company_id, worker_channel_id, month_key)` khoá chính ba cột, `INSERT … ON CONFLICT DO NOTHING`; chỉ khi thêm được dòng mới gửi email "Bot Zalo của <worker> đã hết lượt gửi tin tháng này" (`vnMonthKey` sẵn có). RLS theo `company_id`. Email gửi sau commit như các email khác.
- *Chấp nhận:* `zalo_quota_notices` theo `worker_channel_id` (đổi mỗi lần gắn lại bot, D9) → gỡ rồi gắn lại bot trong tháng có thể gửi thêm một email hết hạn mức. Không đáng kể (review PR #94).
- *Đã cân nhắc:* đổi kênh sang `error` khi 429 — sai, đầu tháng sau bot gửi lại được; người dùng nghĩ phải gắn lại bot.

### D11. Dữ liệu ngoài là dữ liệu
Tin Zalo của người giao việc là yêu cầu như Telegram 1:1; tên hiển thị Zalo, nội dung link (title / description) không đưa vào mô hình ở change này. Không có nhóm nên không có tin "người khác".

## Risks / Trade-offs

- **[Thử thật mới trên hai bot, một tài khoản]** → nhóm Zalo chưa thử (không đủ tài khoản); change này bỏ mọi tin không `PRIVATE` nên không phụ thuộc payload nhóm. Thử lại ở v0.2.
- **[Ghép theo từng bot]** → người làm việc với nhiều worker Zalo phải ghép nhiều lần (mỗi bot một mã). Giảm: hướng dẫn ghép nêu tên worker; người chỉ dùng một worker không thấy khác biệt.
- **[Zalo không gửi lại khi webhook lỗi — đã thử]** → tin lỗi giữa chừng bị mất. Giảm: một giao dịch (không có tin nửa vời) + câu "Có lỗi khi nhận tin, vui lòng gửi lại." (D2) để người dùng biết mà gửi lại.
- **[Hạn mức tin / tháng nhỏ]** → câu trả lời dài chia 2–3 tin tốn hạn mức nhanh. Giảm: email báo hết hạn mức (D10); con số hạn mức ghi vào hướng dẫn cài bot (#022) khi biết.
- **[Bot chỉ nhắn được người đã nhắn chính bot đó]** → người duyệt chưa ghép với bot của worker nhận email (D8) — đúng như Telegram.
- **[Tin link mất chữ]** → người dán link kèm câu hỏi phải gõ lại yêu cầu không kèm link hoặc dùng web chat. **Worker trên Zalo không nhận được link nào ở change 12** (cần link thì giao việc qua web chat). Chưa biết link không có `https://` (vd. `vnexpress.net`) có bị Zalo chuyển thành tin link không — thử lúc apply (task 3.3), ghi vào `zalo-probe.md`.
- **[Mã xác nhận 3 số dò được]** → chỉ người đã ghép, đúng quyền mới tới được bước này; giới hạn 10 lần sai / giờ đếm trong DB nên không mất khi deploy hay chạy nhiều tiến trình; đây là bước xác nhận ý định, không phải lớp bảo mật (quyền đã kiểm ở mọi lệnh).
- **[Gõ nhầm mã sang việc khác cùng worker]** → `2 <mã sai>` có thể từ chối nhầm việc khác đang chờ của cùng worker. Giảm: mã 4 ký tự không có ký tự dễ nhầm; câu kết quả nêu mã **và tóm tắt việc** nên người duyệt thấy ngay việc nào vừa bị từ chối; từ chối không chạy hành động gì (chỉ mất việc, người giao việc giao lại được).
- **[Nhóm Zalo đang beta]** → `getMe` của bot thử báo `can_join_groups: true`; tin nhóm vẫn bị bỏ ở D3 cho tới v0.2.
- **[Định dạng]** → không gửi `parse_mode`; đã thử: `**x**`, `<b>x</b>` hiện nguyên (0.4).

## Migration Plan

- Một migration: `ALTER TYPE approval_via ADD VALUE 'zalo'`; bảng `zalo_quota_notices` và `zalo_confirm_failures` + policy RLS; `channel_identities` thêm cột `bot_external_id` (NULL được), CHECK và thay hai ràng buộc duy nhất bằng bốn chỉ mục duy nhất một phần (D9) — không xoá / đổi tên cột hay bảng; bản trước không có dòng `zalo` nên mọi bản ghép Telegram vẫn bị chặn trùng như cũ. Bản trước chạy được trên schema mới (bản trước không đọc giá trị / bảng mới) → `scripts/deploy.sh --rollback` an toàn.
- Cấu hình: `ZALO_API_BASE` (mặc định URL thật; test trỏ vào Zalo giả). Webhook cần HTTPS công khai — staging qua Caddy sẵn có.
- Rollback: gỡ các bot Zalo đã gắn trên staging (xoá webhook) trước khi chạy bản trước, vì bản trước không có route `/webhooks/zalo/*` (Zalo nhận 404).

## Open Questions

- Hạn mức tin / tháng và số bot tối đa mỗi tài khoản Zalo: **chưa rõ** sau thử (tài liệu không nêu; tạo được ít nhất 2 bot, 0.2 #260). Chỉ ảnh hưởng hướng dẫn cài bot (#022) và kế hoạch làm hộ khách, không đổi spec hay code — hỏi Zalo trước khi viết hướng dẫn.
- Tin nhóm Zalo trông thế nào (`chat_type`, @nhắc bot, trả lời): chưa thử, để v0.2.
