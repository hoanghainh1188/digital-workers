# worker-budget Specification

## Purpose
Tính số credit một worker đã dùng trong tháng từ `CostEntry` và cho biết worker còn ngân sách tháng hay không, để runtime ngừng giao việc mới cho worker hết ngân sách (#018) và giao diện hiện mức dùng so với ngân sách.

## Requirements

### Requirement: Chi phí tháng của worker
Chi phí tháng của một worker SHALL là tổng số tiền bán (đã nhân hệ số) của các `CostEntry` gắn với worker đó trong tháng dương lịch theo giờ Việt Nam (UTC+7), làm tròn xuống tới đồng. Chi phí MUST chỉ tính trong công ty của worker.

#### Scenario: Tính theo tháng giờ Việt Nam
- **WHEN** một lần gọi của worker diễn ra lúc 23:30 ngày 30/11 giờ Việt Nam (16:30 UTC)
- **THEN** chi phí đó tính vào tháng 11

#### Scenario: Lần gọi đầu tháng
- **WHEN** một lần gọi diễn ra lúc 00:10 ngày 01/12 giờ Việt Nam (17:10 UTC ngày 30/11)
- **THEN** chi phí đó tính vào tháng 12, không tính vào tháng 11

#### Scenario: Công ty khác không cộng vào
- **WHEN** truy vấn chi phí tháng của worker công ty A bằng ngữ cảnh công ty B
- **THEN** kết quả là 0đ

### Requirement: Kiểm tra ngân sách tháng
Hệ thống SHALL cho biết worker còn ngân sách hay đã hết, so chi phí tháng với ngân sách tháng được truyền vào. Chi phí tháng bằng hoặc vượt ngân sách MUST trả "hết ngân sách". Kiểm tra này chỉ dùng khi nhận việc mới; việc đang chạy không bị dừng vì hết ngân sách (#018).

#### Scenario: Còn ngân sách
- **WHEN** worker có ngân sách 300.000đ và chi phí tháng 268.900đ
- **THEN** kiểm tra trả còn ngân sách 31.100đ

#### Scenario: Hết ngân sách
- **WHEN** worker có ngân sách 300.000đ và chi phí tháng 300.000đ
- **THEN** kiểm tra trả hết ngân sách

#### Scenario: Sang tháng mới
- **WHEN** worker đã hết ngân sách tháng 11 và kiểm tra chạy ngày 01/12
- **THEN** kiểm tra trả còn ngân sách

### Requirement: Cảnh báo 80% ngân sách
Khi một `Task` kết thúc mà chi phí tháng của worker đạt từ 80% ngân sách tháng trở lên, người quản lý worker SHALL nhận email cảnh báo **một lần mỗi worker mỗi tháng** (giờ Việt Nam). Email MUST chỉ gồm tên worker, chi phí, ngân sách, phần trăm đã dùng và link hồ sơ. Tăng ngân sách sau đó MUST NOT làm gửi lại trong tháng. Email hết ngân sách vẫn theo #129, độc lập với cảnh báo này.

#### Scenario: Chạm 80%
- **WHEN** worker ngân sách 300.000đ có chi phí tháng lên 241.000đ sau khi một `Task` kết thúc
- **THEN** người quản lý worker nhận một email "đã dùng 80% ngân sách tháng"

#### Scenario: Không gửi lại trong tháng
- **WHEN** worker đã được cảnh báo 80% tháng 12 và chi phí tiếp tục tăng lên 95%, hoặc Owner tăng ngân sách rồi chi phí lại chạm 80%
- **THEN** không có email cảnh báo 80% thứ hai trong tháng 12

#### Scenario: Sang tháng mới
- **WHEN** worker đã được cảnh báo tháng 11 và chạm 80% ngân sách tháng 12
- **THEN** người quản lý nhận email cảnh báo tháng 12

#### Scenario: Hai runner cùng kết thúc việc
- **WHEN** hai `Task` của cùng worker kết thúc cùng lúc và cùng đẩy chi phí qua 80%
- **THEN** người quản lý chỉ nhận một email

#### Scenario: Công ty khác
- **WHEN** worker công ty A chạm 80% ngân sách
- **THEN** chỉ người quản lý worker đó ở công ty A nhận email, không ai ở công ty B nhận
