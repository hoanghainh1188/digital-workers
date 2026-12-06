# Proposal: add-channel-zalo-dm (change 12)

## Why

MVP hứa worker có mặt trên **Zalo 1:1** (0.2 #005, FR-05-02) — app chat SME Việt dùng nhiều nhất — nhưng hiện chỉ có web chat và Telegram. Khung kênh (`ChannelAdapter`, ghép tài khoản, gửi tin có trạng thái, webhook một giao dịch) đã có từ change 6 và 7, nên Zalo chủ yếu là một client mới cộng phần duyệt không có nút (0.2 #021).

## What Changes

- **Client Zalo Bot Platform riêng bằng `fetch`** (0.2 #014) trong `packages/channels`: `getMe`, `setWebhook`, `deleteWebhook`, `sendMessage`, `sendChatAction`. Không thêm thư viện. Chỉ dùng API bot chính thức (0.2 #008).
- **Gắn / xem / gỡ bot Zalo cho worker** (Owner / Admin) qua API, giống Telegram: dán token → `getMe` (10 giây) → đặt webhook với secret mới → lưu token mã hoá; một bot chỉ thuộc một worker; gỡ = xoá webhook + xoá token. Không có màn hình ở change này (màn "Kênh chat" là change 6b, sẽ gồm cả Zalo).
- **Webhook `/webhooks/zalo/{workerChannelId}`**: so `X-Bot-Api-Secret-Token` bằng so sánh thời gian hằng (chỉ lưu SHA-256), giới hạn yêu cầu sai secret, chống trùng theo `message_id`, xử lý trong một giao dịch — dùng lại đường Telegram. Zalo **không gửi lại** tin khi webhook lỗi (đã thử) → lỗi xử lý thì bot nhắn người gửi "Có lỗi khi nhận tin, vui lòng gửi lại." thay cho dead-letter. Sự kiện `webhook.test` của Zalo được bỏ qua.
- **Người lạ nhắn bot Zalo được đếm** cho bộ theo dõi sau chính thức (change 11) như Telegram.
- **Chỉ 1:1**: tin có `chat_type` khác `PRIVATE` bị bỏ (200, không lưu, không trả lời). Nhóm Zalo để v0.2.
- **Chỉ văn bản**: ảnh / sticker / thoại / file → "chưa đọc được file"; tin link (Zalo chỉ gửi link, bỏ chữ đi kèm — đã thử) → câu cố định nhờ gõ yêu cầu không kèm link hoặc dùng web chat (worker trên Zalo không nhận được link ở change này); tin "không hỗ trợ" của Zalo bị bỏ im.
- **Ghép tài khoản Zalo theo từng bot** bằng mã ghép như Telegram (Zalo cấp id người dùng khác nhau cho mỗi bot — đã thử); web hiện tên hiển thị Zalo và tên worker để xác nhận.
- **Chia tin 2.000 ký tự** bằng `splitText` sẵn có (đếm theo đơn vị UTF-16, không vượt giới hạn dù Zalo đếm theo đơn vị nào).
- **Duyệt trên Zalo theo #021**: bot nhắn riêng người duyệt mã việc, tóm tắt, hạn, cách trả lời và link hộp duyệt web. Người duyệt trả lời `2 K7Q2` để từ chối (một lần gõ, không xác nhận); `1 K7Q2` để đồng ý → bot hỏi lại kèm mã xác nhận 3 số → trả lời `1 K7Q2 384` mới quyết (giữ bước xác nhận #192, không lưu gì). Kiểm quyền trong code như Telegram. Câu kết quả nêu mã và tóm tắt việc. Sai mã xác nhận tối đa 10 lần / giờ, đếm trong DB. Người duyệt ghép cả hai kênh → ưu tiên Telegram (có nút).
- **Lỗi gửi riêng của Zalo**: 401 → kênh lỗi + email; 429 (hết hạn mức tin của tháng) → tin gửi lỗi, không thử lại, email Owner / Admin một lần mỗi tháng mỗi bot.
- **Bước 0 bắt buộc trước khi code: thử thực tế API** với bot Zalo thật — **đã xong 2026-12-06** (`zalo-probe.md`); các điểm trái giả định đã sửa vào spec / design (0.2 #255 – #260).

## Capabilities

### New Capabilities
- `channel-zalo`: bot Zalo của worker trong chat 1:1 — gắn / gỡ bot, webhook, chỉ 1:1 và văn bản, người giao việc, theo dõi gửi tin, lỗi token / hết hạn mức, duyệt bằng mã ngắn.

### Modified Capabilities
- `channel-adapter`: thêm requirement "Khả năng của kênh Zalo" (không nhóm, không nút, không file, 2.000 ký tự) — chỉ ADDED.
- `channel-identity`: thêm requirement "Ghép tài khoản Zalo" (theo từng bot); sửa "Mỗi người một tài khoản mỗi kênh" để Zalo tính theo bot (MODIFIED, chép đủ kịch bản cũ).
- `approval-inbox`: sửa requirement "Báo người duyệt" để thêm Zalo vào thứ tự Telegram → Zalo → email (MODIFIED, chép đủ kịch bản cũ).

## Impact

- **DB**: một migration chỉ thêm: giá trị `zalo` cho enum `approval_via`; bảng `zalo_quota_notices` (công ty, kênh, tháng) để email hết hạn mức một lần; bảng `zalo_confirm_failures` đếm lần sai mã xác nhận duyệt (10 / giờ / thành viên / bot, đếm trong DB); `channel_identities` thêm cột `bot_external_id` (chỉ dùng cho Zalo; bản ghép đi theo bot, không mất khi gỡ rồi gắn lại) và đổi hai ràng buộc duy nhất thành chỉ mục một phần (design D9). `worker_channels`, `chat_conversations`, `tasks`, `channel_identities` đã có `zalo` trong enum. Chống trùng dùng `channel_updates` sẵn có với khoá số lấy từ băm `message_id` (design D4), không đổi cột.
- **`packages/channels`**: `zalo-client.ts`, `zalo-update.ts`, `zalo.ts` (adapter), `zalo-approval.ts` (đọc lệnh `1|2 <mã> [xác nhận]`), `testing-zalo.ts` (Zalo giả); `index.ts`.
- **`apps/api`**: `routes/channels.ts` (gắn / xem / kiểm tra / gỡ bot Zalo, webhook), `channels/webhook.ts` + `channels/bots.ts` (dùng chung với Telegram theo `kind`), `channels/links.ts` (xác nhận ghép hiện tên Zalo), duyệt bằng lệnh văn bản trong `approvals/`.
- **`apps/runner`**: sổ adapter thêm `zalo`; gửi yêu cầu duyệt qua Zalo; email hết hạn mức.
- **`packages/db`**: `channels.ts`, `approvals.ts` (tra kênh / tài khoản theo `kind`, không còn cứng `telegram`).
- **Không đổi**: lịch chạy (nơi nhận vẫn là web chat / Telegram), báo lỗi lịch, nhóm.
- **Thư viện**: không thêm.
- **Tài liệu**: 0.2 #246 – #260; `zalo-probe.md`; `docs/architecture.md` mục Zalo và "Còn mở"; ROADMAP khi archive.
- **Test**: unit (đọc update, chia tin 2.000, đọc lệnh duyệt, mã xác nhận), tích hợp với Zalo giả (sai secret, trùng, nhóm bị bỏ, ghép tài khoản, duyệt bằng mã, tách công ty, lỗi 401 / 429).
