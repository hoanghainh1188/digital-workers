# Tasks: add-channel-zalo-dm (change 12)

## 0. Thử thực tế Zalo Bot Platform (bắt buộc trước khi code)

Cần một bot Zalo thử (tên bắt đầu bằng "Bot", tạo trong Zalo Bot Creator) và hai tài khoản Zalo cá nhân. Ghi kết quả vào `openspec/changes/add-channel-zalo-dm/zalo-probe.md` (không ghi token). Kết quả nào trái giả định của design → dừng, `/opsx:update` sửa spec / design trước nhóm 1.

- [ ] 0.1 `getMe`, `setWebhook` (secret 48 ký tự chữ + số) tới một URL HTTPS thử, `getWebhookInfo`, `deleteWebhook`: ghi phong bì trả về, header `X-Bot-Api-Secret-Token` nhận được, mã lỗi khi token sai. Xong khi `zalo-probe.md` có mẫu JSON (đã che id) cho từng lời gọi.
- [ ] 0.2 Một tài khoản Zalo nhắn **hai bot khác nhau**: so `from.id` / `chat.id` (D9). Xong khi ghi rõ "giống" hoặc "khác"; "khác" → dừng, phương án B.
- [ ] 0.3 Webhook trả 500 cho một tin: Zalo có gửi lại không, bao nhiêu lần, `message_id` có giữ nguyên không (D4, Risks). Xong khi ghi được số lần gửi lại và khoảng cách (hoặc "không gửi lại").
- [ ] 0.4 `sendMessage` với: 2.000 ký tự ASCII, 2.000 emoji, 2.001 ký tự; văn bản có `**x**` và `<b>x</b>` không có `parse_mode`; tin dạng link (`message.link.received` có `text` không); ảnh, sticker, thoại; thời gian "typing" giữ trên máy. Xong khi ghi được đơn vị đếm ký tự, cách hiện ký tự định dạng, trường của tin link, thời gian typing.
- [ ] 0.5 Bot nhắn tài khoản **chưa từng nhắn bot**: mã lỗi (410 / 422?) (D8). Thêm bot vào một nhóm nếu Zalo cho: ghi `chat_type`. Xong khi ghi được mã lỗi và payload nhóm (hoặc "không thêm được").
- [ ] 0.6 Hạn mức tin / tháng và số bot mỗi tài khoản Zalo (tài liệu / hỏi Zalo / thử tạo bot thứ hai). Xong khi ghi được con số hoặc "chưa rõ" kèm nguồn; số liệu đưa vào 0.2 (Open Questions).

## 1. DB và client Zalo

- [ ] 1.1 Migration chỉ thêm: `approval_via` thêm `zalo`; bảng `zalo_quota_notices (company_id, worker_channel_id, month_key)` khoá chính ba cột, FK `(company_id, worker_channel_id)` → `worker_channels`, RLS theo `app.company_id`, quyền `dw_app` chỉ SELECT / INSERT; bảng `zalo_confirm_failures` theo mẫu `channel_link_attempts` (D7), cùng RLS / quyền, job dọn kênh hằng ngày xoá dòng quá một ngày. Xong khi `pnpm test:int` (packages/db) qua, có test tách công ty cho hai bảng mới và test job dọn.
- [ ] 1.2 `packages/db/src/approvals.ts`, `channels.ts`: đổi các hàm cứng `'telegram'` (`activeTelegramChannel`, `telegramUserIds`, `memberByTelegramUser`, …) thành nhận `kind`; Telegram gọi với `'telegram'`, hành vi không đổi. Xong khi test tích hợp Telegram / approvals hiện có vẫn xanh.
- [ ] 1.3 `packages/channels/src/zalo-client.ts` (D1): `call` + `getMe`, `setWebhook`, `deleteWebhook`, `sendMessage`, `sendChatAction`, phân loại lỗi `invalid_token | quota | forbidden_chat | rejected | server | timeout | network`; base URL cấu hình được; không log URL / token. Lỗi gốc của `fetch` (`TypeError` có `cause`, abort) bị bắt và đổi thành `network` / `timeout`, không ném lại, không gắn / log đối tượng gốc. Xong khi unit test (fetch giả) phủ từng loại lỗi và có test: `fetch` ném lỗi có URL chứa token → kết quả trả về và log bắt được không chứa token.
- [ ] 1.4 `packages/channels/src/zalo-update.ts` (D3): Zod đọc `{ event_name, message }`, phân loại theo bảng D3 (nhóm, bot, văn bản, link, file, không hỗ trợ, lạ), bỏ U+0000, `date` ms → `receivedAt`, khoá chống trùng băm `message_id` (D4). Xong khi unit test phủ đủ các dòng của bảng D3, U+0000 và khoá băm ổn định.
- [ ] 1.5 `packages/channels/src/testing-zalo.ts`: Zalo giả (HTTP cục bộ) ghi lại mọi lời gọi, cấu hình được lỗi theo method (401, 429, 422, 502, mất kết nối). Xong khi có unit test cho chính Zalo giả.

## 2. Adapter và gửi tin

- [ ] 2.1 `packages/channels/src/zalo.ts` (D5): `ChannelAdapter` `kind 'zalo'`, `maxTextLength 2000`, không nhóm / nút / file; gửi theo vòng `pending → delivered | failed` dùng chung với Telegram (tách phần chung nếu cần), chỉ `network` thử lại ≤ 3 lần, kiểm kênh `active` trước mỗi lần gửi, không `parse_mode`; typing lặp 4 giây. Xong khi test với Zalo giả: **tin 4.500 ký tự → 3 tin ≤ 2.000 ghép đúng nguyên văn**, emoji / chữ tổ hợp ở chỗ cắt nằm trọn, 502 → `failed` sau đúng một lần gọi, 429 → `failed` không thử lại, mất kết nối → thử lại rồi `delivered`, bot vừa gỡ → không gọi Zalo.
- [ ] 2.2 401 → kênh `error` + email Owner / Admin một lần (đường Telegram); 429 → ghi `zalo_quota_notices` và email sau commit chỉ khi dòng mới (D10). Xong khi test tích hợp runner: 20 tin 429 trong một tháng → một email, kênh vẫn `active`; 401 → kênh `error`, một email, `Task` không chạy lại.
- [ ] 2.3 Runner: sổ adapter thêm `zalo` (theo `chat_conversations.kind`). Xong khi test tích hợp runner chạy một `Task` nguồn Zalo với mô hình giả và câu trả lời tới đúng `chat_id` trên Zalo giả, không có tin web chat.

## 3. API: gắn bot và webhook

- [ ] 3.1 `PUT / GET / DELETE /api/workers/:id/channels/zalo` và `POST …/zalo/check` (D6), tách phần gọi kênh khỏi `connectBot` / `checkBot` / `disconnectBot` theo `kind`. Xong khi `apps/api/test/zalo.int.test.ts` có: gắn thành công (+ `AuditEvent`, webhook đặt trên Zalo giả), token sai → 400 không lưu, Trưởng phòng / Nhân viên → 403 không gọi Zalo, worker công ty B → 404, bot đang gắn ở công ty B → 409 không nêu công ty, phản hồi không có token / secret, gỡ khi Zalo lỗi vẫn xoá token và chặn webhook.
- [ ] 3.2 `POST /webhooks/zalo/:workerChannelId` (D2): tra kênh `kind = 'zalo'`, so secret băm + `timingSafeEqual`, giới hạn sai secret 30 / phút, giao dịch một khối, dead-letter 5 lần. Xong khi test tích hợp có: **sai / thiếu secret → 401, không tin, không `Task`**; >30 sai / phút → 429 mà tin đúng secret vẫn xử lý; cùng `message_id` hai lần → một tin, lần hai 200; lỗi giữa chừng → 500 không lưu dấu; 5 lần lỗi → lần 6 trả 200 + log `zalo update dead_letter`; tin chứa id công ty B vẫn xử lý trong công ty A; URL webhook Zalo với id kênh Telegram → 401.
- [ ] 3.3 Phân loại tin ở webhook (D3) qua intake chung. Xong khi test tích hợp có: **tin từ nhóm (kể cả của Trưởng phòng đã ghép) → 200, không lưu, không `Task`, Zalo giả không nhận lời gọi nào**; ảnh 1:1 → câu chưa đọc được file; tin không hỗ trợ → bỏ im; worker Thử việc / Nháp / Tạm nghỉ / Nghỉ việc → câu cố định, không gọi mô hình; Nhân viên không được giao → câu chưa được giao việc; người chưa ghép nhắn 3 tin trong 10 giây → `strangerMessages` của worker tăng 3, chỉ một câu hướng dẫn; tin nhóm không đếm; Trưởng phòng phòng mình → `Task` nguồn Zalo; việc khớp quy tắc duyệt → câu "Việc này cần … duyệt", hành động chưa chạy.

## 4. Ghép tài khoản Zalo

- [ ] 4.1 Mã ghép cho người chưa ghép nhắn bot Zalo (luật #163), xác nhận trên web trả `{ kind: 'zalo', displayName, username: null }`, ghép xong bot Zalo nhắn xác nhận (D9). Xong khi test tích hợp có: người lạ nhắn → mã, không `Task`, nội dung không lưu; ghép Zalo không đổi bản ghép Telegram; mã Zalo nhập ở công ty B → 400; tài khoản Zalo đã ghép ở A nhắn bot công ty B → mã mới.

## 5. Duyệt trên Zalo

- [ ] 5.1 `packages/channels/src/zalo-approval.ts` (D7): đọc lệnh `1|2 <mã> [3 số]`, mã xác nhận HMAC theo khung 5 phút (chấp nhận khung trước), khoá dẫn xuất từ `ENCRYPTION_KEY`. Xong khi unit test: mẫu khớp / không khớp (chữ thường, khoảng trắng thừa, ký tự `0 O 1 I`, câu dài có `1 ABCD` ở giữa không khớp), mã xác nhận đúng / sai / hết hạn / khác thành viên / khác `Approval`.
- [ ] 5.2 `sendApproval` của Zalo (tin văn bản có mã, tóm tắt, hạn, cách trả lời, link `https://`), `updateApproval` trả `false`; thứ tự Telegram → Zalo → email khi báo người duyệt và nhắc 24 giờ (D8). Xong khi test tích hợp runner: người chỉ ghép Zalo → tin Zalo, không email; ghép cả hai → chỉ Telegram; Zalo trả 422 → email, nhắc 24 giờ qua email; worker Thử việc → email.
- [ ] 5.3 Xử lý lệnh duyệt ở webhook trước intake, không `Task`, không tới mô hình, `via = 'zalo'`, giới hạn 10 lần sai mã xác nhận / giờ / thành viên / bot đếm trong `zalo_confirm_failures`, câu kết quả nêu mã + tóm tắt. Xong khi test tích hợp có: `1 K7Q2` rồi `1 K7Q2 <đúng>` → duyệt, `via = zalo`, câu "Đã đồng ý · K7Q2 — …" có tóm tắt; `2 K7Q2` → từ chối ngay, câu "Đã từ chối · K7Q2 — …" có tóm tắt; 10 lần sai rồi tạo lại app (giả khởi động lại) → lần đúng thứ 11 vẫn bị chặn, `Approval` vẫn chờ; người khác / bot khác không bị chặn theo; chỉ `1 K7Q2` → vẫn chờ, không `Task`; Nhân viên không có quyền `2 K7Q2` → câu không có quyền + `AuditEvent`, vẫn chờ; người chưa ghép → hướng dẫn ghép; mã của công ty B → "Không tìm thấy…"; việc đã quyết trên web → "Việc này đã được xử lý"; quyết trên Zalo làm tin Telegram của người duyệt khác được sửa.

## 6. Tài liệu và kiểm tra cuối

- [ ] 6.1 `docs/architecture.md`: mục Zalo (D1–D10 rút gọn), bỏ dòng "Duyệt trên Zalo (#021) — cần thử thực tế" và "Giới hạn số bot … Zalo" ở "Còn mở" (thay bằng kết quả nhóm 0); `docs/requirements.md` 0.2 ghi kết quả thử (0.2 – 0.6) thành số mới. Xong khi `openspec validate --all --strict` qua.
- [ ] 6.2 Toàn bộ kiểm tra: `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm test:int`. Xong khi cả bốn xanh.
- [ ] 6.3 Demo trên staging bằng API với bot Zalo thật: gắn bot, ghép tài khoản, giao một việc, nhận câu trả lời > 2.000 ký tự, duyệt một việc bằng `1 <mã>` + xác nhận, gỡ bot. Xong khi ghi kết quả (ảnh chụp đã che thông tin) vào mô tả PR apply.

## Workflow follow-up

- Archive change, đồng bộ spec, đánh dấu ROADMAP mục 12 và đóng issue #13 sau khi PR apply merge.
- Change 6b `add-channel-telegram-ui`: màn "Kênh chat" / "Tài khoản chat" phải gồm cả Zalo (0.2 #253).
