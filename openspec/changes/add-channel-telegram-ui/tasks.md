# Tasks: add-channel-telegram-ui (change 6b)

Phần web của change 6 và 12. Không đổi schema, không thêm thư viện. Test không gọi Telegram / Zalo thật: dùng `startFakeTelegram` / `startFakeZalo`. Mọi chuỗi hiển thị nằm trong file i18n. Apply làm hai nửa, mỗi nửa một PR (design D8).

## 1. Nửa 1: API đọc gọn

- [x] 1.1 `GET /api/workers/:id/channels` (D1, spec `channel-telegram` "Xem gọn kênh chat của worker"): quyền `worker.view` cùng phạm vi phòng, qua helper `app.company_id`, một truy vấn. Xong khi test tích hợp:
  - Nhân viên phòng worker → 200, chỉ có `status`, `botName`, `botUsername` mỗi kênh (so khớp đúng danh sách khoá);
  - kênh `disconnected` → `null`;
  - Nhân viên phòng khác → 404;
  - worker công ty B → 404;
  - kênh công ty B không lẫn vào.

## 2. Nửa 1: Tab Kênh chat

- [x] 2.1 `lib/channels.ts` + `i18n/channels.vi.ts`: kiểu `BotView`, `GroupView`, `Brief`; query theo vai trò (D2); bảng mã lỗi → khoá i18n (D4); hàm nhãn trạng thái bot; hàm đếm nhóm. Xong khi unit test:
  - mọi mã trong bảng D4 có câu, mã lạ → câu chung;
  - `privacyWarning` → Cần chỉnh;
  - `warning: 'webhook_unverified'` → Chưa nhận tin thử;
  - đếm 2 đã đăng ký · 1 chờ, bỏ `rejected` / `left`.
- [x] 2.2 Bỏ `profile.tab.channels` khỏi `SOON_TABS`, thêm tab Kênh chat giữ trong URL (`?tab=channels`) như các tab khác.
- [x] 2.3 Thẻ bot cho Owner / Admin (spec "Gắn bot trên web", "Trạng thái bot trên web"):
  - các bước tạo bot, ô token theo D3, Kiểm tra và gắn;
  - mọi trạng thái, số nhóm, Kiểm tra lại;
  - lỗi tại ô token.

  Xong khi test component: sau khi gắn không còn token trong DOM; lỗi `BOT_IN_USE` hiện câu, không hiện mã.
- [x] 2.4 Hộp xác nhận Gỡ bot Telegram (nêu số nhóm) và Zalo (bản ghép giữ khi gắn lại đúng bot) (spec "Kiểm tra lại và gỡ bot trên web"). Xong khi test component: Huỷ không gọi API.
- [x] 2.5 Danh sách nhóm Telegram (spec "Nhóm Telegram trên web"): ba phần, Đã rời gọn lại kèm lý do, Đăng ký / Từ chối, Huỷ đăng ký qua hộp xác nhận, `GROUP_STATE` → báo và nạp lại.
- [x] 2.6 Bản chỉ xem cho Trưởng phòng / Nhân viên (spec "Ai thấy tab Kênh chat"): dùng route 1.1, không nút, không nhóm, không "Gắn từ" / "Token", link "ghép tài khoản chat của bạn" (ở nửa 1 chỉ là chữ, chưa có link vì trang `/chat-accounts` có ở nửa 2 — review PR #131).
- [x] 2.7 Câu theo vòng đời (spec "Kênh chat theo vòng đời worker"): Nháp / Thử việc, Đã nghỉ việc; người chỉ xem không thấy lời mời ghép và câu bảo gỡ bot cho worker đã nghỉ việc.
- [x] 2.8 Chuỗi tiếng Việt trong `channels.vi.ts`; test i18n hiện có xanh.

## 3. Nửa 1: e2e

- [x] 3.1 `e2e-server.ts` (D7): chạy bản giả Telegram / Zalo, đặt `TELEGRAM_API_ROOT`, `ZALO_API_BASE`, `PUBLIC_BASE_URL`; route `__e2e/bots`, `__e2e/telegram-group-pending`. Xong khi e2e cũ vẫn xanh.
- [x] 3.2 e2e Admin:
  - gắn bot Telegram bằng token sai (thấy câu lỗi) rồi token đúng → thẻ Đang chạy;
  - nhóm chờ → Đăng ký → Huỷ đăng ký (qua hộp xác nhận) → Đã rời;
  - gắn bot Zalo → Gỡ bot Zalo qua hộp xác nhận.
- [x] 3.3 e2e vai trò: Nhân viên phòng worker thấy bản chỉ xem (tên bot, @username), không có nút; Admin công ty B mở tab worker công ty A → không tìm thấy; gọi API đọc gọn → 404.
- [x] 3.4 Ảnh chụp tab (đầy đủ / chỉ xem / hộp xác nhận) ở 320, 768, 1024, 1440, không cuộn ngang; axe không lỗi nghiêm trọng (serious / critical).
- [x] 3.5 Kết thúc nửa 1: `openspec validate --all --strict`, `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm test:int`, `pnpm e2e`, `pnpm ci:runner` xanh; PR "half 1 (change 6b)" kèm ảnh chụp.

## 4. Nửa 2: Tài khoản chat

- [ ] 4.1 Route `/chat-accounts`, nhóm thanh bên "Của tôi" với mục Tài khoản chat cho mọi vai trò (D5); bật link "ghép tài khoản chat của bạn" ở tab Kênh chat (`CHAT_ACCOUNTS_ROUTE`).
- [ ] 4.2 Khối ghép (spec "Ghép tài khoản trên web"):
  - ô mã chuẩn hoá (in hoa, bỏ dấu cách / gạch ngang), đủ 8 ký tự mới bật nút;
  - bước xem trước có tên, username, `workerName` (Zalo) và giờ hết hạn;
  - "Không phải tôi" quay lại; Ghép tài khoản.

  Xong khi unit test chuẩn hoá `" k7q2 mz4x "` → `K7Q2MZ4X`.
- [ ] 4.3 Danh sách đã ghép + Gỡ qua hộp xác nhận, trạng thái trống (spec "Tài khoản đã ghép của tôi").
- [ ] 4.4 Lỗi `CODE_INVALID`, `ACCOUNT_TAKEN`, `TOO_MANY_ATTEMPTS` (khoá nút) theo D4 (spec "Câu báo lỗi kênh chat").
- [ ] 4.5 Mục "Tài khoản chat" trong menu hàng thành viên ở trang Người dùng, chỉ khi có `org.manage`; hộp thoại liệt kê và gỡ, xác nhận ghi tên thành viên (D6, spec "Tài khoản chat của người khác").

## 5. Nửa 2: e2e

- [ ] 5.1 `e2e-server.ts`: route `__e2e/link-code` sinh mã ghép như người lạ nhắn bot (D7).
- [ ] 5.2 e2e ghép: Nhân viên dán mã có dấu cách → thấy tên + @username → Ghép → dòng mới trong Đã ghép → Gỡ qua hộp xác nhận; "Không phải tôi" không ghép gì; mã sai → câu lỗi.
- [ ] 5.3 e2e người khác: Admin mở Tài khoản chat của một Nhân viên từ trang Người dùng và gỡ; Trưởng phòng không có mục này; Admin công ty B gọi API tài khoản chat thành viên công ty A → 404.
- [ ] 5.4 Ảnh chụp trang Tài khoản chat (nhập mã / xác nhận / danh sách) ở 320, 768, 1024, 1440; axe không lỗi nghiêm trọng.
- [ ] 5.5 Kết thúc nửa 2: kiểm tra như 3.5; PR "half 2 (change 6b)".

## Workflow follow-up

- Sau khi hai PR merge: `/opsx:archive add-channel-telegram-ui`, đánh dấu ROADMAP 6b ✅.
- Route thay token giữ nhóm: change sau (`requirements.md` mục 5, #326).
