# Tasks: add-review-ui (change 11b)

> Phụ thuộc: change 11 (`add-review-and-scanner` ✅) và `docs/design/screens/review.html` (✅ PR #89). Quyết định: 0.2 #240 – #245.

## 1. API: dữ liệu hiển thị

- [x] 1.1 `packages/db/src/reviews.ts` + `apps/api/src/routes/reviews.ts`: danh sách thêm `resource: { id, title, connector } | null`; `status=pending` sắp rủi ro cao → thấp rồi cũ trước; bộ lọc mới `status=decided` (`approved | rejected | superseded`, sắp `coalesce(decided_at, updated_at)` giảm dần) (design D3); verify: test tích hợp thứ tự chờ (cao hôm qua, cao hôm nay, TB hôm qua), `decided` với 60 `Review` đang chờ vẫn trả đã xử lý ở trang đầu theo thứ tự quyết, có `superseded`, không lẫn công ty B
- [x] 1.2 `apps/api/src/reviews/service.ts` (`reviewView`): thêm `worker { id, name, avatarColor }`, `skill { id, title }`, `resource`, `requestedBy`, `decidedBy`, `history` từ `audit_events` (`review.created / approved / rejected / rescanned / superseded`, tên nối `members`, tối đa 50, theo thời gian); đo `EXPLAIN ANALYZE` với 100k `audit_events`, > 20 ms thì thêm migration chỉ mục `(company_id, target_id)`; verify: test tích hợp chi tiết nâng quyền có tên worker / tài nguyên / mức, nhật ký sau quét lại có dòng của Admin B, công ty A không thấy tên / nhật ký công ty B
- [x] 1.3 `apps/api/src/routes/worker-alerts.ts` + `packages/db/src/monitor.ts`: thêm `resolvedBy { id, name } | null` vào danh sách và phản hồi resolve; verify: test tích hợp tên người xử lý, worker công ty B → 404

## 2. Web: dữ liệu, câu chữ, helper

- [x] 2.1 `apps/web/src/i18n/reviews.vi.ts` (nối `vi.ts`): câu riêng của màn và tab; câu quy tắc / mức / loại / lỗi import từ `@dw/core/review` (D2); verify: `t.test.ts` xanh
- [x] 2.2 `apps/web/src/lib/reviews.ts`: kiểu dữ liệu, query (`reviewListQuery`, `reviewDetailQuery`, `pendingCountQuery`, `workerReviewsQuery`, `workerAlertsQuery`), mutation (approve, reject, rescan, resolve alert) có invalidate; hàm thuần `fullApprovalReady`, `excessGrantLabel`; hook `useAcknowledgements(reviewId, scanRevision)` (D4); verify: unit test điều kiện còn thiếu (đọc 1/3, chưa ghi chú, đủ), phát hiện thấp không tính, đổi `scanRevision` → tập rỗng
- [x] 2.3 `apps/web/src/lib/review-gate.ts` + `components/reviews/review-gate-notice.tsx` (D6): đọc 202 `pending` và 409 `review_required` thành `{ kind, reviewId }`, hiện câu + link Mở kiểm duyệt; verify: unit test 202, 409 `review_required`, 409 khác → `null`

## 3. Web: màn Kiểm duyệt

- [x] 3.1 Route `/reviews`, `/reviews/$id` trong `router.tsx` (`requireCompany`), search `tab`, `kind`; mục **Kiểm duyệt** trong `app-shell.tsx` cho mọi vai trò, số chờ chỉ khi `can(role, 'review.decide')` (D7)
- [x] 3.2 `components/reviews/` (tab Đã xử lý gọi `status=decided`): `queue.tsx` (thẻ theo bản vẽ: loại, mức, số phát hiện / "Chưa quét", người tạo, ngày), `filters.tsx`, `history.tsx` (bảng đã xử lý: nhanh / đầy đủ, từ chối + lý do, "Đã thay"), trạng thái trống theo vai trò
- [x] 3.3 `components/reviews/detail.tsx`: đầu trang theo loại, phạm vi đã quét, danh sách phát hiện (câu, nơi, mức, đoạn trích đúng như API trả — text node trong `<code>`, không markdown / HTML / tự tạo link; tên kỹ năng / worker / tài nguyên trong `<bdi>`), nhật ký; người chỉ xem có câu "Owner / Admin quyết kiểm duyệt" và "Chưa quét" cho `Review` chưa quét; 404 → "Không tìm thấy kiểm duyệt này"
- [x] 3.4 `components/reviews/decide.tsx`: ô mức chốt (chỉ mức ≥ `risk`), ghi chú, Duyệt nhanh khi `quickApprove`; rủi ro cao: ô đã đọc cho phát hiện cao / TB, khối ba điều kiện, Duyệt đầy đủ tắt tới khi đủ; Quét lại; 409 `review_changed` / `scan_required` / `not_pending`, 400 `full_review_required` / `risk_below_floor` theo D5
- [x] 3.5 `components/reviews/reject-dialog.tsx`: lý do bắt buộc 1–500, bộ đếm; `pages/reviews.tsx` ghép hai cột ≥ 1100px, một cột khi hẹp

## 4. Web: hồ sơ worker và nút cũ

- [x] 4.1 `pages/worker-profile.tsx` + `components/reviews/worker-tab.tsx`: tab "Kiểm duyệt & cảnh báo" (`?tab=reviews`), chấm đếm cảnh báo chưa xử lý, thẻ cảnh báo (đã xử lý có tên, thời điểm, ghi chú), câu "cảnh báo không tự cho tạm nghỉ", danh sách `Review` của worker link tới `/reviews/$id` (D8)
- [x] 4.2 `components/reviews/resolve-dialog.tsx`: nút Đánh dấu đã xử lý cho Owner / Admin / Trưởng phòng cùng phòng; ghi chú ≤ 500; 409 → nạp lại, thẻ đã xử lý
- [x] 4.3 Nút cũ dùng `review-gate` (D6): `workers/lifecycle-dialogs.tsx` (Lên chính thức), `skills/review-dialogs.tsx` (duyệt version), `skills/assignments.tsx` (giao, duyệt yêu cầu giao), tab quyền connector (đổi mức); dialog giữ câu + link, invalidate dữ liệu liên quan sau 202

## 5. E2E và hoàn tất

- [x] 5.1 `apps/web/e2e/reviews.spec.ts` (seed qua API, mô hình giả): duyệt nhanh version TB; duyệt đầy đủ lên chính thức cao (tắt → đủ → duyệt, worker Chính thức); Admin B quét lại → Admin A thấy câu đã quét lại, ô đã đọc trống; từ chối thiếu / có lý do; Trưởng phòng chỉ xem, Nhân viên mở `Review` lên chính thức → "Không tìm thấy"; đoạn trích chứa `<b>x</b>` hiện nguyên văn; Admin bấm Lên chính thức worker có quyền ghi → link Mở kiểm duyệt; tab cảnh báo: Trưởng phòng đánh dấu đã xử lý, Nhân viên không có nút; số chờ ở thanh bên; 320 / 768 / 1024 / 1440 không tràn ngang; axe không có `serious` / `critical` trên danh sách, chi tiết rủi ro cao, hộp thoại từ chối, tab cảnh báo
- [x] 5.2 Chạy `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm test:int`, `pnpm e2e`, `openspec validate --all --strict` — tất cả xanh
- [ ] 5.3 Cập nhật `docs/ROADMAP.md` (11b ✅) khi archive
