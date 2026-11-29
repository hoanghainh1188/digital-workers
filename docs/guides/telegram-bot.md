# Tạo và gắn bot Telegram cho nhân viên số

> Dành cho Owner / Admin của khách, và cho người làm hộ ở 3–5 khách đầu (0.2 #022).
> Mỗi nhân viên số có **một bot riêng** (0.2 #013). Change 6 chưa có màn hình "Kênh chat"
> (change 6b): gắn bot bằng `scripts/telegram-connect.sh`.

## 1. Tạo bot bằng BotFather

1. Trên Telegram, mở **@BotFather** (có dấu tích xanh) → `/newbot`.
2. Đặt **tên hiển thị** (ví dụ "Minh · Báo giá") và **username** kết thúc bằng `bot`
   (ví dụ `MinhBaoGiaCtyAnPhuBot`).
3. BotFather trả về **token** dạng `123456789:AA…`. Token là mật khẩu của bot: không gửi
   qua chat, không dán vào tài liệu.

**Giới hạn:** mỗi tài khoản Telegram tạo được **tối đa 20 bot** (0.2 #153).
- Bot nên được tạo trên **tài khoản Telegram của khách** (Owner / Admin của khách).
- Khi làm hộ: tạo bot rồi **chuyển quyền sở hữu** cho khách (BotFather → `/mybots` → chọn bot
  → *Transfer Ownership*), để không dùng hết 20 bot của một người cho nhiều khách.

## 2. Tắt privacy mode (bắt buộc nếu dùng trong nhóm)

BotFather → `/setprivacy` → chọn bot → **Disable**. Làm **trước** khi thêm bot vào nhóm
(nếu bot đã ở trong nhóm: xoá bot khỏi nhóm rồi thêm lại).

Khi privacy mode còn bật, Telegram **không gửi** cho bot các tin chỉ gọi `@tên_bot` bằng chữ;
bot chỉ thấy tin trả lời tin của nó (0.2 #151). Hệ thống cảnh báo khi gắn bot, không chặn.
Tin trong nhóm không gọi bot bị bỏ ngay, **không lưu nội dung**.

## 3. Gắn bot cho nhân viên số

Cần: cookie phiên của một Owner / Admin đã đăng nhập web (DevTools → Application → Cookies),
và id của nhân viên số (trong URL hồ sơ `/workers/<id>`).

```bash
DW_SESSION_COOKIE='<cookie>' scripts/telegram-connect.sh https://<tên miền> <id nhân viên số>
```

Dán token khi được hỏi rồi Enter (token không hiện, không vào lịch sử shell). Kết quả có tên bot,
`"status": "active"` và `"privacyWarning"`. Lỗi thường gặp:

| Mã | Nghĩa |
|---|---|
| `TOKEN_INVALID` | Token sai hoặc đã bị đổi trong BotFather |
| `BOT_IN_USE` | Bot đã gắn cho một nhân viên số khác |
| `CHANNEL_EXISTS` | Nhân viên số đã có bot Telegram — gỡ bot cũ trước |
| `TELEGRAM_UNAVAILABLE` | Chưa liên lạc được Telegram — thử lại |
| `PUBLIC_URL_NOT_CONFIGURED` | Máy chủ chưa đặt `PUBLIC_BASE_URL` |

Kiểm tra lại (sửa webhook, cập nhật tên, cờ privacy): `POST /api/workers/<id>/channels/telegram/check`.
Gỡ bot (xoá webhook và token): `DELETE /api/workers/<id>/channels/telegram`.

## 4. Ghép tài khoản người dùng

Mỗi người nhắn **riêng** cho bot lần đầu sẽ nhận **mã ghép 8 ký tự**, hạn 10 phút (0.2 #148),
rồi nhập mã trên web (`/account/channels`, màn hình ở change 6b; trước đó dùng
`POST /api/me/channel-links`). Ghép một lần dùng cho mọi bot của công ty (0.2 #149).
Người chưa ghép chỉ nhận hướng dẫn; bot không làm việc cho họ.

## 5. Nhóm

- Thêm bot vào nhóm → nhóm vào **danh sách chờ**; Owner / Admin nhận email (gom tối đa 1 lần
  mỗi giờ). Bot không xử lý tin nào trong nhóm cho tới khi được **đăng ký**
  (`POST /api/workers/<id>/channels/telegram/groups/<groupId>/register`).
- Không biết nhóm → **từ chối** (bot rời nhóm). Nhóm chờ quá 7 ngày bot tự rời. Mỗi bot có
  tối đa 10 nhóm chờ; quá thì bot rời ngay (0.2 #157).
- Trong nhóm, bot chỉ trả lời khi được **gọi tên** hoặc **trả lời tin của bot**. Câu trả lời
  dùng dữ liệu riêng (ví dụ file bảng giá của kỹ năng) được **gửi riêng** cho người hỏi; nhóm
  chỉ thấy "Đã gửi riêng cho …" (0.2 #152, #160). Người hỏi cần đã nhắn riêng cho bot ít nhất
  một lần (Telegram không cho bot nhắn trước).
