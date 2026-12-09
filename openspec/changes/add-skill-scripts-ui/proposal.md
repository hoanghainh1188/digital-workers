## Why

Change 15 `add-skill-scripts` đã làm xong API + job cho kỹ năng có script (#286), nhưng web chưa có gì: Owner / Admin không xem được script, không tải được file giả, không chạy thử được, nên không bao giờ đủ hai điều kiện script của duyệt đầy đủ (#295) — kỹ năng có script hiện chỉ duyệt được bằng gọi API tay. `SkillRun` của worker thật cũng chỉ có trong DB (#298), người quản lý không thấy script đã chạy gì, bao lâu, tốn bao nhiêu.

## What Changes

- **Màn kiểm duyệt có script** (theo `docs/design/screens/review-script.html`), trong trang `/reviews/$id` hiện có:
  - danh sách file `scripts/` với dấu đã xem / chưa xem của người đang xem;
  - trình xem script: số dòng, dòng bị bộ quét gắn cờ kèm câu phát hiện, phần khác so với version đang dùng; nội dung hiện nguyên văn dạng chữ;
  - khối **Chạy thử**: tải lên / xoá file giả (nhãn GIẢ, cảnh báo dữ liệu ra nước ngoài), chọn script, yêu cầu bằng chữ tuỳ chọn (≤ 2.000 ký tự), chọn file giả, số lần chạy thử còn lại;
  - theo dõi lần chạy đang chạy (hỏi lại mỗi 2 giây), nút **Dừng**, kết quả từng lần: trạng thái, thời gian, tiền, log, link tải file ra; lần chạy của lần quét cũ ghi "không tính";
  - khối điều kiện duyệt đầy đủ thêm 2 điều (đã mở mọi file `scripts/`, có lần chạy thử Xong ở lần quét hiện tại); nút **Duyệt đầy đủ** chỉ mở khi đủ năm điều;
  - câu báo tiếng Việt cho mọi lỗi / giới hạn: quét lại (409 `review_changed`), sandbox không chạy được (`sandbox_unavailable`), hết lượt chạy thử, đang có lần chạy, hết credit, file giả sai loại / quá cỡ, yêu cầu quá dài, quá thời gian, quá dung lượng ra, bị gián đoạn;
  - Trưởng phòng / người gửi: chỉ xem (script, phát hiện, kết quả chạy thử, tải file ra của chạy thử), **không có** nút tải file giả, chạy thử, dừng, duyệt.
- Tag **Có script** ở danh sách kiểm duyệt.
- **Tab "Việc đã làm"** trong hồ sơ worker (log việc không nội dung, #127): danh sách `Task` mới nhất trước, mở một việc ra thấy các `SkillRun` của nó (script, trạng thái, thời gian, tiền, file vào / ra, link tải file ra). Đây là "chi tiết việc" của #298; không thêm trang mới.
- **API mới** `GET /api/workers/:id/tasks` (phân trang, không có nội dung tin) cho tab trên. API chi tiết `Review` thêm cờ `trialAvailable` (mô hình chạy thử có chạy được sandbox không) để khoá sẵn khối chạy thử thay vì đợi 409.
- e2e server chạy được job chạy thử với **sandbox giả** (như mô hình giả), không gọi Anthropic.
- **Không làm** (để sau): bảng markdown trong web chat (đang hiện chữ thô) — change riêng; xem / tải file giả; trang chi tiết việc riêng; cập nhật đẩy qua WebSocket.

## Capabilities

### New Capabilities
- `task-log`: log việc của worker trên web (tab "Việc đã làm"): ai xem, dữ liệu mỗi `Task` (không nội dung), các `SkillRun` của việc và file của chúng, tách công ty.

### Modified Capabilities
- `review-screen`: thêm phần script của màn kiểm duyệt (danh sách / trình xem script, file giả, chạy thử, theo dõi, dừng, kết quả, câu báo lỗi), tag Có script, người chỉ xem phần script; "Duyệt đầy đủ trên web" thêm hai điều kiện script.
- `reviews`: "Dữ liệu script trong Review" thêm cờ chạy thử dùng được (`trialAvailable`).

## Impact

- `apps/web`: `pages/reviews.tsx` + `components/reviews/*` (thành phần script mới), `pages/worker-profile.tsx` + `components/workers/*` (tab mới), i18n `reviews.vi.ts`, `workers.vi.ts` (hoặc file mới `tasks.vi.ts`), dùng `files.vi.ts` cho câu tải file.
- `apps/api`: route mới `GET /api/workers/:id/tasks` + service; `reviews/scripts.ts` thêm `trialAvailable`. Test tích hợp tách công ty và phân quyền.
- `apps/api/test/e2e-server.ts`: chạy job `skill-script.trial` trong tiến trình với sandbox giả từ `@dw/llm/testing`.
- `docs/design/screens/worker-profile.html`: vẽ thêm trạng thái tab "Việc đã làm" trước khi code tab.
- Không thêm thư viện. Không đổi schema DB (dùng `tasks`, `skill_runs`, `skill_run_files` đã có).
- Quyết định mới ghi vào `docs/requirements.md` 0.2 #299 – #303.
