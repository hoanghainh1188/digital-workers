## ADDED Requirements

### Requirement: File của lần chạy script 90 ngày
Nội dung file vào và file ra của `SkillRun` SHALL bị xoá khi quá 90 ngày kể từ lúc chạy (#019), cùng việc dọn hằng đêm. `SkillRun` (tên, cỡ, kết quả, tiền) và `CostEntry` MUST còn nguyên. Link tải file đã xoá MUST trả 404 kèm câu "file đã quá 90 ngày". Mỗi file bị xoá theo đúng công ty của nó.

#### Scenario: File quá 90 ngày
- **WHEN** việc dọn chạy và có file ra của một `SkillRun` chạy 91 ngày trước và một `SkillRun` chạy hôm qua
- **THEN** nội dung file 91 ngày bị xoá, `SkillRun` vẫn còn tên và cỡ file, file hôm qua còn tải được

#### Scenario: Hai công ty
- **WHEN** công ty A và công ty B đều có file `SkillRun` quá 90 ngày
- **THEN** file quá hạn của cả hai bị xoá, không file nào còn hạn của công ty nào bị xoá

### Requirement: File giả của chạy thử
File giả tải lên để chạy thử SHALL bị xoá khi `Review` được duyệt, bị từ chối hoặc chuyển "Đã thay". File giả của `Review` còn chờ quá 30 ngày MUST bị xoá ở việc dọn hằng đêm. File ra của các lần chạy thử MUST bị xoá cùng lúc với file giả. `SkillRun` của các lần chạy thử MUST còn.

#### Scenario: Duyệt xong
- **WHEN** Admin duyệt đầy đủ `Review` có 1 file giả và 2 lần chạy thử
- **THEN** file giả và file ra của 2 lần chạy thử bị xoá, 2 `SkillRun` vẫn còn trong lịch sử `Review`

#### Scenario: Review chờ lâu
- **WHEN** việc dọn chạy và một `Review` đang chờ có file giả tải lên 31 ngày trước
- **THEN** file giả bị xoá, `Review` vẫn đang chờ, và chạy thử lại cần tải file giả mới
