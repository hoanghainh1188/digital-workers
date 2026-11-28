# Proposal: add-channel-telegram (change 6)

## Why

Worker mới chỉ trả lời qua web chat (change 5). SME giao việc trong app chat họ đang dùng (0.2 #005), và Telegram là kênh đầu tiên có cả 1:1 lẫn nhóm. Staging có HTTPS công khai (change 5a) nên giờ nhận được webhook Telegram. Sau change này **demo được** worker trả lời trên Telegram (ROADMAP).

## What Changes

- **Gắn bot cho worker** (0.2 #013): Owner / Admin dán token của bot riêng của worker; hệ thống kiểm tra token với Telegram (`getMe`), từ chối bot đã gắn cho worker khác, sinh `secret_token` riêng và đặt webhook `/webhooks/telegram/{workerChannelId}`. Token mã hoá bằng `packages/crypto`, API chỉ trả "đã cấu hình". Gỡ bot: xoá webhook, xoá token.
- **Webhook Telegram**: tra `WorkerChannel` theo id trong URL, so `X-Telegram-Bot-Api-Secret-Token` thời gian hằng, bỏ update trùng, đổi update thành `IncomingMessage` (công ty / worker lấy từ `WorkerChannel`, không từ nội dung).
- **Adapter Telegram** bằng grammY (0.2 #014) cài `ChannelAdapter`: gửi tin (chia ở 4.096 ký tự), báo "đang làm…" (`sendChatAction`), tôn trọng giới hạn tốc độ của Telegram. Runner chọn adapter theo kênh của cuộc trò chuyện.
- **Ghép tài khoản** (FR-05-03): người chưa ghép nhắn bot 1:1 → nhận mã ghép 10 phút; nhập mã trên web → `ChannelIdentity`; bot xác nhận lại trên Telegram. Người chưa ghép **chỉ nhận hướng dẫn, không có `Task`**.
- **Nhóm phải đăng ký** (FR-05-05): bot bị thêm vào nhóm chưa đăng ký → báo Owner / Admin (email + danh sách "Nhóm chờ đăng ký"), nói một câu trong nhóm, **không xử lý tin**. Owner / Admin đăng ký hoặc từ chối (bot rời nhóm).
- **Chỉ phản hồi khi được gọi** (FR-05-04): trong nhóm, chỉ tin mention bot / trả lời tin của bot / lệnh `/…@bot` mới được xử lý; tin khác **bị bỏ, không lưu nội dung**.
- **Gửi riêng** (#017, FR-05-06): code quyết định câu trả lời trong nhóm có phải gửi riêng hay không, theo nhãn của dữ liệu mà `Task` đã đọc; mô hình chỉ được chọn gửi riêng thêm, không hạ được. Nhóm nhận "đã gửi riêng cho …".
- **Tin người khác trong nhóm là dữ liệu** (FR-05-07): trong lịch sử nhóm đưa cho mô hình, chỉ tin của người giao việc là yêu cầu; tin người khác bọc `<data source="telegram-group">`.
- **Worker Thử việc / Nháp không nhận việc trên Telegram** (FR-02-03): bot trả câu cố định; worker Nghỉ việc rời mọi nhóm, 1:1 trả "đã nghỉ việc".
- API cho web: gắn / gỡ / kiểm tra lại bot, danh sách và đăng ký nhóm, nhập mã ghép, xem / gỡ tài khoản chat đã ghép.
- **Màn hình chưa làm ở change này**: `docs/design/screens/channel-connect.html` chưa có. Theo cách #128 / #142, màn hình "Kênh chat" và "Tài khoản chat" thành change **6b `add-channel-telegram-ui`**, propose sau khi vẽ màn hình. Change 6 demo bằng API + bot thật trên staging.

## Capabilities

### New Capabilities
- `channel-telegram`: gắn bot Telegram cho worker, webhook, nhận / gửi tin 1:1 và nhóm, nhóm phải đăng ký, chỉ phản hồi khi được gọi.
- `channel-identity`: ghép tài khoản chat của người dùng với thành viên công ty bằng mã một lần; xem và gỡ tài khoản đã ghép.

### Modified Capabilities
- `channel-adapter`: thêm requirement chọn kênh theo cuộc trò chuyện và khai báo khả năng của kênh Telegram (ADDED, không sửa requirement cũ).
- `worker-runtime`: thêm requirement gửi riêng trong nhóm (#017) và tin người khác trong nhóm là dữ liệu (FR-05-07).
- `worker-lifecycle`: thêm requirement worker Nghỉ việc rời nhóm chat và trả lời "đã nghỉ việc" trên kênh.

## Impact

- **DB** (migration chỉ thêm): bảng `worker_channels`, `channel_identities`, `channel_link_codes`, `chat_groups`, `channel_updates`; cột mới ở `chat_conversations` (`kind`, `worker_channel_id`, `external_chat_id`, `chat_group_id`; `member_id` cho phép NULL cho cuộc trò chuyện nhóm) và `task_messages` (`sender_member_id`, `external_message_id`); hàm `SECURITY DEFINER` tra `WorkerChannel` cho webhook. Mọi bảng có `company_id` + RLS.
- **Code**: `packages/channels` (adapter Telegram, parse update, ghép tài khoản, nhóm), `packages/core` (quyết định gửi riêng, nhận diện được gọi, câu cố định i18n), `packages/db`, `apps/api` (route webhook không cần đăng nhập + route quản lý), `apps/runner` (chọn adapter theo kênh, gửi qua hàng đợi).
- **Thư viện**: `grammy` (đã có trong danh sách). Không thêm thư viện khác.
- **Cấu hình**: `PUBLIC_BASE_URL` (URL HTTPS công khai để đặt webhook), `TELEGRAM_API_ROOT` (mặc định `https://api.telegram.org`; test trỏ vào Bot API giả).
- **Test**: Bot API giả (grammY `apiRoot`) — không gọi Telegram thật trong test; mô hình giả như change 5.
- **Vận hành**: ai tạo bot cần biết giới hạn của BotFather (20 bot / tài khoản Telegram) và phải tắt privacy mode để bot thấy mention trong nhóm.
