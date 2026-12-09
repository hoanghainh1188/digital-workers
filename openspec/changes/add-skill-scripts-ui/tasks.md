# Tasks: add-skill-scripts-ui (change 15b)

Phần web của change 15. Không đổi schema, không thêm thư viện. Mọi test dùng **mô hình giả** và **sandbox giả** (`@dw/llm/testing`), không gọi Anthropic. Mọi chuỗi hiển thị nằm trong file i18n. Apply làm hai nửa, mỗi nửa một PR (design D9).

## 1. Nửa 1: API cho màn kiểm duyệt

- [x] 1.1 `ScriptSection` thêm `trialAvailable` (design D5, spec `reviews`). Xong khi test tích hợp: `WORKER_MODEL` Anthropic → `true`; OpenAI → `false` và `POST …/trial-runs` vẫn 409 `sandbox_unavailable`; JSON không có tên mô hình / nhà cung cấp; công ty khác → 404.
- [x] 1.2 Danh sách `GET /api/reviews` đã có `hasScripts` (change 15): chỉ thêm test tích hợp nếu chưa có — `Review` version có script có cờ, `Review` lên chính thức không có, không lẫn công ty.

## 2. Nửa 1: Phần script của màn kiểm duyệt

- [x] 2.1 `lib/reviews.ts`: kiểu cho `ScriptSection`, query chi tiết có `refetchInterval` 2 giây khi có lần `running` và tắt khi không (D1), mutation tải / xoá file giả (thân thô), chạy thử, dừng; bảng ánh xạ mã lỗi → khoá i18n (D3); hàm dịch trạng thái + `errorCode` của lần chạy; tính năm điều kiện từ dữ liệu API; `microVndToVnd` trong `lib/money.ts` (BigInt, làm tròn xuống). Xong khi unit test: hỏi lại bật / tắt đúng; mọi mã của D3 có câu, mã lạ → câu chung; `succeeded` + `tool_error` → "Xong · script báo lỗi"; `failed` + `interrupted` → "Bị gián đoạn"; `"1260999999"` → 1.260đ (làm tròn xuống như `floorVnd`); điều kiện script chỉ tính `viewedByMe` và `countsNow`.
- [x] 2.2 Hàng tab Phát hiện · Script · Chạy thử · Nhật ký cho `Review` có script, giữ tab trong URL (D2); `Review` không có script giữ bố cục cũ; tag Có script trong danh sách; giao kỹ năng đã kiểm duyệt script hiện câu "không cần chạy thử lại" (spec "Tag Có script"). Xong khi test component: hai loại `Review` render đúng bố cục.
- [x] 2.3 Trình xem script (spec "Xem script trên web"): danh sách file có dấu đã xem, mở file → nạp lại chi tiết, số dòng, dòng có cờ tô theo mức + câu phát hiện dưới dòng, công tắc "Chỉ dòng đổi", ≤ 720 px danh sách thành hàng cuộn ngang. Xong khi test component: dòng `print("<b>x</b>")` hiện nguyên văn; Trưởng phòng mở file không làm đổi dấu (API không ghi).
- [x] 2.4 Khối file giả (spec "File giả trên web"): tải từng file, nhãn GIẢ, cảnh báo nước ngoài, kiểm trước `.py` / số file / tổng cỡ (loại khác để API quyết), xoá, báo lỗi 422 tại khối. Xong khi test component: `.py`, file thứ 6 và vượt 10 MB báo lỗi không gọi API; 422 `bad_trial_file` từ API hiện câu loại file không được nhận.
- [x] 2.5 Khối chạy thử + kết quả (spec "Bắt đầu chạy thử trên web", "Theo dõi và dừng chạy thử", "Kết quả chạy thử trên web", "Câu báo lỗi chạy thử"): chọn script, yêu cầu đếm ký tự, chọn file giả, số lần còn lại, sau 202 nạp lại chi tiết ngay để hỏi lại 2 giây bắt đầu luôn (D3), nút tắt kèm câu cho từng lý do, đồng hồ "m:ss / 2:00" từ `startedAt`, Dừng → "Đang dừng…", lần mới nhất mở sẵn + bảng các lần trước, log nguyên văn, link file ra tới `/files/<run>/<file>`, file ra `purged` hiện tên + "Đã xoá khi kiểm duyệt được quyết" không link, "Lần quét cũ — không tính", 402 có link Nạp credit, `review_changed` nạp lại như duyệt.
- [x] 2.6 Khối điều kiện duyệt đầy đủ thêm hai điều script, mỗi điều chưa đủ là nút nhảy tới tab (spec "Duyệt đầy đủ trên web"); sau `review_changed` dấu đã xem / lần chạy cũ không còn tính (spec "Kiểm duyệt đổi khi đang xem").
- [x] 2.7 Người chỉ xem (D4, spec "Người chỉ xem phần script"): ẩn mọi nút thao tác, có câu "Chỉ Owner / Admin chạy thử. Bạn xem được kết quả.", vẫn có link file ra.
- [x] 2.8 Chuỗi tiếng Việt vào `reviews.vi.ts` (nhóm `reviews.script.*`, `reviews.trial.*`); test i18n hiện có xanh (không chuỗi viết cứng).

## 3. Nửa 1: e2e

- [x] 3.1 `e2e-server.ts` (D7; mô hình giả đã mang `provider: 'anthropic'`): `fakeSandbox` (`scripts/tao_phieu.py` xong sau ~1 giây với `phieu-DH-1042.pdf`; `scripts/cham.py` chạy tới khi bị huỷ), job `skill-script.trial` chạy trong tiến trình sau commit và hỏi `stop_requested`. Xong khi e2e cũ vẫn xanh.
- [x] 3.2 e2e Admin (Playwright): gửi version có 2 script → mở từng file `scripts/` (dấu đã xem đổi) → tải `don-hang-gia.xlsx` → chạy thử `tao_phieu.py` → lần chạy hiện Đang chạy ngay sau khi bấm (không nạp lại trang) → trang tự hiện Xong + link file ra tải được → ghi chú + đọc phát hiện → nút Duyệt đầy đủ mở → duyệt; trước bước mở file cuối, nút vẫn tắt và khối ghi còn 1 file.
- [x] 3.3 e2e dừng: chạy thử `cham.py` → đồng hồ chạy → bấm Dừng → hiện Đã dừng, không có file ra, số lần còn lại giảm.
- [x] 3.4 e2e quét lại: đủ năm điều → Admin khác quét lại qua API → bấm Duyệt đầy đủ → câu đã quét lại, file script hiện chưa xem, lần chạy cũ "Lần quét cũ — không tính", nút Duyệt tắt.
- [x] 3.5 e2e vai trò: Trưởng phòng và Nhân viên người gửi mở `Review` có script → thấy script và kết quả chạy thử, **không** có nút tải file giả, Chạy thử, Dừng, Duyệt đầy đủ; tải được file ra của chạy thử.
- [x] 3.6 e2e công ty khác: Admin công ty B mở `/reviews/<id>` công ty A → "Không tìm thấy kiểm duyệt này"; gọi API script, file giả, chạy thử, tải file ra của chạy thử công ty A → 404.
- [x] 3.7 Ảnh chụp màn script / chạy thử đang chạy / kết quả ở 320, 768, 1024, 1440 (không cuộn ngang); axe không lỗi nghiêm trọng (serious / critical) ở các trạng thái đó.
- [x] 3.8 Kết thúc nửa 1: `openspec validate --all --strict`, `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm test:int`, `pnpm e2e`, `pnpm ci:runner` xanh; PR "half 1 (change 15b)" (Refs #116), kèm ảnh chụp.

## 4. Nửa 2: Log việc

- [ ] 4.1 Vẽ trạng thái tab "Việc đã làm" vào `docs/design/screens/worker-profile.html` (một việc mở có 2 lần chạy script, một việc lỗi, trạng thái trống, 320 px) (D6). Xong khi Harry xem bản vẽ trên PR nửa 2 trước khi code tab.
- [ ] 4.2 API `GET /api/workers/:id/tasks?cursor=` (D6, spec `task-log`): qua helper `app.company_id`, quyền Owner / Admin / Trưởng phòng phòng worker, 20 việc / trang, con trỏ `(created_at, id)`, kèm `scriptRuns` + file, không có `log_tail` hay nội dung, không N+1. Xong khi test tích hợp: Nhân viên → 403 + `AuditEvent`; Trưởng phòng phòng khác → 403 + `AuditEvent`; worker công ty B → 404; `SkillRun` / file công ty B không lẫn vào; 45 việc qua 3 trang không trùng / không sót; file đã dọn có `purged`; JSON không có trường nội dung nào (kiểm danh sách khoá).
- [ ] 4.3 `lib/tasks.ts` + `tasks.vi.ts`: kiểu, query phân trang, câu nguồn / trạng thái / lý do dừng (dùng lại câu lý do dừng đã có nếu có); trạng thái lần chạy script dùng **chung** hàm dịch của 2.1 (D3), không viết hàm thứ hai. Xong khi unit test: "Đã dừng" và "Xong · script báo lỗi" ra cùng câu như màn kiểm duyệt.
- [ ] 4.4 Tab Việc đã làm trong hồ sơ worker (spec "Màn log việc", "Lần chạy script trong việc"): bỏ tag "sắp có", chỉ render cho Owner / Admin / Trưởng phòng phòng worker, dòng mở / đóng có `aria-expanded`, Xem thêm, trạng thái trống, link file ra, "Đã xoá sau 90 ngày".
- [ ] 4.5 `e2e-server.ts`: route test-only `POST /__e2e/tasks-with-script-run` ghi `Task` + `SkillRun` + file ra như runner (D7).
- [ ] 4.6 e2e tab: Admin mở tab → mở việc có script bằng bàn phím → thấy script, trạng thái, thời gian, tiền, tải được file ra; Nhân viên không có tab; Admin công ty B gọi API log việc của worker công ty A → 404; ảnh chụp 320 / 768 / 1024 / 1440; axe không lỗi nghiêm trọng.
- [ ] 4.7 Kết thúc nửa 2: kiểm tra như 3.8; PR "half 2 (change 15b)" (Refs #116).

## Workflow follow-up

- Sau khi hai PR merge: `/opsx:archive add-skill-scripts-ui`, đánh dấu ROADMAP 15b ✅.
- Bảng markdown trong web chat: change 15c, issue #119, làm sau 15b (D8, 0.2 #303).
