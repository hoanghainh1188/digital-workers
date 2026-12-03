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
