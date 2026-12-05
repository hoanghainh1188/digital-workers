## ADDED Requirements

### Requirement: Dữ liệu hiển thị của Review
Chi tiết `Review` SHALL có tên worker và màu ảnh, tên kỹ năng, tên tài nguyên (với `grant_raise`), tên người tạo, tên người quyết và nhật ký của `Review` (tạo, duyệt, từ chối, quét lại, "Đã thay" — ai, lúc nào). Danh sách MUST có tên tài nguyên cho `grant_raise`. Tên và nhật ký MUST chỉ lấy từ dữ liệu của công ty người gọi.

#### Scenario: Chi tiết nâng quyền
- **WHEN** Admin mở `Review` nâng quyền Gmail kinh doanh của worker Bình
- **THEN** chi tiết có tên worker "Bình", tên tài nguyên "Gmail kinh doanh", mức hiện tại và mức xin

#### Scenario: Nhật ký sau khi quét lại
- **WHEN** Admin B quét lại `Review` rồi Admin A mở chi tiết
- **THEN** nhật ký có dòng tạo và dòng quét lại của Admin B kèm thời điểm, theo thứ tự thời gian

#### Scenario: Tên của công ty khác
- **WHEN** Admin công ty A mở chi tiết `Review` của công ty mình
- **THEN** không tên nào trong chi tiết hay nhật ký thuộc công ty B

### Requirement: Thứ tự danh sách Review
Danh sách `Review` lọc trạng thái đang chờ SHALL sắp mức rủi ro cao trước, rồi trung bình, rồi thấp; cùng mức thì tạo trước ở trên. Bộ lọc `decided` MUST trả mọi `Review` đã duyệt, đã từ chối và "Đã thay", quyết (hoặc được thay) gần nhất ở trên. Các trạng thái đơn lẻ giữ thứ tự mới nhất trước.

#### Scenario: Cao trước, cũ trước
- **WHEN** có `Review` trung bình tạo hôm qua, `Review` cao tạo hôm nay và `Review` cao tạo hôm qua đang chờ
- **THEN** danh sách đang chờ theo thứ tự: cao hôm qua, cao hôm nay, trung bình hôm qua

#### Scenario: Danh sách đã xử lý
- **WHEN** công ty có 60 `Review` đang chờ, một `Review` duyệt hôm qua tạo tuần trước và một `Review` từ chối hôm nay, rồi Admin lọc `decided`
- **THEN** trang đầu có `Review` từ chối hôm nay rồi `Review` duyệt hôm qua, không có `Review` đang chờ nào

#### Scenario: Đã xử lý không lẫn công ty
- **WHEN** công ty B có `Review` đã duyệt và Admin công ty A lọc `decided`
- **THEN** không có `Review` nào của công ty B
