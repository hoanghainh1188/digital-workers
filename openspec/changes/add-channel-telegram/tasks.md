# Tasks: add-channel-telegram

## 1. DB: bảng kênh, ghép tài khoản, nhóm

- [ ] 1.1 Migration `0009_channel_telegram.sql` + schema Drizzle: `worker_channels`, `channel_identities`, `channel_link_codes`, `channel_link_attempts`, `chat_groups`, `channel_updates` (company_id, khoá ngoại ghép, RLS ENABLE + FORCE, chỉ mục duy nhất theo design D4); verify `pnpm test:int` migration chạy trên DB trống và trên DB có dữ liệu change 5.
- [ ] 1.2 Cột mới `chat_conversations` (`kind`, `worker_channel_id`, `external_chat_id`, `chat_group_id`, `member_id` NULL + CHECK) và `task_messages` (`sender_member_id`, `external_message_id`); thay chỉ mục mở bằng hai chỉ mục (D4); verify test tích hợp web chat change 5 vẫn xanh và test mới: hai cuộc mở cùng (worker, member) khác `kind` được, cùng `kind` bị từ chối.
- [ ] 1.3 Hàm `app.worker_channel_for_webhook(uuid)` (`SECURITY DEFINER`, một dòng) + wrapper `packages/db`; verify test tích hợp: trả đúng kênh, id lạ trả null, không liệt kê được kênh công ty khác.
- [ ] 1.4 Test tách công ty cho mọi bảng mới: phiên công ty A không đọc / sửa dòng công ty B; chỉ mục `(kind, bot_external_id)` chặn trùng giữa hai công ty; verify `pnpm test:int`.
- [ ] 1.5 Kiểm migration chỉ thêm với `scripts/deploy.sh --rollback` (smoke 5a: bản trước chạy trên schema mới); verify `scripts/deploy-smoke.sh` xanh.

## 2. Core: luật thuần

- [ ] 2.1 `addressedToWorker(update, bot)` (mention, text_mention, `/cmd@bot`, trả lời tin bot; bỏ `@bot` khỏi văn bản) — D6; verify test đơn vị với fixture update.
- [ ] 2.2 `evaluateIntake` thêm `channel: 'web' | 'real'`: Nháp / Thử việc trên kênh thật → câu cố định (D7); verify test đơn vị, test change 5 không đổi.
- [ ] 2.3 Mã ghép: sinh HMAC từ `code_id` + khoá chính, bảng 32 ký tự, định dạng `ABCD-EFGH`, so khớp thời gian hằng (D5); verify test đơn vị (không 0/O/1/I, tính lại ra đúng mã).
- [ ] 2.4 `taskVisibility` gộp nhãn tool + lựa chọn của mô hình, `private` luôn thắng (D9); verify test đơn vị đủ 4 tổ hợp.
- [ ] 2.5 Câu cố định Telegram vào file i18n (D8); verify test snapshot câu, không chuỗi tiếng Việt viết cứng trong `packages/channels` (grep trong test).

## 3. Adapter Telegram + Bot API giả

- [ ] 3.1 Thêm `grammy` vào `packages/channels`; Bot API giả cho test (`packages/channels/src/testing-telegram.ts`, ghi lời gọi, giả lập 401 / 403 / 429) — D13; verify test của chính server giả.
- [ ] 3.2 `createTelegramChannel`: `send` (chia 4.096, `reply_parameters`, lưu `external_message_id`), `sendTyping`, khả năng kênh, cache token 5 phút — D1; verify test: 9.000 ký tự → 3 tin, đúng nguyên văn; khả năng khai báo đúng.
- [ ] 3.3 Giới hạn tốc độ theo chat + `retry_after` khi 429 (tối đa 3 lần); 401 → kênh `error` + email một lần; verify test với server giả.
- [ ] 3.4 Parse update → `IncomingMessage` / sự kiện nhóm / tin không hỗ trợ (Zod tối thiểu, bỏ trường lạ, bỏ tin sửa) — D2, D6; verify test đơn vị với mọi fixture.

## 4. API: gắn bot, nhóm, webhook

- [ ] 4.1 Config `PUBLIC_BASE_URL`, `TELEGRAM_API_ROOT` (Zod, bắt buộc https cho `PUBLIC_BASE_URL` ở production); `.env.example`; verify test config.
- [ ] 4.2 Permission `channel.manage` (Owner, Admin) map vào hàng "Kết nối kênh chat, connector" của ma trận; thêm hàng "Ghép / gỡ tài khoản chat của mình" (mọi vai trò, #149) vào bảng mục 1 requirements **cùng** mapping trong `permissions.test.ts`; verify `pnpm test` (test đối chiếu ma trận).
- [ ] 4.3 `POST/GET/DELETE /api/workers/:id/channels/telegram`, `POST …/check` theo D3 (getMe, unique bot, setWebhook, mã hoá token, `AuditEvent`, không trả token); verify test tích hợp: thành công, token sai 400, trùng bot 409 (không lộ công ty), 403 Trưởng phòng / Nhân viên, 404 worker công ty khác, gỡ khi Telegram lỗi, cảnh báo privacy mode, log không chứa token.
- [ ] 4.4 Route nhóm: liệt kê, đăng ký, từ chối, huỷ đăng ký (D6); verify test tích hợp: Admin đăng ký → mention được xử lý; từ chối → `leaveChat`; Trưởng phòng 403; nhóm công ty khác 404.
- [ ] 4.5 `POST /webhooks/telegram/:workerChannelId` (D2): secret hash + `timingSafeEqual`, bodyLimit, rate limit, `channel_updates`, phân loại, đưa job gửi; verify test tích hợp: sai / thiếu secret 401 không lưu gì; kênh đã gỡ 401; update trùng chỉ một tin; update ghi id công ty B vẫn xử lý ở công ty A.
- [ ] 4.6 **Test bắt buộc — người chưa ghép**: nhắn 1:1 → nhận mã + hướng dẫn, không `Task`, không `CostEntry`, nội dung không lưu; nhắn 10 lần / giờ → tối đa 5 mã; verify test tích hợp với Bot API giả.
- [ ] 4.7 **Test bắt buộc — nhóm chưa đăng ký**: `my_chat_member` vào nhóm lạ → `chat_groups` pending, email Owner + Admin một lần, một câu trong nhóm; mention trong nhóm đó → không lưu, không `Task`, không trả lời; verify test tích hợp.
- [ ] 4.8 **Test bắt buộc — không mention**: tin nhóm đã đăng ký không mention / không trả lời bot → không lưu, không `Task`, không lời gọi `sendMessage`; trả lời tin bot → có `Task`; người chưa ghép mention → câu "nhắn riêng", không mã; verify test tích hợp.
- [ ] 4.9 Quyền và trạng thái worker trên Telegram: Trưởng phòng phòng mình có `Task`; Nhân viên chưa giao → câu chưa giao việc; thành viên bị khoá; worker Thử việc (kể cả người được giao thử) / Nháp / Tạm nghỉ / Nghỉ việc → câu cố định; ảnh → câu chỉ văn bản; verify test tích hợp.

## 5. API: ghép tài khoản

- [ ] 5.1 `POST /api/me/channel-links/preview`, `POST /api/me/channel-links`, `GET /api/me/channel-links`, `DELETE /api/me/channel-links/:id`, `DELETE /api/members/:id/channel-links/:linkId` (D5); verify test tích hợp: ghép thành công + job xác nhận, mã hết hạn / đã dùng 400, 10 lần sai → 429, tài khoản chat của người khác 409, thay tài khoản cũ, Nhân viên xem của người khác 403, Admin gỡ bản ghép công ty khác 404, mã công ty A nhập ở công ty B 400, tài khoản ghép ở A nhắn bot B nhận mã mới.

## 6. Runner: gửi đúng kênh, nhóm, gửi riêng

- [ ] 6.1 Sổ kênh `{ web, telegram }` chọn theo `chat_conversations.kind`; "đang làm…" lặp mỗi 4 giây cho Telegram; verify test tích hợp: `Task` Telegram 1:1 trả lời qua bot, không vào web chat; `Task` 20 giây có `sendChatAction` liên tục; `Task` công ty A không dùng bot công ty B.
- [ ] 6.2 Job `telegram.send` (câu cố định từ api, xác nhận ghép) và job dọn `channel_updates` 7 ngày / `channel_link_codes` 1 ngày; verify test tích hợp.
- [ ] 6.3 Lịch sử nhóm: tin người khác + tin được trả lời vào bọc `<data source="telegram-group">` (D10); verify test với mô hình giả: tin chen lệnh của người khác nằm trong phần dữ liệu; lịch sử chỉ có cuộc nhóm đó của công ty A.
- [ ] 6.4 Gửi riêng (D9): tool giả nhãn `private` → câu trả lời gửi 1:1 cho người giao việc, nhóm nhận "Đã gửi riêng cho …"; mô hình chọn riêng → riêng; mô hình chọn nhóm khi `private` → vẫn riêng; Telegram 403 khi gửi riêng → câu "không gửi riêng được", nội dung không vào nhóm; không có `Approval`; verify test tích hợp.
- [ ] 6.5 Nghỉ việc (D11): job rời nhóm khi worker sang Nghỉ việc, thử lại khi lỗi, nhóm `left` ngay; 1:1 trả "đã nghỉ việc"; Nhân viên cho nghỉ việc 403; verify test tích hợp.

## 7. Tài liệu và staging

- [ ] 7.1 `docs/architecture.md` §5 (privacy mode, gửi riêng theo nhãn, sổ kênh) và §12 (đóng mục giới hạn số bot Telegram); verify `openspec validate --all --strict` và đọc lại diff.
- [ ] 7.2 Hướng dẫn Admin tạo bot (`docs/guides/telegram-bot.md`): BotFather, tắt privacy mode, giới hạn 20 bot / tài khoản, chuyển quyền sở hữu bot khi làm hộ (#022); `scripts/telegram-connect.sh` đọc token từ stdin; verify chạy script với Bot API giả.
- [ ] 7.3 Demo trên staging với một bot thật: gắn bot, ghép tài khoản, chat 1:1, thêm vào nhóm chưa đăng ký → email, đăng ký, mention → trả lời; ghi kết quả vào mô tả PR; verify bằng ảnh chụp / log trong PR.

## Workflow follow-up

- Propose change 6b `add-channel-telegram-ui` sau PR vẽ `docs/design/screens/channel-connect.html`.
- Archive change sau khi merge.
