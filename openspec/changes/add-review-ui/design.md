# Design: add-review-ui (change 11b)

## Context

- API kiểm duyệt đã có ở change 11 (`archive/2026-12-05-add-review-and-scanner`, D6, D7, D10, D12): `GET /api/reviews`, `GET /api/reviews/:id` (Owner / Admin mở là ghi `review_views` và quét `Review` chưa quét), `POST …/approve { scanRevision, risk?, note?, acknowledged? }`, `…/reject { reason }`, `…/rescan`, `GET /api/workers/:id/reviews`, `GET /api/workers/:id/alerts`, `POST /api/worker-alerts/:id/resolve { note? }`.
- Chi tiết hiện trả id (`workerId`, `skillId`, `resourceId`, `requestedByMemberId`, `decidedByMemberId`) nhưng không có tên; không có nhật ký. Danh sách có tên worker / kỹ năng / người tạo, sắp mới nhất trước. Cảnh báo trả `resolvedByMemberId`, không có tên.
- Phát hiện (`Finding`) có `ruleId`, `severity`, `scope`, `path?`, `line?`, `excerpt?` (đã che bởi `maskSecrets` trong bộ quét), `params?`. Câu của quy tắc, mức, loại, câu lỗi nằm ở `packages/core/src/review/texts.vi.ts`; web đã phụ thuộc `@dw/core` và gói `./review` chỉ có hàm thuần.
- Các route cũ trả 202 `{ reviewId, risk, status: 'pending' }` hoặc 409 `review_required` / `review_changed` có `details.reviewId` (`apps/api/src/reviews/http.ts`). Web hiện coi 409 là lỗi chung; 202 rơi vào nhánh thành công như cũ.
- Bản vẽ: `docs/design/screens/review.html` (PR #89). Mẫu màn có sẵn gần nhất: hộp duyệt việc (`pages/approvals.tsx`, `components/approvals/*`).

## Goals / Non-Goals

**Goals:**
- Màn Kiểm duyệt đủ trạng thái của bản vẽ cho ba vai trò; tab cảnh báo trên hồ sơ worker.
- Nút cũ gặp 202 / 409 có câu riêng và link tới `Review`.
- Chỉ thêm đủ dữ liệu hiển thị ở API; không đổi luật duyệt, không migration.

**Non-Goals:**
- Thông báo trong app (chuông, toast đẩy) — chỉ email như change 11 (#242).
- Xem script và chạy thử kỹ năng có `scripts/` (change 15).
- Chỉ số thử việc trong chi tiết lên chính thức (#243).
- Link "Xem chi phí / Xem việc" trên thẻ cảnh báo (#244).
- Đổi luật ai thấy / ai quyết `Review` hoặc cảnh báo.

## Decisions

### D1. Route và bố cục: giống hộp duyệt việc

`/reviews` (danh sách + chi tiết `Review` đầu tiên khi màn rộng) và `/reviews/$id`. Màn ≥ 1100px hai cột (danh sách 24rem + chi tiết); hẹp hơn một cột, chi tiết dưới danh sách như `approvals`. Tab **Đang chờ** / **Đã xử lý** là search param `?tab=done`, lọc loại `?kind=` (URL là trạng thái). Đã xử lý gọi `GET /api/reviews?status=decided` (D3): `approved`, `rejected`, `superseded`, quyết gần nhất ở trên; `total` > 50 thì có nút "Xem thêm" dùng `offset`.

**Đã cân nhắc:** trang chi tiết riêng không có danh sách — mất ngữ cảnh khi duyệt nhiều việc liên tiếp; hộp duyệt việc đã dạy người dùng bố cục hai cột.

### D2. Câu chữ: lấy từ `@dw/core/review`, phần còn lại trong `i18n/reviews.vi.ts`

`RULE_TEXTS`, `SEVERITY_TEXTS`, `REVIEW_KIND_TEXTS`, `REVIEW_API_TEXTS` import thẳng từ `@dw/core/review` — cùng một nguồn với email và câu lỗi API, không chép lại. Câu riêng của màn (tiêu đề, nút, khối điều kiện, trạng thái trống) ở `apps/web/src/i18n/reviews.vi.ts` nối vào `vi.ts`. Phát hiện `excess_grant` ghép câu "có: {level} · mô tả cần: {expected}" từ `params` bằng nhãn mức quyền sẵn có của connector.

`excerpt`, tên kỹ năng, tên worker, tên tài nguyên là chữ từ nội dung có thể độc hại (câu lừa AI, thẻ giả `<system>`): luôn render là text node React (`excerpt` trong `<code>`), không qua markdown hay HTML, không biến link thành thẻ bấm được; tên bọc `<bdi>` để ký tự đổi hướng không đảo chữ xung quanh.

**Đã cân nhắc:** API trả sẵn `text` cho mỗi phát hiện — thêm dữ liệu lặp ở mọi phản hồi trong khi web đã có gói core.

### D3. Dữ liệu hiển thị thêm ở API và bộ lọc `decided`

- `GET /api/reviews/:id` thêm: `worker: { id, name, avatarColor } | null`, `skill: { id, title } | null`, `resource: { id, title, connector } | null`, `requestedBy: { id, name }`, `decidedBy: { id, name } | null`, `history: [{ action, actor: { id, name } | null, at }]`.
- `history` đọc `audit_events` có `target_id = review.id` và `action` ∈ `review.created`, `review.approved` (kèm chế độ nhanh / đầy đủ trong dữ liệu sự kiện), `review.rejected`, `review.rescanned`, `review.superseded`, sắp theo thời gian, tối đa 50 dòng. Truy vấn trong `withCompany` (RLS + `company_id`), tên nối `members` cùng công ty. Không thêm dòng "mở chi tiết" (`review_views` là điều kiện duyệt, không phải nhật ký).
- Danh sách thêm `resource: { id, title, connector } | null`. `status=pending` sắp `risk` cao → thấp (theo `riskRank`), rồi `created_at` tăng dần.
- Bộ lọc mới `status=decided` = `approved | rejected | superseded`, sắp `coalesce(decided_at, updated_at)` giảm dần (`superseded` không ghi `decided_at`, dùng lúc chuyển trạng thái). Các trạng thái đơn lẻ và không lọc giữ mới nhất trước. Không migration.

**Đã cân nhắc (D1 / D3):** gọi danh sách không lọc rồi bỏ `pending` ở client — sắp theo ngày tạo (sai thứ tự "quyết gần nhất") và công ty có > 50 `Review` đang chờ sẽ thấy trang đầu trống (review PR #90).
- Cảnh báo thêm `resolvedBy: { id, name } | null` (danh sách và phản hồi resolve).
- Mức quyền hiện tại / xin của `grant_raise` đã có trong `subject` (`fromLevel`, `toLevel`, `connector`).

**Đã cân nhắc:** web gọi thêm API thành viên / tài nguyên để tự ghép tên — Nhân viên không được đọc danh sách thành viên đầy đủ, và nhiều lượt gọi hơn.

### D4. Trạng thái "đã đọc" ở trình duyệt, gắn `scanRevision`

Hook `useAcknowledgements(reviewId, scanRevision)` giữ tập id phát hiện đã đọc trong state của trang (không lưu server, như change 11 D6 đã chọn). Khoá theo `reviewId:scanRevision`: chi tiết nạp lại với `scanRevision` khác → tập rỗng. Điều kiện nút **Duyệt đầy đủ** là hàm thuần `fullApprovalReady({ viewedByMe, notable, acknowledged, note })` (`notable` = phát hiện cao / trung bình, dùng `notableFindings` của core), trả cả danh sách điều kiện còn thiếu để khối "cần đủ ba điều" hiện đúng. API vẫn là chặn thật; 400 `full_review_required` hiện `missing` / `unacknowledged` nếu lệch.

`viewedByMe` của chi tiết đã đúng sau lần `GET` đầu (API ghi `review_views` trước khi trả), nên với Owner / Admin điều kiện "đã mở" luôn đạt trên màn; vẫn hiện để người duyệt hiểu luật.

### D5. 409 `review_changed` và quét lại

Bấm duyệt nhận 409 `review_changed` → invalidate chi tiết + danh sách, hiện callout cảnh báo với câu `REVIEW_API_TEXTS.reviewChanged` và nút **Tải lại** (nạp lại, ẩn callout). Tập đã đọc tự rỗng theo D4. Nút **Quét lại** gọi `…/rescan` rồi nạp lại chi tiết. 409 `scan_required` (không xảy ra với Owner / Admin vì mở là quét) hiện câu `scanRequired` và nút Quét lại. 409 `not_pending` (người khác vừa quyết) → nạp lại, chi tiết hiện kết quả.

### D6. Nút cũ gặp kiểm duyệt: một helper đọc 202 / 409

`lib/review-gate.ts`:
- `readReviewGate(error | response)` → `{ kind: 'pending' | 'review_required', reviewId } | null` (202 có `reviewId` + `status: 'pending'`; `ApiError` 409 có `code` `review_required` và `info.reviewId`).
- Component `ReviewGateNotice` hiện câu và link **Mở kiểm duyệt** (`/reviews/$id`).

Áp vào: `workers/lifecycle-dialogs.tsx` (Lên chính thức), `skills/review-dialogs.tsx` (duyệt version), `skills/assignments.tsx` (giao / duyệt yêu cầu giao), `lib/connectors.ts` + tab quyền (đổi mức). Dialog không đóng khi gặp cổng; giữ câu trong dialog để người dùng bấm link. Sau 202 invalidate danh sách liên quan (kỹ năng của worker hiện Chờ duyệt).

### D7. Thanh bên: số chờ chỉ cho Owner / Admin

`can(role, 'review.decide')` → query `GET /api/reviews?status=pending&limit=1`, đọc `total`, `refetchInterval` 60 giây và invalidate sau mỗi quyết định. Vai trò khác không gọi. Mục **Kiểm duyệt** hiện cho mọi vai trò (#240): Trưởng phòng / Nhân viên cũng có `Review` của mình để theo dõi.

### D8. Tab hồ sơ worker

Thêm `['reviews', 'profile.tab.reviews']` vào danh sách tab của `pages/worker-profile.tsx` (`?tab=reviews`), một tab chung "Kiểm duyệt & cảnh báo" (#241). Chấm đếm = số cảnh báo `resolvedAt === null` từ `GET /api/workers/:id/alerts` (truy vấn nạp cùng hồ sơ để chấm hiện cả khi tab khác đang mở). Nút **Đánh dấu đã xử lý** hiện khi `can(role, 'alert.resolve')` và (Owner / Admin hoặc Trưởng phòng cùng phòng worker) — cùng luật API; 409 `alert_resolved` → nạp lại, thẻ hiện đã xử lý. Danh sách `Review` của worker dùng `GET /api/workers/:id/reviews`, mỗi dòng link tới `/reviews/$id`.

### D9. Thử nghiệm

- Unit (Vitest): `fullApprovalReady`, khoá `useAcknowledgements` theo `scanRevision`, `readReviewGate`, nhãn `excess_grant`.
- Tích hợp (Testcontainers): tên + nhật ký + tài nguyên trong chi tiết, thứ tự danh sách chờ, `resolvedBy`; mỗi trường mới có kịch bản công ty A không thấy tên / nhật ký công ty B.
- E2E (Playwright, mô hình giả, dữ liệu seed qua API): duyệt nhanh version TB; duyệt đầy đủ lên chính thức cao (nút tắt → đủ → duyệt); 409 `review_changed` khi Admin khác quét lại; từ chối; Trưởng phòng / Nhân viên chỉ xem / 404; nút Lên chính thức → link kiểm duyệt; tab cảnh báo + đánh dấu đã xử lý; 320 / 768 / 1024 / 1440 không tràn; axe không có lỗi `serious` / `critical`.

## Risks / Trade-offs

- [Tick đã đọc mất khi tải lại trang] → chấp nhận (change 11 D6): danh sách ngắn, an toàn hơn giữ tick qua lần quét khác.
- [Nhật ký đọc `audit_events`] → bảng chỉ có chỉ mục `(company_id, created_at)`; lọc thêm `target_id` quét các dòng của một công ty. Với SME (vài chục nghìn dòng / công ty) chấp nhận được. Đo `EXPLAIN ANALYZE` với 100k dòng ở task 1.2; trên 20 ms thì thêm migration chỉ mục `(company_id, target_id)` (chỉ thêm, đúng luật migration) trong chính change này.
