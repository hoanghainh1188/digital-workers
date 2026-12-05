# connectors Specification

## Purpose
Khung connector của platform: cách một connector (Google Sheets, email, …) được khai báo và cắm vào mà không sửa lõi, cách công ty kết nối tài khoản ngoài và đăng ký file được dùng, và cách giữ thông tin xác thực bí mật.

## Requirements

### Requirement: Connector khai báo theo kiểu MCP tool
Mỗi connector SHALL khai báo trong code danh sách tool của nó theo kiểu MCP tool: tên, mô tả tiếng Việt, tham số dạng JSON Schema và kết quả dạng nội dung văn bản. Mỗi tool MUST khai báo mức quyền cần (`read`, `draft` hoặc `write`) và nhãn dữ liệu (`group` hoặc `private`, mặc định `private` — #152). Mô hình MUST NOT thêm hay đổi được tool.

#### Scenario: Tool khai báo đủ
- **WHEN** hệ thống đọc khai báo của tool `sheets_read_range`
- **THEN** tool có tên, mô tả, tham số JSON Schema, mức quyền `read` và nhãn dữ liệu `private`

#### Scenario: Mô hình bịa tool connector
- **WHEN** mô hình gọi tool `sheets_delete_file` không có trong khai báo của connector nào
- **THEN** không có gì được gọi tới Google và mô hình nhận lỗi tool không có

### Requirement: Thêm connector không sửa lõi
Connector SHALL được đăng ký bằng một mục trong danh sách connector của code. Runtime, danh mục hành động cần duyệt, API quản lý và giao diện MUST đọc danh sách đó, nên thêm connector mới chỉ cần thêm gói connector và một mục đăng ký (FR-07-05).

#### Scenario: Connector mới trong danh mục duyệt
- **WHEN** một connector mới được đăng ký với một tool mức `write`
- **THEN** tool đó xuất hiện trong danh mục hành động có thể đặt quy tắc duyệt mà không sửa mã của bộ máy duyệt

#### Scenario: Connector chưa đăng ký
- **WHEN** gọi API quản lý với một loại connector không có trong danh sách đăng ký
- **THEN** API trả 404

### Requirement: Kết nối của công ty
Mỗi công ty SHALL có tối đa một kết nối cho mỗi loại connector. Chỉ Owner và Admin MUST tạo, thay, kiểm tra lại hoặc gỡ được kết nối (ma trận quyền "Kết nối kênh chat, connector"). Mỗi lần đổi MUST có `AuditEvent` không chứa thông tin xác thực.

#### Scenario: Admin kết nối
- **WHEN** Admin lưu thông tin xác thực hợp lệ cho Google Sheets
- **THEN** kết nối ở trạng thái hoạt động và có `AuditEvent` `connector.connected` không chứa khoá

#### Scenario: Trưởng phòng thử kết nối
- **WHEN** Trưởng phòng gọi API lưu thông tin xác thực Google Sheets
- **THEN** API trả 403, không có gì được lưu và có `AuditEvent` từ chối

#### Scenario: Kết nối thứ hai
- **WHEN** Admin lưu thông tin xác thực khi công ty đã có kết nối Google Sheets
- **THEN** kết nối cũ được thay bằng thông tin mới, công ty vẫn chỉ có một kết nối và quyền của worker trên các file giữ nguyên

#### Scenario: Tách công ty
- **WHEN** Admin công ty A đọc trang connector
- **THEN** chỉ thấy kết nối và file của công ty A, không thấy gì của công ty B

### Requirement: Thông tin xác thực không trả ra ngoài
Thông tin xác thực của connector SHALL được mã hoá trước khi lưu và gắn với đúng kết nối. API, giao diện, log, `AuditEvent` và thông báo lỗi MUST NOT chứa thông tin xác thực; API chỉ trả "đã cấu hình" và phần công khai cần cho người dùng (vd. email service account) (FR-07-04).

#### Scenario: Đọc kết nối
- **WHEN** Owner gọi API đọc kết nối Google Sheets đã cấu hình
- **THEN** kết quả có "đã cấu hình" và email service account, không có khoá riêng hay bất kỳ phần nào của nó

#### Scenario: Lưu khoá sai định dạng
- **WHEN** Admin lưu một khoá JSON thiếu trường bắt buộc
- **THEN** API trả 400 với lỗi chỉ nêu tên trường thiếu, không lặp lại nội dung đã gửi

#### Scenario: Khoá trong cơ sở dữ liệu
- **WHEN** đọc thẳng dòng kết nối trong cơ sở dữ liệu
- **THEN** khoá chỉ có ở dạng đã mã hoá, và bản mã chép sang kết nối khác không mở được

### Requirement: Gỡ kết nối
Owner hoặc Admin SHALL gỡ được kết nối. Gỡ kết nối MUST xoá thông tin xác thực, mọi file đã đăng ký của kết nối đó và mọi quyền của worker trên các file đó, trong một lần.

#### Scenario: Gỡ kết nối đang dùng
- **WHEN** Owner gỡ kết nối Google Sheets mà ba worker đang có quyền trên hai file
- **THEN** kết nối, hai file và mọi quyền liên quan không còn, và có `AuditEvent` `connector.disconnected`

#### Scenario: Nhân viên gỡ kết nối
- **WHEN** Nhân viên gọi API gỡ kết nối
- **THEN** API trả 403 và kết nối còn nguyên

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

### Requirement: Kiểm tra lại kết nối
Owner hoặc Admin SHALL kiểm tra lại được kết nối. Khi Google từ chối thông tin xác thực (lúc kiểm tra hoặc lúc worker dùng), kết nối MUST chuyển sang trạng thái "cần kiểm tra"; worker gọi tool của kết nối đó nhận lỗi, không gọi tới Google cho tới khi kiểm tra lại thành công.

#### Scenario: Khoá bị thu hồi
- **WHEN** khoá service account bị xoá trên Google và worker đọc một file
- **THEN** mô hình nhận lỗi "Kết nối Google Sheets cần kiểm tra lại", kết nối chuyển sang "cần kiểm tra" và Owner / Admin thấy trạng thái đó trên trang connector

#### Scenario: Kiểm tra lại thành công
- **WHEN** Admin thay khoá mới rồi bấm "Kiểm tra lại"
- **THEN** kết nối trở lại hoạt động và worker dùng lại được
