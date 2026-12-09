# data-retention Specification

## Purpose
Hạn lưu dữ liệu của platform và việc dọn hằng đêm: nội dung hội thoại giữ 90 ngày, log việc và nhật ký giữ 1 năm, dọn trong cơ sở dữ liệu mà ứng dụng không tự xoá được nhật ký.

## Requirements

### Requirement: Dọn hằng đêm
Runner SHALL chạy việc dọn hạn lưu mỗi đêm lúc 03:30 giờ Việt Nam. Việc dọn MUST chạy được nhiều lần trong một ngày mà kết quả không đổi, chỉ đi qua một hàm của cơ sở dữ liệu, và xoá theo từng lô nhỏ, mỗi lô một giao dịch, để không khoá bảng lâu; kết nối của ứng dụng không có quyền `DELETE` trực tiếp trên bảng nhật ký.

#### Scenario: Chạy hai lần
- **WHEN** việc dọn chạy hai lần liền trong một đêm
- **THEN** lần thứ hai không xoá thêm gì

#### Scenario: Ứng dụng tự xoá nhật ký
- **WHEN** kết nối của ứng dụng chạy `DELETE` trên bảng nhật ký
- **THEN** cơ sở dữ liệu từ chối lệnh

### Requirement: Nội dung hội thoại 90 ngày
Nội dung tin nhắn (của người dùng, của worker, câu báo, thẻ duyệt) SHALL bị xoá khi quá 90 ngày kể từ lúc gửi (#019). `Task`, `CostEntry` và lần chạy lịch MUST còn nguyên. Việc dọn áp dụng cho mọi công ty, mỗi tin theo đúng công ty của nó.

#### Scenario: Tin quá 90 ngày
- **WHEN** việc dọn chạy và một cuộc trò chuyện có tin gửi 91 ngày trước và tin gửi hôm qua
- **THEN** tin 91 ngày bị xoá, tin hôm qua còn, `Task` của tin cũ vẫn còn với trạng thái và credit đã dùng

#### Scenario: Hai công ty
- **WHEN** công ty A và công ty B đều có tin quá 90 ngày
- **THEN** tin quá hạn của cả hai bị xoá, không tin nào còn hạn của công ty nào bị xoá

### Requirement: Nhật ký và log 1 năm
`AuditEvent` SHALL bị xoá khi quá 1 năm (#046); lần chạy lịch (không có nội dung) cũng giữ 1 năm. Sự kiện và lần chạy chưa tới 1 năm MUST còn nguyên.

#### Scenario: Nhật ký quá một năm
- **WHEN** việc dọn chạy khi công ty có `AuditEvent` 366 ngày trước và 300 ngày trước
- **THEN** sự kiện 366 ngày bị xoá, sự kiện 300 ngày còn

#### Scenario: Lần chạy lịch cũ
- **WHEN** việc dọn chạy khi có lần chạy lịch 400 ngày trước
- **THEN** lần chạy đó bị xoá, lịch vẫn còn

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
