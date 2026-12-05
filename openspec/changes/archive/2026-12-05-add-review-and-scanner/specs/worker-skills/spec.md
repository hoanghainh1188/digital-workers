## MODIFIED Requirements

### Requirement: Giao kỹ năng cho worker Chính thức hoặc Tạm nghỉ
Với worker Chính thức hoặc Tạm nghỉ, mọi lần giao kỹ năng SHALL tạo yêu cầu "Chờ duyệt" kèm một `Review` giao kỹ năng (FR-09-01), và worker chưa dùng kỹ năng cho tới khi `Review` được duyệt. Owner / Admin giao mà `Review` có mức rủi ro thấp hoặc trung bình thì `Review` MUST được ghi là người giao duyệt nhanh và kỹ năng có hiệu lực ngay; mức cao thì yêu cầu ở lại Chờ duyệt.

#### Scenario: Trưởng phòng giao cho worker chính thức
- **WHEN** Trưởng phòng giao kỹ năng cho worker Chính thức của phòng mình
- **THEN** có yêu cầu giao Chờ duyệt và một `Review` giao kỹ năng mới đang chờ, worker chưa dùng kỹ năng, Owner / Admin thấy `Review` trong danh sách kiểm duyệt, trên màn kỹ năng và hồ sơ worker

#### Scenario: Admin giao cho worker chính thức
- **WHEN** Admin giao kỹ năng không có script, `Review` tạo ra mức trung bình, cho worker Chính thức
- **THEN** có một `Review` mới được ghi là Admin duyệt nhanh và worker dùng ngay version đang dùng của kỹ năng

#### Scenario: Admin giao kỹ năng có phát hiện mức cao
- **WHEN** Admin giao cho worker Chính thức một kỹ năng mà version đang dùng có ký tự zero-width
- **THEN** API trả 202 kèm id `Review` mức cao đang chờ, worker chưa dùng kỹ năng

### Requirement: Giao kỹ năng có script
Giao kỹ năng có script SHALL luôn tạo yêu cầu Chờ duyệt, kể cả khi Owner / Admin giao. Cho tới khi có xem script và chạy thử (change `add-skill-scripts`, FR-09-02b), kỹ năng có script MUST NOT giao được cho worker Chính thức hoặc Tạm nghỉ, và yêu cầu giao như vậy MUST bị từ chối với 409 kèm lý do cần kiểm duyệt script.

#### Scenario: Kỹ năng có script cho worker chính thức
- **WHEN** Owner giao kỹ năng có script cho worker Chính thức
- **THEN** API trả 409 với lý do kỹ năng có script cần qua kiểm duyệt script trước khi giao cho worker chính thức, và không có yêu cầu hay `Review` nào được tạo

#### Scenario: Kỹ năng có script cho worker thử việc
- **WHEN** Admin giao kỹ năng có script cho worker Thử việc
- **THEN** có yêu cầu giao Chờ duyệt; worker chỉ dùng kỹ năng sau khi Owner / Admin duyệt yêu cầu

#### Scenario: Worker được chính thức hoá khi đang có kỹ năng script
- **WHEN** worker Thử việc đang được giao kỹ năng có script được chuyển sang Chính thức
- **THEN** kỹ năng có script của worker đó ngừng có hiệu lực (Tạm khoá) cho tới khi có kiểm duyệt script, các kỹ năng khác không đổi

#### Scenario: Version mới thêm script cho kỹ năng worker chính thức đang dùng
- **WHEN** Owner duyệt version có `scripts/` của một kỹ năng đang được worker Chính thức dùng
- **THEN** phần giao kỹ năng đó của worker Chính thức chuyển Tạm khoá trong cùng thao tác, worker Thử việc vẫn dùng version mới

### Requirement: Duyệt yêu cầu giao kỹ năng
Chỉ Owner / Admin SHALL duyệt hoặc từ chối yêu cầu giao Chờ duyệt. Yêu cầu có `Review` thì duyệt / từ chối yêu cầu MUST là duyệt / từ chối `Review` đó, theo luật duyệt nhanh / duyệt đầy đủ. Duyệt làm worker dùng version đang dùng của kỹ năng; từ chối xoá yêu cầu và ghi người từ chối. Trưởng phòng / Nhân viên duyệt MUST bị 403.

#### Scenario: Owner duyệt yêu cầu
- **WHEN** Owner duyệt yêu cầu giao do Trưởng phòng tạo, `Review` mức thấp
- **THEN** worker dùng version đang dùng của kỹ năng, `Review` được duyệt, lịch sử ghi người giao và người duyệt

#### Scenario: Duyệt yêu cầu rủi ro cao không đủ xác nhận
- **WHEN** Admin bấm Duyệt yêu cầu giao có `Review` mức cao mà không gửi xác nhận
- **THEN** API trả 409 `review_required` kèm id `Review` và yêu cầu vẫn Chờ duyệt

#### Scenario: Trưởng phòng tự duyệt
- **WHEN** Trưởng phòng gửi thẳng yêu cầu duyệt yêu cầu giao của chính mình
- **THEN** API trả 403 và yêu cầu vẫn Chờ duyệt

#### Scenario: Duyệt yêu cầu công ty khác
- **WHEN** Admin công ty A duyệt id yêu cầu giao của công ty B
- **THEN** API trả 404 và yêu cầu của công ty B không đổi
