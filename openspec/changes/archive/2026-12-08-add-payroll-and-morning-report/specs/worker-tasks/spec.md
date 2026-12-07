## ADDED Requirements

### Requirement: Kỹ năng của Task
Mỗi `Task` SHALL ghi kỹ năng đầu tiên worker nạp thành công bằng `load_skill` trong `Task` đó, làm "loại việc" cho định mức giờ công. Lần nạp sau, lần nạp lỗi và `read_skill_file` MUST NOT đổi kỹ năng đã ghi. `Task` không nạp kỹ năng nào và `Task` có trước change này không có kỹ năng. Kỹ năng ghi trên `Task` MUST thuộc cùng công ty.

#### Scenario: Nạp hai kỹ năng
- **WHEN** worker nạp "lap-bao-gia" rồi "tra-cuu-ton-kho" trong cùng một `Task`
- **THEN** kỹ năng của `Task` là "lap-bao-gia"

#### Scenario: Nạp kỹ năng không được giao
- **WHEN** worker gọi `load_skill` với kỹ năng chưa giao cho nó rồi nạp "lap-bao-gia"
- **THEN** lần đầu trả lỗi "không có kỹ năng này" và kỹ năng của `Task` là "lap-bao-gia"

#### Scenario: Không nạp kỹ năng
- **WHEN** worker trả lời một câu hỏi mà không gọi `load_skill`
- **THEN** `Task` không có kỹ năng

#### Scenario: Công ty khác
- **WHEN** runner ghi kỹ năng cho `Task` của công ty A bằng id kỹ năng của công ty B
- **THEN** không có gì được ghi
