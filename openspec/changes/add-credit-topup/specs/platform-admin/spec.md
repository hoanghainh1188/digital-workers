## MODIFIED Requirements

### Requirement: Điều chỉnh credit tay
Platform admin SHALL cộng hoặc trừ credit của một công ty bằng một giao dịch mới, bắt buộc chọn lý do (credit dùng thử, bù lỗi hệ thống, khác) và ghi chú. Lý do "đã nhận chuyển khoản" MUST NOT dùng được cho điều chỉnh mới; tiền chuyển khoản đi qua lần nạp, kể cả lần nạp platform admin tạo hộ (0.2 #321). Trừ quá số dư hiện có MUST bị chặn; gửi lại cùng một yêu cầu MUST NOT tạo giao dịch thứ hai.

#### Scenario: Cộng credit đã nhận chuyển khoản
- **WHEN** platform admin gửi điều chỉnh cộng 2.000.000đ với lý do "Đã nhận chuyển khoản"
- **THEN** API trả 400 kèm hướng dẫn tạo lần nạp hộ, và không có giao dịch mới

#### Scenario: Cộng credit bù lỗi hệ thống
- **WHEN** platform admin cộng 2.000.000đ cho công ty có số dư 0đ, lý do "Bù lỗi hệ thống", có ghi chú
- **THEN** công ty có giao dịch +2.000.000đ, số dư 2.000.000đ, và lần gọi mô hình tiếp theo của công ty được thực hiện

#### Scenario: Thiếu ghi chú
- **WHEN** platform admin gửi điều chỉnh không có ghi chú
- **THEN** API trả 400 và không có giao dịch mới

#### Scenario: Trừ quá số dư
- **WHEN** platform admin trừ 100.000đ của công ty có số dư 86.200đ
- **THEN** API từ chối và số dư giữ 86.200đ

#### Scenario: Gửi lại yêu cầu
- **WHEN** cùng một yêu cầu cộng credit (cùng khoá chống lặp) được gửi hai lần
- **THEN** chỉ có một giao dịch và lần gửi thứ hai trả lại kết quả của lần đầu

#### Scenario: Ghi chú chứa số tài khoản
- **WHEN** ghi chú có một dãy từ 9 chữ số liền nhau trở lên
- **THEN** API trả 400 với lỗi không ghi số tài khoản đầy đủ
