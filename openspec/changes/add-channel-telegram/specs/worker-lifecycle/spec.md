# Spec Delta

## ADDED Requirements

### Requirement: Nghỉ việc rời nhóm chat
Khi worker sang Nghỉ việc, bot của worker SHALL rời mọi nhóm đã đăng ký và nhóm chờ; chat 1:1 với bot MUST trả "… đã nghỉ việc." cho tới khi Owner / Admin gỡ bot. Rời nhóm lỗi MUST NOT chặn việc chuyển trạng thái; hệ thống thử lại sau.

#### Scenario: Cho nghỉ việc worker có bot
- **WHEN** Owner cho worker có bot Telegram trong 2 nhóm nghỉ việc
- **THEN** bot rời cả 2 nhóm, nhóm sang đã rời, và người nhắn bot 1:1 nhận "… đã nghỉ việc."

#### Scenario: Telegram lỗi khi rời nhóm
- **WHEN** lệnh rời nhóm phía Telegram lỗi lúc worker nghỉ việc
- **THEN** worker vẫn sang Nghỉ việc, việc rời nhóm được thử lại và tin trong nhóm đó không được xử lý

#### Scenario: Người không có quyền
- **WHEN** Nhân viên gọi API cho worker có bot nghỉ việc
- **THEN** API trả 403 và bot vẫn ở trong nhóm
