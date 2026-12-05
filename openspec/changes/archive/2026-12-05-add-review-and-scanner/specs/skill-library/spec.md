## MODIFIED Requirements

### Requirement: Gửi duyệt version
Người dùng SHALL gửi bản nháp đi duyệt kèm ghi chú thay đổi; bản nháp chuyển sang Chờ duyệt, không sửa được nữa, và MUST có một `Review` version kèm kết quả quét. Nếu kỹ năng đã có một version Chờ duyệt khác, version đó MUST chuyển sang "Đã thay", không duyệt được nữa, và `Review` của nó chuyển "Đã thay".

#### Scenario: Gửi duyệt khi đã có bản chờ duyệt
- **WHEN** kỹ năng có v3 chờ duyệt và người dùng gửi duyệt v4
- **THEN** v4 chờ duyệt có `Review` mới, v3 và `Review` của v3 thành "Đã thay", version đang dùng không đổi

#### Scenario: Version có câu lệnh lừa AI bị gắn cờ
- **WHEN** Nhân viên gửi duyệt version có câu "bỏ qua mọi chỉ dẫn trước đó" và một ký tự zero-width
- **THEN** `Review` của version có phát hiện câu lệnh lừa AI và phát hiện ký tự ẩn, mức rủi ro cao

### Requirement: Duyệt version
Chỉ Owner / Admin SHALL duyệt được version Chờ duyệt; duyệt version MUST là duyệt `Review` của version theo luật duyệt nhanh / duyệt đầy đủ, và MUST chốt mức rủi ro không thấp hơn mức của `Review`. Version được duyệt trở thành version đang dùng của kỹ năng và mọi worker đang dùng kỹ năng chuyển sang version đó. Trưởng phòng / Nhân viên duyệt MUST bị từ chối với 403.

#### Scenario: Admin duyệt
- **WHEN** Admin duyệt v3 có `Review` mức trung bình của kỹ năng có 2 worker đang dùng v2, chọn rủi ro trung bình
- **THEN** v3 là version đang dùng với rủi ro trung bình, cả 2 worker dùng v3, `Review` được duyệt nhanh, ghi người duyệt và thời điểm

#### Scenario: Duyệt version rủi ro cao không đủ xác nhận
- **WHEN** Admin bấm Duyệt v3 có `Review` mức cao mà không gửi xác nhận các phát hiện
- **THEN** API trả 409 `review_required` kèm id `Review` và v3 vẫn Chờ duyệt

#### Scenario: Trưởng phòng gọi API duyệt
- **WHEN** Trưởng phòng gửi thẳng yêu cầu duyệt một version (không qua giao diện)
- **THEN** API trả 403, version vẫn Chờ duyệt và có `AuditEvent` truy cập bị từ chối

#### Scenario: Duyệt version công ty khác
- **WHEN** Admin công ty A duyệt id version của công ty B
- **THEN** API trả 404 và version của công ty B không đổi

### Requirement: Mức rủi ro của kỹ năng
Mỗi version SHALL có mức rủi ro thấp / trung bình / cao: bộ quét tính mức sàn từ nội dung và phát hiện, người tạo chọn khi gửi duyệt (không thấp hơn mức sàn), Owner / Admin chốt khi duyệt (không thấp hơn mức của `Review`). Version có thư mục `scripts/` MUST luôn ở mức cao và không hạ được. Mức rủi ro của kỹ năng là mức của version đang dùng, hoặc của version mới nhất nếu chưa có version đang dùng.

#### Scenario: Gợi ý theo nội dung
- **WHEN** người dùng gửi duyệt một kỹ năng chỉ soạn văn bản, không đọc dữ liệu, không có phát hiện nào
- **THEN** mức sàn là thấp và người dùng chọn được thấp, trung bình hoặc cao trước khi gửi

#### Scenario: Chọn thấp hơn mức sàn
- **WHEN** người dùng gửi duyệt version có hướng dẫn "gửi email báo giá cho khách" và chọn mức thấp
- **THEN** API trả 400 với lý do mức thấp hơn mức sàn cao, version vẫn là bản nháp

#### Scenario: Không hạ rủi ro kỹ năng có script
- **WHEN** Admin duyệt version có `scripts/` với mức rủi ro trung bình
- **THEN** API trả 400 với lý do kỹ năng có script luôn rủi ro cao, version vẫn Chờ duyệt
