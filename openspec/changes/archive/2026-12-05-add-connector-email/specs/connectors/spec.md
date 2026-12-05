## MODIFIED Requirements

### Requirement: File được dùng
Owner hoặc Admin SHALL đăng ký một tài nguyên của connector ("file"): bằng **link** (file Google Sheets) hoặc bằng **biểu mẫu** do connector khai báo (bộ lọc email), có thể kèm danh sách lựa chọn lấy từ kết nối (thư mục). Hệ thống MUST mở thử tài nguyên bằng kết nối của công ty trước khi lưu; mở được thì lưu, không mở được thì không lưu và báo cần làm gì. Gỡ tài nguyên MUST xoá mọi quyền của worker trên nó.

#### Scenario: Thêm file đã chia sẻ
- **WHEN** Admin dán link một file Sheets đã chia sẻ cho email service account
- **THEN** file được lưu với tên lấy từ Google và có `AuditEvent` không chứa tên file

#### Scenario: Thêm file chưa chia sẻ
- **WHEN** Admin dán link một file chưa chia sẻ cho service account
- **THEN** API trả 422 với câu "Hãy chia sẻ file cho <email service account> rồi thử lại" và không có gì được lưu

#### Scenario: Link không phải Sheets
- **WHEN** Admin dán một link không phải Google Sheets
- **THEN** API trả 400 và không gọi tới Google

#### Scenario: File của công ty khác
- **WHEN** Admin công ty A gọi API gỡ file bằng id file của công ty B
- **THEN** API trả 404 và file của công ty B còn nguyên

#### Scenario: Chưa có kết nối
- **WHEN** Admin thêm file khi công ty chưa kết nối Google Sheets
- **THEN** API trả 409 với lỗi chưa kết nối

#### Scenario: Thêm tài nguyên bằng biểu mẫu
- **WHEN** Admin gửi biểu mẫu bộ lọc email (tên, thư mục chọn từ danh sách thư mục của hộp thư, người gửi) cho connector email
- **THEN** hệ thống kiểm thư mục bằng kết nối của công ty rồi lưu bộ lọc với tên Admin đặt

#### Scenario: Sai loại tài nguyên
- **WHEN** Admin gửi một link tới connector email, hoặc một biểu mẫu tới connector Google Sheets
- **THEN** API trả 400 và không gọi tới máy chủ ngoài

#### Scenario: Danh sách lựa chọn của công ty khác
- **WHEN** Trưởng phòng hoặc Nhân viên gọi API lấy danh sách thư mục của connector email
- **THEN** API trả 403; Owner / Admin chỉ nhận thư mục từ hộp thư của chính công ty mình
