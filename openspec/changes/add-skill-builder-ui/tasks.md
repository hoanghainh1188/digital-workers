# Tasks: add-skill-builder-ui (change 14b)

Phần web của change 14. Không đổi schema, không thêm thư viện; API chỉ thêm `base` + `diff` cho phiên sửa (design D2). Mọi test dùng **mô hình giả** (`@dw/llm/testing`), không gọi nhà cung cấp mô hình. Mọi chuỗi hiển thị nằm trong `i18n/skill-builder.vi.ts`. Apply làm hai nửa, mỗi nửa một PR (design D12).

## 1. Nửa 1: API và nền

- [ ] 1.1 `sessionView` thêm `base {number, status}` và `diff` (dùng lại `reviews/line-diff.ts`) cho phiên sửa, `null` cho phiên tạo mới (D2, spec `skill-builder` "Thay đổi so với bản gốc ở phiên sửa"). Xong khi test tích hợp: phiên sửa từ v3 chờ duyệt có `base {3, pending}` và +3 −2 sau khi sửa tay bước 3; phiên tạo mới có `base`, `diff` là `null`; người công ty B và Owner cùng công ty gọi id phiên → 404.
- [ ] 1.2 `lib/skill-builder.ts`: kiểu `SessionView`, query `['skill-builder', id]`, mutation cho mọi route của D11 change 14 (file thân thô); hàm thuần: trạng thái màn (start / asking / draft / test / saved / invalid / limit / expired), `capped`, `hasFullFrame`, đếm dấu theo mục, `findMarker` (NFC, "Đầu file"), nhãn tool chạy thử, ánh xạ mã lỗi → khoá i18n. Xong khi unit test: mỗi trạng thái của bản vẽ suy đúng từ một `SessionView` mẫu; `capped` đúng với từng mã `session_cap` / `daily_cap` / `credit_exhausted` và khi `todayLeftVnd = 0`; `trialCount = maxTrials` chỉ tắt chạy thử; `findMarker` chọn đúng dấu đầu tiên của "Các bước" khi "Cần có" cũng có dấu; mã lạ → câu chung.
- [ ] 1.3 `lib/builder-socket.ts` + hook (D3): đăng ký `builder:<id>`, đọc lại khi `subscribed` / frame `builder`, không chồng hai lần đọc, kết nối lại theo backoff, hỏi lại mỗi 5 s khi mất kết nối và `busy`, mã 4401 về đăng nhập; export hằng số dùng chung từ `chat-socket.ts`. Xong khi unit test với socket giả và đồng hồ giả: frame khi đang đọc thì đọc thêm đúng một lần; socket rớt khi `busy` → có lần đọc sau 5 s và dừng khi `busy = false`; kết nối lại → `subscribe` lại; test của `chat-socket.ts` vẫn xanh không sửa.
- [ ] 1.4 Chuỗi màn hình vào `i18n/skill-builder.vi.ts` (khoá `builder.*`): màn Bắt đầu, các bước, trò chuyện, khung bản nháp, kiểm tra, chi phí, rời trang, hết hạn, Đã lưu, chạy thử, nhãn tool. Xong khi test i18n hiện có xanh (không có chuỗi viết cứng trong `components/skill-builder/`).

## 2. Nửa 1: Trang tạo kỹ năng tới bản nháp

- [ ] 2.1 Route `/skills/builder`, trang `pages/skill-builder.tsx` và màn Bắt đầu `start-form.tsx` (D1, spec "Màn Bắt đầu"): đoạn kể 1–20.000 ký tự, 4 gợi ý, chọn file (kiểm loại như nhập `.zip` trước khi tải), ước lượng chi phí, nhắc dữ liệu thật; Bắt đầu = mở phiên → tải file → `start`. Tab "Kể quy trình bằng tiếng Việt" ở thư viện thành link, bỏ "CHANGE 14". Xong khi component test: lỗi 402 / 409 giữ đoạn kể và hiện câu `error.*`; file `.exe` bị từ chối không gọi API; e2e ở 3.4.
- [ ] 2.2 `conversation.tsx` (spec "Trò chuyện và lượt hỏi"): transcript, "Mình hiểu là", câu hỏi kèm "Lượt n / 3", lỗi lượt gần nhất, ô nhắn có `clientMessageId`, nút "Viết luôn", "Trợ lý đang làm…" trong `aria-live`, tắt ô nhắn khi `busy` / `capped`. Xong khi component test: gửi tin đặt `busy` ngay; `writeNow` hoặc lượt 3 ẩn "Viết luôn"; lỗi `reply_error` hiện đúng câu.
- [ ] 2.3 `draft-pane.tsx` tab SKILL.md (spec "Khung bản nháp", "Sửa tay trên web", "Kiểm tra gói trên màn"): tiêu đề / `name`, danh sách 5 mục đủ / thiếu, `SKILL.md` với dấu thiếu `<mark>`, bấm mục thiếu cuộn tới dấu (D7), cây file + dung lượng, thêm / xoá file của phiên tạo mới, danh sách kiểm tra, tên trùng có ô tên mới điền sẵn gợi ý + nút đổi tên (sửa `name` qua `PUT …/draft`), sửa tay với 409 / 422 giữ nội dung đang gõ. Xong khi component test: đổi tên trùng gửi `SKILL.md` có `name` mới và revision đúng; 409 hiện nút tải bản mới; nút Lưu tắt khi tên còn trùng.
- [ ] 2.4 `cost-box.tsx` + trạng thái Chạm trần (D6, spec "Chi phí trên màn", "Chạm trần và hết credit"): chi phí / trần, chạy thử n / 10, còn lại hôm nay, ghi chú theo vai trò, callout và tắt nút khi `capped`, Lưu vẫn bật. Xong khi component test cho Owner và Nhân viên, và cho từng mã chạm trần.
- [ ] 2.5 Rời trang và bỏ phiên (D4, spec "Rời trang khi chưa lưu"): `useBlocker` + hộp thoại `leave-dialog.tsx`, `beforeunload`, nút "Bỏ phiên này". Xong khi e2e: bấm "Thư viện kỹ năng" khi chưa lưu → hộp thoại; Ở lại giữ nguyên; Bỏ phiên → `DELETE` được gọi và thư viện mở; tải lại trang → màn Bắt đầu.
- [ ] 2.6 Phiên hết hạn (D5, spec "Phiên hết hạn"): nhắc sau 1 giờ 45 phút không thao tác, 404 → trạng thái `expired` với bản nháp chỉ đọc, sao chép `SKILL.md`, mở phiên mới. Xong khi component test với đồng hồ giả (nhắc đúng lúc, thao tác thì nhắc tắt) và e2e: xoá phiên qua route test-only rồi gửi tin → màn hết hạn, nút sao chép có nội dung bản nháp.
- [ ] 2.7 Lưu phiên tạo mới tối thiểu (nút **Lưu vào thư viện** → `save`; 409 tên trùng giữ phiên) để e2e nửa 1 đi hết; màn Đã lưu đầy đủ ở 4.3. Xong khi e2e 3.4 thấy kỹ năng Nháp trong thư viện.

## 3. Nửa 1: e2e và kết thúc

- [ ] 3.1 `e2e-server.ts`: hàng đợi trình tạo chạy ngay job `skill-builder.turn` bằng handler của runner với mô hình giả; kịch bản `e2e:hoi-lai` (2 câu hỏi rồi bản nháp đủ 5 mục + 2 bộ dữ liệu giả) (D11). Xong khi `pnpm e2e` hiện có vẫn xanh.
- [ ] 3.2 Route test-only `POST /__e2e/skill-builder/spend {sessionId, vnd}` và `POST /__e2e/skill-builder/expire {sessionId}` (xoá phiên như job dọn) (D11). Xong khi dùng được trong 3.4, không có trong `main.ts`.
- [ ] 3.3 Kiểm tra `findMarker` / đếm dấu khớp `findMissingMarkers` của API: unit test chạy cả hai trên cùng 10 `SKILL.md` mẫu có dấu ở mọi mục và "Đầu file".
- [ ] 3.4 e2e nửa 1 (`e2e/skill-builder.spec.ts`): Nhân viên mở tab "Kể quy trình" → kể (có file) → trả lời lượt 1 → bản nháp đủ 5 mục → tên trùng với kỹ năng đã có → đổi tên → lưu → kỹ năng Nháp trong thư viện; chạm trần (route 3.2) → ô nhắn tắt, Lưu bật; rời trang (2.5); hết hạn (2.6); Owner công ty B không thấy gì của công ty A trong kiểm tra tên. Xong khi spec xanh.
- [ ] 3.5 Kết thúc nửa 1: `pnpm ci:runner` xanh; PR "half 1 (change 14b)" (Refs #109).

## 4. Nửa 2: Chạy thử, Đã lưu, phiên sửa

- [ ] 4.1 `test-pane.tsx` dữ liệu giả (D9, spec "Dữ liệu giả trên web"): tab tắt khi chưa `hasFullFrame`, `radiogroup` bộ dữ liệu có nhãn "GIẢ" và nguồn, hộp thoại thêm / sửa đếm ký tự, xoá, tạo lại bằng trợ lý; lỗi `TEST_DATA_*`. Xong khi component test: bộ thứ sáu → "Tối đa 5 bộ dữ liệu giả."; tab tắt có lý do.
- [ ] 4.2 Chạy thử (D9, spec "Chạy thử trên web"): nút chạy thử bộ đang chọn, kết quả từng bước với nhãn tool và "giả lập", câu trả lời là văn bản thuần, lý do dừng, ghi chú, "n bước · s giây · tiền"; "Đúng" / "Chưa đúng" chỉ ở web (D8); tắt khi `trialCount ≥ maxTrials` hoặc `capped`. Xong khi component test: mọi `builder.stop.*` và `builder.note.scripts_not_run` có câu; câu trả lời có `<b>` hiện nguyên chữ.
- [ ] 4.3 `saved-panel.tsx` (spec "Lưu và trang Đã lưu"): kỹ năng đang là Nháp, các bước gửi duyệt theo vai trò, link mở kỹ năng và link gửi duyệt (màn sửa), không có nút giao; lưu phiên sửa → "đã lưu thành v<n> bản nháp"; 409 `SKILL_CHANGED` giữ phiên. Xong khi component test cho tạo mới và phiên sửa.
- [ ] 4.4 Phiên sửa (D1, D2, spec "Sửa kỹ năng có sẵn trên web", "Đường vào trình tạo"): route `/skills/$id/builder`, nút "Sửa bằng trò chuyện" ở chi tiết kỹ năng (ẩn khi lưu trữ), callout version gốc / đang dùng / version sẽ tạo / `name` không đổi, phần thay đổi theo dòng +n −m, không có chọn file; 404 → "Không tìm thấy kỹ năng". Xong khi component test: kỹ năng lưu trữ không có nút; e2e 5.2.
- [ ] 4.5 Màn sửa kỹ năng chỉ dấu thiếu (D7, spec "Chỉ chỗ còn thiếu khi gửi duyệt"): 422 `missing_sections` → hàng nút theo mục; bấm → chọn đúng dấu trong ô `SKILL.md`. Xong khi component test: `selectionStart` / `selectionEnd` bao đúng dấu của mục bấm; e2e 5.2.

## 5. Nửa 2: e2e và kết thúc

- [ ] 5.1 `e2e-server.ts`: chạy job `skill-builder.trial` bằng handler của runner với mô hình giả; worker giả gọi tool đọc sheet một lần rồi trả lời (D11). Xong khi `pnpm e2e` hiện có vẫn xanh.
- [ ] 5.2 e2e nửa 2: Nhân viên kể → hỏi lại → nháp → chạy thử bộ "Đại lý Hồng Phát" (bước đọc sheet "giả lập") → lưu → màn Đã lưu → kỹ năng Nháp trong thư viện; Owner sửa bằng trò chuyện một kỹ năng có v1 đã duyệt → thay đổi +n −m → lưu thành v2 bản nháp → gửi duyệt bị 422 → bấm mục → dấu được chọn; người công ty B mở `/skills/<id A>/builder` → "Không tìm thấy kỹ năng"; ảnh chụp 320 / 768 / 1024 / 1440 ở các màn Bắt đầu, Hỏi lại, Chạy thử, Chạm trần, Đã lưu, Sửa; không cuộn ngang; axe không lỗi nghiêm trọng. Xong khi spec xanh.
- [ ] 5.3 Kết thúc nửa 2: kiểm tra như 3.5; PR "half 2 (change 14b)" (Refs #109).

## Workflow follow-up

- Merge PR nửa 2, rồi `/opsx:archive add-skill-builder-ui`, ROADMAP 14b ✅.
