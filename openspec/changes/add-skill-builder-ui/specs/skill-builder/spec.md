## ADDED Requirements

### Requirement: Thay đổi so với bản gốc ở phiên sửa
Trạng thái của một phiên sửa SHALL có số version gốc, trạng thái của version gốc, và thay đổi theo dòng giữa `SKILL.md` của bản gốc và bản nháp của phiên (các dòng giữ, thêm, bớt cùng tổng số dòng thêm và bớt). Phiên tạo mới MUST NOT có phần này. Chỉ người mở phiên MUST đọc được phần này, như mọi phần khác của phiên.

#### Scenario: Sửa bước 3 từ v3
- **WHEN** phiên sửa `lap-bao-gia` mở từ v3 chờ duyệt và trợ lý thay hai dòng của bước 3 bằng ba dòng
- **THEN** trạng thái phiên có version gốc 3 "chờ duyệt", thay đổi ghi +3 −2, và các dòng bớt / thêm nằm đúng chỗ bước 3

#### Scenario: Phiên tạo mới
- **WHEN** người dùng đọc trạng thái một phiên tạo mới
- **THEN** trạng thái không có version gốc hay thay đổi theo dòng

#### Scenario: Người công ty khác đọc phiên sửa
- **WHEN** người dùng công ty B gọi API trạng thái bằng id phiên sửa của công ty A
- **THEN** API trả 404 và không lộ nội dung bản gốc hay thay đổi
