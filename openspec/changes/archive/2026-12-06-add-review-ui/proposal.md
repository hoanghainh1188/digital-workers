# Proposal: add-review-ui (change 11b)

## Why

Change 11 (`add-review-and-scanner`) đã có bộ quét, `Review`, API duyệt nhanh / đầy đủ, job theo dõi và email, nhưng tách giao diện sang change này (0.2 #228). Hiện Owner / Admin không có chỗ đọc phát hiện và quyết `Review`; các nút cũ trên web (lên chính thức, duyệt version, giao kỹ năng, nâng quyền) gặp 202 / 409 mới thì chỉ hiện lỗi chung; cảnh báo sau chính thức chỉ tới qua email. Bản vẽ `docs/design/screens/review.html` đã duyệt (PR #89).

## What Changes

- **Màn Kiểm duyệt (`/reviews`, `/reviews/$id`)** theo `review.html`:
  - Mục **Kiểm duyệt** ở nhóm *Làm việc* của thanh bên cho mọi vai trò; số đang chờ chỉ hiện với Owner / Admin.
  - Hai tab **Đang chờ** / **Đã xử lý**, lọc theo loại. Đang chờ sắp rủi ro cao trước, rồi cũ trước.
  - Chi tiết: phạm vi đã quét, phát hiện (câu quy tắc, nơi, đoạn trích đã che), mức rủi ro chốt (không thấp hơn mức hệ thống tính), ghi chú, nhật ký.
  - **Duyệt nhanh** chỉ khi `quickApprove`. Rủi ro cao: tick từng phát hiện cao / trung bình, khối "cần đủ ba điều", nút **Duyệt đầy đủ** mờ tới khi đủ.
  - **Từ chối** (lý do bắt buộc), **Quét lại**; 409 `review_changed` → banner, bỏ tick, tải lại.
  - Đề nghị cũ chưa quét: Owner / Admin mở là quét (API đã làm); Trưởng phòng thấy "Chưa quét".
  - Trưởng phòng / Nhân viên chỉ xem, không có nút; mở kiểm duyệt không được xem → "Không tìm thấy".
- **Tab "Kiểm duyệt & cảnh báo" trên hồ sơ worker**: cảnh báo (chưa / đã xử lý, người xử lý, ghi chú), nút **Đánh dấu đã xử lý** cho Owner / Admin / Trưởng phòng phòng của worker, danh sách kiểm duyệt của worker. Chấm đếm cảnh báo chưa xử lý trên tab.
- **Nút cũ gặp kiểm duyệt**: lên chính thức, duyệt / từ chối version, giao kỹ năng và duyệt yêu cầu giao, đổi quyền connector — khi API trả 202 (đã gửi kiểm duyệt) hoặc 409 `review_required` (cần duyệt đầy đủ), web hiện câu riêng kèm link **Mở kiểm duyệt**, không hiện lỗi chung.
- **Bổ sung nhỏ ở API** (không migration):
  - `GET /api/reviews/:id`: thêm tên worker (+ màu ảnh) / kỹ năng / tài nguyên, tên người tạo và người quyết, nhật ký từ `AuditEvent` của `Review`.
  - `GET /api/reviews` và `GET /api/workers/:id/reviews`: thêm tên tài nguyên cho `grant_raise`; `status=pending` sắp rủi ro cao trước, rồi cũ trước; bộ lọc mới `status=decided` (đã duyệt / từ chối / đã thay, quyết gần nhất trước).
  - `GET /api/workers/:id/alerts` và resolve: thêm tên người xử lý.

## Capabilities

### New Capabilities
- `review-screen`: màn Kiểm duyệt trên web — danh sách, chi tiết, duyệt nhanh / đầy đủ, từ chối, quét lại, vai trò chỉ xem; số chờ ở thanh bên; câu báo khi nút cũ gặp kiểm duyệt.

### Modified Capabilities
- `reviews`: thêm requirement "Dữ liệu hiển thị của Review" (tên, nhật ký) và "Thứ tự danh sách Review" (đang chờ: cao trước, cũ trước; bộ lọc `decided`) — chỉ ADDED.
- `worker-monitoring`: thêm requirement "Cảnh báo trên hồ sơ worker", "Đánh dấu đã xử lý trên web", "Người xử lý trong dữ liệu cảnh báo" — chỉ ADDED.

## Impact

- **DB**: không migration (trừ một chỉ mục `audit_events (company_id, target_id)` nếu đo thấy chậm — design, Risks). Truy vấn mới chỉ đọc (`audit_events` theo `target_id`, tên thành viên, tên tài nguyên) qua helper `app.company_id` sẵn có.
- **API (`apps/api`)**: `routes/reviews.ts`, `reviews/service.ts` (view), `routes/worker-alerts.ts`; `packages/db/src/reviews.ts`, `monitor.ts` (join tên, thứ tự). Test tích hợp tách công ty cho các trường mới.
- **Web (`apps/web`)**: route `/reviews`, `/reviews/$id`; `lib/reviews.ts`, `lib/review-gate.ts`; `components/reviews/`; `i18n/reviews.vi.ts`; tab mới trong `pages/worker-profile.tsx`; mục thanh bên trong `app-shell.tsx`; xử lý 202 / 409 ở `lifecycle-dialogs.tsx`, `skills/review-dialogs.tsx`, `skills/assignments.tsx`, `lib/connectors.ts`. Câu của quy tắc / mức / loại lấy từ `@dw/core/review` (một nguồn với email và API).
- **Thư viện**: không thêm.
- **Tài liệu**: 0.2 #240 – #245; ROADMAP 11b khi archive.
- **Test**: unit (trạng thái tick theo `scanRevision`, điều kiện duyệt đầy đủ, đọc 202 / 409), tích hợp API (tên, nhật ký, thứ tự, tách công ty), Playwright (duyệt nhanh, duyệt đầy đủ, từ chối, vai trò chỉ xem, cảnh báo + đánh dấu đã xử lý, nút cũ → link kiểm duyệt, 320 / 768 / 1024 / 1440, axe).
