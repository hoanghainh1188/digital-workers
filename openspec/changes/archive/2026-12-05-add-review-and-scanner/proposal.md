# Proposal: add-review-and-scanner (change 11)

## Why

Hiện nay mọi chốt chặn trước khi worker "làm thật" chỉ là một cú bấm của Owner / Admin: duyệt chính thức (change 2), duyệt version kỹ năng (change 3), cấp quyền connector (change 9). Không ai được nhắc rằng một kỹ năng có câu lệnh lừa AI hay ký tự ẩn, rằng worker "tóm tắt email" đang xin quyền gửi thư, hay rằng một worker chính thức bỗng tiêu gấp năm lần mọi ngày. #006 hứa "Admin có công cụ kiểm duyệt" và FR-09 mô tả công cụ đó; change này làm nó, trước khi mở cho nhiều khách và trước khi có script (change 15 phụ thuộc change này).

## What Changes

- **Thực thể `Review`** (FR-09-01, FR-02-04): một lần kiểm duyệt có loại (lên chính thức / giao kỹ năng cho worker chính thức / version kỹ năng mới / mở rộng quyền connector), kết quả quét chụp lại lúc tạo, mức rủi ro, người duyệt, ghi chú, quyết định. Mỗi đối tượng có tối đa một `Review` đang chờ; đối tượng đổi thì `Review` cũ thành "Đã thay".
- **Gói `packages/scanner`** (FR-09-02, architecture mục 10): quy tắc quét thuần (không gọi mạng, không gọi mô hình) đăng ký trong một mảng `RULES`. Quy tắc ban đầu: câu lệnh lừa AI, ký tự ẩn (zero-width, bidi, ký tự tag), URL lạ / nơi gửi dữ liệu ra ngoài, bí mật lộ (API key, token bot, khoá riêng, mật khẩu), dữ liệu cá nhân (CCCD, số điện thoại, số thẻ — theo `pii-rule`), file chạy được / script và lệnh nguy hiểm trong script. Phát hiện không bao giờ chứa nguyên giá trị bí mật.
- **Kiểm tra quyền thừa bằng quy tắc** (FR-09-03): so mức quyền connector của worker với từ khoá trong mô tả công việc; quyền cao hơn mức mô tả cần → phát hiện "quyền thừa". **Không hỏi mô hình** (rẻ, lặp lại được, không bị chính mô tả công việc lừa).
- **Mức rủi ro** (FR-09-04): thấp / trung bình / cao, tính từ đối tượng (mức quyền, kỹ năng, script) và phát hiện; là **mức sàn** — người duyệt nâng được, không hạ được. Thay phần "hệ thống gợi ý" của #056.
- **Duyệt / Từ chối, không "duyệt nhanh" cho rủi ro cao** (FR-09-05): rủi ro thấp / trung bình duyệt được một bước; rủi ro cao phải mở chi tiết, đánh dấu đã xem từng phát hiện đáng chú ý và ghi chú bắt buộc — kiểm trong API, không chỉ ẩn nút.
- **Thay luồng duyệt đơn giản ở change 2** (**BREAKING** về hành vi): "Đề nghị chính thức" tạo `Review`; "Duyệt chính thức" / "Trả lại" là quyết định trên `Review`. Owner / Admin thao tác trực tiếp (duyệt chính thức, giao kỹ năng, duyệt version, nâng quyền) vẫn chạy một bước **khi rủi ro không cao** (ghi lại là duyệt nhanh); rủi ro cao → 409 `review_required` kèm id `Review` đang chờ.
- **Thêm kỹ năng cho worker Chính thức / Tạm nghỉ luôn tạo `Review`** (FR-09-01), kể cả khi Owner / Admin giao. Kỹ năng có script **vẫn** không giao được cho worker Chính thức cho tới change 15 (FR-09-02b cần xem script + chạy thử).
- **Nâng quyền connector cho worker Chính thức / Tạm nghỉ tạo `Review`**; hạ / thu hồi quyền vẫn có hiệu lực ngay. Worker Nháp / Thử việc: quyền có hiệu lực ngay, được xét trong `Review` lên chính thức.
- **Theo dõi sau chính thức** (FR-09-06): job mỗi giờ đánh giá worker Chính thức theo bốn ngưỡng — chi phí ngày tăng vọt, lỗi lặp lại, gọi connector bất thường, người lạ nhắn bot nhiều lần — tạo cảnh báo (không trùng), email người quản lý worker và Owner / Admin. Không tự cho worker tạm nghỉ.
- **Chỉ API** (theo lựa chọn của Harry khi propose): `docs/design/screens/review.html` chưa vẽ → màn Kiểm duyệt và hiển thị cảnh báo làm ở **change 11b `add-review-ui`** sau khi có bản vẽ (như 5 / 5b, 6 / 6b). Giao diện hiện có vẫn chạy với rủi ro thấp / trung bình; rủi ro cao hiện lỗi chung tới change 11b.

## Capabilities

### New Capabilities
- `content-scanner`: quy tắc quét nội dung kỹ năng và cấu hình worker, mức nghiêm trọng của phát hiện, che giá trị nhạy cảm, cách thêm quy tắc, phiên bản bộ quét.
- `reviews`: `Review` — khi nào tạo, vòng đời, mức rủi ro, kiểm tra quyền thừa, duyệt nhanh và duyệt đầy đủ, từ chối, quét lại, ai xem / ai quyết, tách công ty, nhật ký.
- `worker-monitoring`: theo dõi worker Chính thức — bốn loại cảnh báo, ngưỡng, chống trùng, người nhận, xem và đánh dấu đã xử lý.

### Modified Capabilities
- `worker-lifecycle`: đề nghị chính thức tạo `Review`; duyệt / trả lại là quyết định trên `Review`; Owner / Admin cho chính thức trực tiếp chỉ khi rủi ro không cao.
- `worker-skills`: giao kỹ năng cho worker Chính thức / Tạm nghỉ tạo `Review` (cả Owner / Admin); duyệt yêu cầu giao = quyết định `Review`; kỹ năng có script chờ change `add-skill-scripts`.
- `skill-library`: gửi duyệt version tạo `Review` có kết quả quét; mức rủi ro của version có sàn do bộ quét tính; duyệt version theo luật duyệt nhanh.
- `worker-grants`: nâng quyền cho worker Chính thức / Tạm nghỉ cần `Review`; hạ / thu hồi ngay.

## Impact

- **DB** (migration 0016, chỉ thêm): bảng `reviews`, `review_views`, `worker_alerts`, `worker_activity_daily`; mức quyền chờ duyệt nằm trong `reviews.subject`, không thêm cột vào `worker_grants` (design D2). Chép đề nghị chính thức đang chờ sang `reviews`; `worker_promotion_requests` giữ nguyên (không ghi mới), xoá ở bản sau. Hàm `app.monitor_companies()` (design D12).
- **packages/scanner** (mới): `RULES`, `scanSkillVersion`, `scanWorkerConfig`, `checkExcessGrants`, `computeRisk`. `packages/skills/risk.ts` `suggestRisk` chuyển sang dùng bộ quét.
- **packages/core**: loại / trạng thái `Review`, ngưỡng theo dõi, mã phát hiện, câu email tiếng Việt.
- **apps/api**: `/api/reviews` (danh sách, chi tiết, duyệt, từ chối, quét lại), `/api/workers/:id/alerts`, `/api/worker-alerts/:id/acknowledge`; các route sẵn có (đề nghị / duyệt chính thức, giao kỹ năng, duyệt version, cấp quyền) đi qua `Review`.
- **apps/runner**: job `monitor` mỗi giờ (lặp công ty qua hàm `SECURITY DEFINER` `app.monitor_companies()`, chỉ trả id); đếm hoạt động (`worker_activity_daily`) khi gọi tool connector, bị chặn quyền, người lạ nhắn bot (api webhook).
- **packages/mail**: mẫu "Kiểm duyệt mới", "Cảnh báo worker".
- **apps/web**: không đổi trong change này (change 11b).
- **Thư viện**: không thêm.
- **Tài liệu**: 0.2 #228 – #239; `docs/architecture.md` (scanner, monitoring); ROADMAP thêm change 11b (trong PR propose).
