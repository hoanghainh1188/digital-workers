## ADDED Requirements

### Requirement: Chọn mô hình của trợ lý tạo kỹ năng
Platform admin SHALL chọn mô hình của trợ lý tạo kỹ năng (nhà cung cấp + mã mô hình) trong các mô hình đang có giá. Chưa chọn thì trợ lý MUST dùng mô hình chung của worker. Mô hình chưa có giá MUST NOT chọn được. Đổi mô hình MUST ghi nhật ký cấp platform và áp dụng cho lượt sau của mọi phiên, kể cả phiên đang mở. Người không phải platform admin MUST NOT đổi hay xem cài đặt này.

#### Scenario: Chọn mô hình có giá
- **WHEN** platform admin chọn `anthropic:claude-haiku-5-5` đang có giá
- **THEN** lượt tiếp theo của mọi phiên trình tạo gọi mô hình đó, và nhật ký platform có một dòng đổi mô hình

#### Scenario: Mô hình chưa có giá
- **WHEN** platform admin chọn một mô hình chưa có trong bảng giá
- **THEN** API trả 400 và cài đặt không đổi

#### Scenario: Chưa chọn
- **WHEN** chưa có cài đặt mô hình trợ lý và một phiên bắt đầu lượt đầu tiên
- **THEN** trợ lý dùng mô hình chung của worker

#### Scenario: Owner công ty thử đổi
- **WHEN** Owner của một công ty gọi API đổi mô hình trợ lý
- **THEN** API trả 404 như các route quản trị platform khác và cài đặt không đổi
