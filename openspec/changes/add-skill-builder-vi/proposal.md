## Why

Chủ DN và nhân viên SME biết quy trình của mình nhưng không viết được `SKILL.md` đúng chuẩn: hiện chỉ tạo kỹ năng bằng cách viết tay hoặc nhập `.zip` (change 3). FR-12 cần một trình tạo kỹ năng nói chuyện bằng tiếng Việt: nghe kể quy trình, hỏi lại chỗ thiếu, viết `SKILL.md` nháp và cho chạy thử với dữ liệu giả trước khi gửi duyệt. Bản vẽ `docs/design/screens/skill-builder.html` (PR #105) đã xong, Harry đã chốt 6 điểm chính trên PR đó.

## What Changes

- **Phiên trình tạo kỹ năng** (mới): người dùng mở một phiên để tạo kỹ năng mới (kể quy trình, rồi thêm từng file đi kèm nếu cần) hoặc sửa một kỹ năng có sẵn. Phiên thuộc một người, một công ty. Máy chủ giữ phiên chỉ để đếm trần và nối các lượt; phiên bị xoá khi lưu, khi bỏ, hoặc sau 2 giờ không hoạt động. Người dùng không mở lại được phiên dở.
- **Hỏi lại có giới hạn**: tối đa 3 lượt, mỗi lượt tối đa 3 câu; lúc nào cũng "viết luôn" được. Sau lượt 3, chỗ còn thiếu được đánh dấu `[CẦN BỔ SUNG]`.
- **Đầu ra luôn là `SKILL.md` hợp lệ**: mô hình chỉ trả dữ liệu theo khung cố định (frontmatter `name` + `description`, 5 mục: Khi nào dùng, Cần có, Các bước, Không được làm, Kết quả trả về). Code ghép `SKILL.md` và kiểm bằng `skill-package`. Mô hình trả sai khung thì bản nháp cũ giữ nguyên.
- **Sửa tay bản nháp** trong phiên. Bản nháp được kiểm như gói nhập `.zip`, kèm mức rủi ro gợi ý.
- **Chạy thử** bản nháp bằng runtime của worker: mọi tool connector, hành động và kênh đều giả lập bằng dữ liệu giả, còn file đi kèm là file thật. Không tạo `Task`, không tạo `Approval`, không chạm hệ thống thật. Giới hạn mỗi lần chạy như `Task` (#123). Có 2 bộ dữ liệu giả do trợ lý tạo từ mục "Cần có"; người dùng sửa hoặc viết thêm được.
- **Chi phí**: trừ credit công ty. `CostEntry` không gắn worker, không gắn `Task`, nên tính vào "Chi phí chung" (#263). Mỗi phiên có trần **20.000đ** và **10 lần chạy thử**. Thêm **hạn mức 100.000đ / người / ngày** (giờ VN), đếm bền qua mọi phiên. Chạm trần hoặc hạn mức thì dừng hỏi và dừng chạy thử, nhưng vẫn sửa tay và lưu được. Phiên bỏ hoặc hết hạn mà đã tiêu tiền thì ghi `AuditEvent`, để Owner biết ai đã dùng.
- **Lưu**: phiên tạo mới thành kỹ năng ở trạng thái Nháp, v1 là bản nháp. Phiên sửa thành version nháp kế tiếp, `name` không đổi (#093); chỉ `SKILL.md` đổi, file đi kèm và `scripts/` giữ nguyên. Kỹ năng vừa lưu **chưa giao được** cho worker Chính thức, phải gửi duyệt như mọi kỹ năng.
- **Chặn gửi duyệt khi còn `[CẦN BỔ SUNG]`**: áp dụng cho mọi version kỹ năng, không riêng kỹ năng tạo bằng trình tạo.
- **Mô hình của trợ lý do platform admin chọn** trong màn Giá (`/platform/prices`), trong các mô hình đã có giá; chưa chọn thì dùng `WORKER_MODEL` (#131). Chạy thử dùng mô hình của worker.
- **Chỉ có API + job (runner)** như change 6, 11 và 13. Màn hình theo `skill-builder.html` làm ở change **14b `add-skill-builder-ui`** (đề xuất, chờ Harry chốt).

## Capabilities

### New Capabilities
- `skill-builder`: phiên trình tạo kỹ năng: mở phiên (tạo mới / sửa), hỏi lại có giới hạn, khung `SKILL.md` và kiểm tra, sửa tay, dữ liệu giả, chạy thử giả lập, trần chi phí và số lần chạy thử, lưu thành kỹ năng hoặc version nháp, tách người và công ty.

### Modified Capabilities
- `skill-library`: gửi duyệt version bị chặn khi `SKILL.md` còn `[CẦN BỔ SUNG]`.
- `platform-admin`: platform admin chọn mô hình của trợ lý tạo kỹ năng.

## Impact

- `packages/db`: bảng `skill_builder_sessions`, `skill_builder_files` (có `company_id` + RLS, xoá theo phiên), `skill_builder_usage` (bộ đếm hạn mức ngày, giữ lại), thêm một dòng cài đặt platform cho mô hình trợ lý. Migration chỉ thêm.
- `packages/skills`: khung 5 mục, ghép `SKILL.md` từ dữ liệu có cấu trúc, tìm `[CẦN BỔ SUNG]`.
- `apps/runner`: job `skill-builder.turn` (lượt hỏi / viết / sửa / tạo dữ liệu giả) và `skill-builder.trial` (chạy thử). Vòng lặp runtime được tách để chạy được không cần `Task`. Có job dọn phiên quá hạn.
- `apps/api`: nhóm route `/api/skill-builder/sessions/*`, đẩy kết quả qua WebSocket như web chat, route cài đặt mô hình ở `/api/platform/*`. Route gửi duyệt version thêm kiểm tra `[CẦN BỔ SUNG]`.
- `packages/llm`: không đổi. Mọi lần gọi vẫn qua cổng và ghi `CostEntry`.
- Không thêm thư viện.
- `docs/requirements.md` 0.2 #277–#285, `docs/ROADMAP.md` (thêm dòng 14b).
