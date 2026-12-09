## MODIFIED Requirements

### Requirement: Giao kỹ năng có script
Giao kỹ năng có script SHALL luôn tạo yêu cầu Chờ duyệt, kể cả khi Owner / Admin giao. Với worker Chính thức hoặc Tạm nghỉ, yêu cầu MUST kèm `Review` giao kỹ năng mức cao, và `Review` đó có điều kiện script nếu version đang dùng chưa qua kiểm duyệt script. Worker Thử việc lên Chính thức thì chỉ kỹ năng có script chưa qua kiểm duyệt script MUST chuyển Tạm khoá; muốn dùng lại thì gỡ rồi giao lại.

#### Scenario: Kỹ năng có script cho worker chính thức
- **WHEN** Owner giao cho worker Chính thức kỹ năng có script, version đang dùng đã kiểm duyệt script
- **THEN** API trả 202 kèm id `Review` giao kỹ năng mức cao đang chờ, không có điều kiện script, và worker chưa dùng kỹ năng cho tới khi `Review` được duyệt đầy đủ

#### Scenario: Version có script duyệt từ trước change này
- **WHEN** Admin giao cho worker Chính thức kỹ năng có script mà version đang dùng chưa qua kiểm duyệt script
- **THEN** API trả 202 kèm id `Review` có điều kiện script (xem hết script, chạy thử xong), và worker chưa dùng kỹ năng

#### Scenario: Kỹ năng có script cho worker thử việc
- **WHEN** Admin giao kỹ năng có script cho worker Thử việc
- **THEN** có yêu cầu giao Chờ duyệt; worker chỉ dùng kỹ năng sau khi Owner / Admin duyệt yêu cầu

#### Scenario: Worker được chính thức hoá khi đang có kỹ năng script
- **WHEN** worker Thử việc có hai kỹ năng có script, một kỹ năng ở version đã kiểm duyệt script và một chưa, được chuyển sang Chính thức
- **THEN** kỹ năng chưa qua kiểm duyệt script chuyển Tạm khoá, kỹ năng đã qua kiểm duyệt script và các kỹ năng không script vẫn có hiệu lực

#### Scenario: Version mới thêm script cho kỹ năng worker chính thức đang dùng
- **WHEN** Owner duyệt đầy đủ version có `scripts/` của một kỹ năng đang được worker Chính thức dùng, có đủ điều kiện script
- **THEN** version được đánh dấu đã kiểm duyệt script, worker Chính thức và worker Thử việc đều dùng version mới, không phần giao nào chuyển Tạm khoá

#### Scenario: Giao kỹ năng có script cho worker công ty khác
- **WHEN** Admin công ty A giao kỹ năng có script cho id worker của công ty B
- **THEN** API trả 404, không có yêu cầu hay `Review` nào được tạo
