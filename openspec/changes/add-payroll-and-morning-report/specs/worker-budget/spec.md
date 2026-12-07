## ADDED Requirements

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
