# Thử thực tế Zalo Bot Platform (tasks nhóm 0)

Ngày thử: 2026-12-06. Hai bot thử (`account_type: BASIC`) tạo trong Zalo Bot Creator, một tài khoản Zalo cá nhân. Webhook trỏ tới một máy nhận tạm qua HTTPS (Cloudflare quick tunnel), ghi lại header và thân mỗi lần gọi.

Không có token. Id người dùng, `message_id`, tên hiển thị, URL tệp đã che (`<USER_ID_n>`, `<MSG_ID>`, `<NAME>`, `<URL>`).

## Tóm tắt — điều trái giả định của design

| # | Giả định trong design | Thực tế | Ảnh hưởng |
|---|---|---|---|
| A | D9: `from.id` của một người giống nhau giữa các bot | **Khác nhau theo bot**; id của bot này gửi bằng bot kia → 410 | Phương án B: ghép theo từng bot — đổi spec channel-identity |
| B | Risks / #161: webhook trả 5xx thì kênh gửi lại | **Không gửi lại** (đợi > 15 phút) | Lỗi xử lý = mất tin; cần trả lời người dùng "gửi lại" |
| C | D3: tin link dùng `text ?? link_url` | Tin link **không có `text`**; chữ đi kèm link bị mất | Trả lời cố định, không tạo Task |
| D | D1: lỗi theo HTTP status | HTTP **luôn 200**; lỗi nằm trong `ok` / `error_code` | Client đọc phong bì, không đọc status |
| E | D6: `setWebhook` bắt HTTPS | Zalo **nhận cả `http://`** (ghi đè webhook cũ, `verification.ok: false`) | Code tự kiểm `https:` trước khi gọi |
| F | D2: mọi lần gọi webhook là tin người dùng | `setWebhook` bắn thêm sự kiện `webhook.test` (không có `from` / `chat`) | Trả 200, bỏ qua |
| G | D9: tên bot = `account_name`, username rỗng | `display_name` là tên hiện trong Zalo; `account_name` dạng `bot.XXXXXXXX` | Tên = `display_name`, username = `account_name` |

Khớp giả định: đếm 2.000 ký tự theo **UTF-16** (D5), không có `parse_mode` thì ký tự định dạng hiện nguyên (D5), `typing` giữ ~5 giây (D5 nhắc lại mỗi 4 giây là đủ), header secret đúng tên (D2), `date` của tin tính bằng ms.

## 0.1 Gọi API, phong bì, webhook

- Mọi lời gọi trả **HTTP 200**. Thành công `{"ok":true,"result":…,"error_code":0}`; lỗi `{"ok":false,"description":"…","error_code":N}`.
- Token sai → `error_code` 401 `Unauthorized`. Method không có → 404. `getWebhookInfo` khi chưa đặt webhook → 404.

`getMe`:
```json
{"ok":true,"result":{"id":"<BOT_ID>","account_name":"bot.XXXXXXXX","account_type":"BASIC","can_join_groups":true,"display_name":"Bot thu ngan"},"error_code":0}
```

`setWebhook` (`url`, `secret_token` 48 ký tự chữ + số):
```json
{"ok":true,"result":{"url":"https://<HOST>/webhooks/zalo/probe2","updated_at":0,"verification":{"ok":true,"url":"https://<HOST>/webhooks/zalo/probe2","outcome":"webhook.ok","hint":"Your endpoint responded successfully."}},"error_code":0}
```
- `secret_token`: 8–256 ký tự trong `A-Z a-z 0-9 _ -` (lỗi trả về nêu luật này).
- URL `http://…` được nhận: `ok:true`, `verification.ok:false`, `outcome:"webhook.http.other"`, webhook cũ bị ghi đè.
- Ngay khi đặt, Zalo gọi webhook một lần với `webhook.test` (`date` tính bằng **giây**, không có `from` / `chat`):
```json
{"event_name":"webhook.test","message":{"date":1796564810,"message_id":"webhook-test","text":"Zalo Bot Platform webhook test - please respond with HTTP 200"}}
```

`getWebhookInfo`:
```json
{"ok":true,"result":{"url":"https://<HOST>/webhooks/zalo/probe2","updated_at":1796564810284},"error_code":0}
```

Mỗi lần gọi webhook: `POST`, header `x-bot-api-secret-token` đúng bằng secret đã đặt, `user-agent: Java/21.0.4`. Thân là `{ event_name, message }` trực tiếp (không bọc `result`).

`deleteWebhook`: xem "Dọn dẹp sau thử" cuối file.

## 0.2 Một người, hai bot

Cùng một tài khoản nhắn "id test" tới hai bot:
- `from.id` ở bot 1 ≠ `from.id` ở bot 2 (cả hai dài 20 ký tự). Trong chat riêng `chat.id` = `from.id` ở cả hai bot.
- Bot 2 gửi tới id mà bot 1 thấy (trước khi người đó nhắn bot 2) → `410 "The chat_id is invaild"`.
- Bot 2 gửi tới id bot 2 thấy → `ok`. Bot 1 gửi tới id bot 2 thấy → `410`.

**Kết luận: khác.** Id người dùng theo từng bot (giống "user id theo OA"). → Phương án B ở D9.

## 0.3 Webhook trả 500

Máy nhận trả 500 cho mọi lần gọi; người dùng nhắn "Thu gui lai". Zalo gọi **một lần** (12:54:54Z), **không gửi lại** trong hơn 15 phút theo dõi.

**Kết luận: không gửi lại.** Tin gặp lỗi khi xử lý bị mất. Bảng `channel_update_failures` (#165) vẫn vô hại nhưng không bao giờ đạt lần thứ hai.

## 0.4 Tin vào và tin ra

Tin vào (người dùng → bot), tất cả `chat_type: "PRIVATE"`, `date` tính bằng ms, `message_id` chuỗi 20 ký tự:

| `event_name` | `message_type` | Trường riêng |
|---|---|---|
| `message.text.received` | `CHAT_TEXT` | `text` |
| `message.link.received` | `CHAT_LINK` | `link_url`, `title`, `description`, `thumbnail_url` — **không có `text`** |
| `message.image.received` | `CHAT_PHOTO` | `photo_url`, `caption` |
| `message.sticker.received` | `CHAT_STICKER` | `sticker`, `sticker_url` |
| `message.voice.received` | `CHAT_VOICE` | `voice_url` |
| `message.file.received` | `CHAT_FILE` | `file_url`, `file_name`, `file_size` |

Tin chữ:
```json
{"event_name":"message.text.received","message":{"date":1796561359063,"chat":{"chat_type":"PRIVATE","id":"<USER_ID_1>"},"message_id":"<MSG_ID>","message_type":"CHAT_TEXT","from":{"id":"<USER_ID_1>","is_bot":false,"display_name":"<NAME>"},"text":"Xin chào"}}
```

Tin link — người dùng gõ "xem https://vnexpress.net nhe", Zalo chỉ gửi link và bản xem trước, chữ "xem … nhe" mất:
```json
{"event_name":"message.link.received","message":{"date":1796561367497,"chat":{"chat_type":"PRIVATE","id":"<USER_ID_1>"},"link_url":"https://vnexpress.net/","description":"…","message_id":"<MSG_ID>","message_type":"CHAT_LINK","from":{"id":"<USER_ID_1>","is_bot":false,"display_name":"<NAME>"},"title":"…","thumbnail_url":"<URL>"}}
```

Link không có `https://` (task 3.3, thử 2026-12-07 với bot thật qua bản chạy local): cả "Xem giúp vnexpress.net rồi tóm tắt" và "vnexpress.net" đều đến dưới dạng tin link (`message.link.received`). Zalo tự nhận ra tên miền, nên chữ đi kèm cũng mất. Mỗi tin nhận đúng câu "Zalo không gửi kèm lời nhắn khi tin có link…" và không tạo `Task`.

Tin ra (`sendMessage` không có `parse_mode`):

| Thử | Kết quả |
|---|---|
| 2.000 ký tự ASCII | ok |
| 2.001 ký tự ASCII | 400 "The text must not exceed 2000 characters" |
| 1.999 đơn vị UTF-16 (1.007 code point, có emoji) | ok |
| 2.000 emoji (3.985 đơn vị UTF-16) | bị từ chối |
| `**x**`, `<b>x</b>`, `_x_` | hiện nguyên ký tự (người thử xác nhận trên máy) |
| Tiếng Việt có dấu, emoji | hiện đúng |
| `chat_id` sai | 410 "The chat_id is invaild" |
| `text` rỗng | 400 |

Thành công trả `{"ok":true,"result":{"message_id":"…","date":…,"message_type":"CHAT_TEXT"},"error_code":0}`.

**Đơn vị đếm: UTF-16** (khớp `splitText` hiện có).

`sendChatAction` `typing` → `{"ok":true}`; trên máy hiện khoảng **5 giây**.

## 0.5 Nhắn người chưa từng nhắn bot; nhóm

- Vì id theo từng bot (0.2), bot không có cách nào biết id của người chưa từng nhắn nó. Gửi tới id lấy từ bot khác → **410** (không phải 422). Thực tế: người duyệt chưa nhắn bot Zalo của worker thì không ghép được với bot đó, nên không có đường gửi — rơi về email như D8.
- Nhóm: **chưa thử** — chỉ có một tài khoản Zalo, không tạo được nhóm. `getMe` báo `can_join_groups: true`. Change này bỏ mọi tin có `chat.chat_type` khác `"PRIVATE"` (tin không có `chat`, như `webhook.test`, cũng bỏ), nên không phụ thuộc hình dạng payload nhóm. Thử lại khi làm nhóm (v0.2).

## 0.6 Hạn mức

- Số bot mỗi tài khoản Zalo: **ít nhất 2** (đã tạo được bot thứ hai). Con số tối đa: chưa rõ.
- Hạn mức tin / tháng: **chưa rõ**. Tài liệu bot.zaloplatforms.com không nêu; tìm web (2026-12-06) không thấy số cho Bot Platform (chỉ có số của Zalo OA, không áp dụng). Mã 429 vẫn xử lý như D10. Cần hỏi Zalo trước khi viết hướng dẫn cài bot (#022).

## Dọn dẹp sau thử

`deleteWebhook` trên hai bot thử, tắt máy nhận và tunnel. `deleteWebhook` trả `{"ok":true,"result":{"url":"","updated_at":…},"error_code":0}`; sau đó `getWebhookInfo` trả `url: ""` (không phải 404 như lúc chưa từng đặt).
