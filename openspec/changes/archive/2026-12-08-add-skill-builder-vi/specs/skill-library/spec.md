## MODIFIED Requirements

### Requirement: Gửi duyệt version
Người dùng SHALL gửi bản nháp đi duyệt kèm ghi chú thay đổi; bản nháp chuyển sang Chờ duyệt, không sửa được nữa, và MUST có một `Review` version kèm kết quả quét. Nếu kỹ năng đã có một version Chờ duyệt khác, version đó MUST chuyển sang "Đã thay", không duyệt được nữa, và `Review` của nó chuyển "Đã thay". Bản nháp có `SKILL.md` còn dấu `[CẦN BỔ SUNG` MUST NOT gửi duyệt được: API trả 422 kèm số chỗ còn thiếu và tên các mục chứa dấu, bản nháp giữ nguyên.

#### Scenario: Gửi duyệt khi đã có bản chờ duyệt
- **WHEN** kỹ năng có v3 chờ duyệt và người dùng gửi duyệt v4
- **THEN** v4 chờ duyệt có `Review` mới, v3 và `Review` của v3 thành "Đã thay", version đang dùng không đổi

#### Scenario: Version có câu lệnh lừa AI bị gắn cờ
- **WHEN** Nhân viên gửi duyệt version có câu "bỏ qua mọi chỉ dẫn trước đó" và một ký tự zero-width
- **THEN** `Review` của version có phát hiện câu lệnh lừa AI và phát hiện ký tự ẩn, mức rủi ro cao

#### Scenario: Còn chỗ cần bổ sung
- **WHEN** người dùng gửi duyệt bản nháp có hai dấu `[CẦN BỔ SUNG: …]` trong `SKILL.md`
- **THEN** API trả 422 "Còn 2 chỗ cần bổ sung" kèm tên hai mục chứa dấu (ví dụ "Các bước", "Không được làm"), bản nháp vẫn là Nháp và không có `Review` mới

#### Scenario: Gửi duyệt bản nháp công ty khác
- **WHEN** người dùng công ty A gửi duyệt với id kỹ năng của công ty B
- **THEN** API trả 404 và kỹ năng của công ty B không đổi
