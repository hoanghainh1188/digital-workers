# approval-rules Specification

## Purpose
Quy tắc duyệt của worker: những hành động nào của worker phải dừng chờ người duyệt, trong điều kiện nào, ai duyệt — khai báo bằng một câu đọc được, kiểm tra trong code, không dựa vào mô hình.

## Requirements

### Requirement: Danh mục hành động do code định nghĩa
Hệ thống SHALL có một danh mục hành động trong code. Mỗi hành động là một tool có ảnh hưởng (ghi dữ liệu hoặc gửi ra ngoài), có tên tiếng Việt, mức rủi ro và danh sách điều kiện khai báo được. Tool chỉ đọc (đọc kỹ năng, đọc dữ liệu) MUST NOT là hành động. Chạy script của kỹ năng MUST NOT là hành động cần duyệt từng lần: script được duyệt một lần khi giao kỹ năng (#015, #191). Ghi dữ liệu và gửi ra ngoài MUST có mức rủi ro cao (#010), trừ ghi nháp của connector (#210).

#### Scenario: Tool đọc kỹ năng
- **WHEN** worker gọi `load_skill`
- **THEN** đó không phải hành động, không bị đánh giá quy tắc duyệt

#### Scenario: Hành động gửi ra ngoài
- **WHEN** hệ thống đọc danh mục cho hành động "Gửi tin thử ra ngoài"
- **THEN** hành động có mức rủi ro cao và các điều kiện: luôn luôn, người nhận ngoài công ty, số tiền lớn hơn một ngưỡng

### Requirement: Hành động của connector trong danh mục
Tool mức `draft` và `write` của connector SHALL vào danh mục hành động. Ghi vào file thật và gửi email MUST có mức rủi ro cao (#010); ghi vào trang nháp riêng của worker và tạo thư nháp email MUST có mức rủi ro thường (#210, #220). Tool mức `read` MUST NOT là hành động.

#### Scenario: Ghi Google Sheets
- **WHEN** hệ thống đọc danh mục cho hành động "Ghi vào Google Sheets" (sửa ô hoặc thêm dòng)
- **THEN** hành động có mức rủi ro cao và chỉ có điều kiện "luôn luôn"

#### Scenario: Ghi nháp Google Sheets
- **WHEN** hệ thống đọc danh mục cho hành động "Ghi nháp vào Google Sheets"
- **THEN** hành động có mức rủi ro thường, không có quy tắc Bắt buộc và có điều kiện "luôn luôn"

#### Scenario: Đọc Google Sheets
- **WHEN** worker gọi `sheets_read_range`
- **THEN** đó không phải hành động, không bị đánh giá quy tắc duyệt

#### Scenario: Quy tắc cho hành động worker không có quyền
- **WHEN** Trưởng phòng thêm quy tắc cho "Ghi vào Google Sheets" ở worker chưa có quyền `write` trên file nào
- **THEN** quy tắc được lưu nhưng worker vẫn không có tool ghi cho tới khi được cấp quyền

#### Scenario: Gửi email
- **WHEN** hệ thống đọc danh mục cho hành động "Gửi email"
- **THEN** hành động có mức rủi ro cao và chỉ có điều kiện "luôn luôn"

#### Scenario: Soạn nháp email
- **WHEN** hệ thống đọc danh mục cho hành động "Soạn nháp email"
- **THEN** hành động có mức rủi ro thường, không có quy tắc Bắt buộc và có điều kiện "luôn luôn"

#### Scenario: Đọc email
- **WHEN** worker gọi `email_search` hoặc `email_read`
- **THEN** đó không phải hành động, không bị đánh giá quy tắc duyệt

### Requirement: Quy tắc là một câu
Mỗi quy tắc SHALL gồm một hành động trong danh mục, một điều kiện trong danh sách của hành động đó và một người duyệt, và SHALL hiển thị thành câu "Khi [worker] [hành động] [điều kiện] thì cần [người duyệt] duyệt." Người duyệt MUST là một trong: người quản lý của worker, trưởng phòng của phòng worker, Owner hoặc Admin, một thành viên cụ thể đang hoạt động của công ty. Mỗi worker có tối đa 20 quy tắc.

#### Scenario: Thêm quy tắc ngưỡng số
- **WHEN** Trưởng phòng thêm quy tắc "gửi tin thử ra ngoài, số tiền lớn hơn 50.000.000đ, Owner hoặc Admin duyệt" cho worker phòng mình
- **THEN** quy tắc được lưu, hiển thị đúng câu đó và có `AuditEvent` thêm quy tắc

#### Scenario: Điều kiện không thuộc hành động
- **WHEN** API nhận quy tắc ghép hành động "Gửi tin thử ra ngoài" với điều kiện "chỉ với bảng"
- **THEN** API trả 400 và không có quy tắc mới

#### Scenario: Người duyệt là thành viên đã khoá
- **WHEN** API nhận quy tắc chọn người duyệt là một thành viên đã bị khoá
- **THEN** API trả 400 và không có quy tắc mới

### Requirement: Quy tắc bắt buộc cho hành động rủi ro cao
Mỗi hành động rủi ro cao mà worker có SHALL luôn có đúng một quy tắc **Bắt buộc**, mặc định "luôn luôn → người quản lý". Quy tắc Bắt buộc MUST NOT xoá được; đổi được người duyệt; điều kiện chỉ đổi được sang các điều kiện mà danh mục cho phép thu hẹp (gửi tin thử ra ngoài: "người nhận ngoài công ty"; ghi dữ liệu và gửi email: chỉ "luôn luôn" — #221).

#### Scenario: Xoá quy tắc bắt buộc
- **WHEN** Owner xoá quy tắc Bắt buộc của hành động gửi ra ngoài
- **THEN** API trả 409 và quy tắc vẫn còn

#### Scenario: Thu hẹp quy tắc bắt buộc
- **WHEN** Trưởng phòng đổi điều kiện quy tắc Bắt buộc của hành động gửi ra ngoài sang "người nhận ngoài công ty"
- **THEN** quy tắc được lưu với điều kiện mới, vẫn là Bắt buộc

#### Scenario: Chưa ai sửa quy tắc
- **WHEN** worker Chính thức có hành động rủi ro cao mà chưa ai thêm hay sửa quy tắc nào
- **THEN** hành động đó vẫn cần người quản lý duyệt theo quy tắc Bắt buộc mặc định

#### Scenario: Thu hẹp quy tắc bắt buộc của gửi email
- **WHEN** Owner đổi điều kiện quy tắc Bắt buộc của "Gửi email" sang "người nhận ngoài công ty"
- **THEN** API trả 400, quy tắc giữ điều kiện "luôn luôn" và mọi lần gửi email vẫn cần duyệt

#### Scenario: Đổi người duyệt gửi email
- **WHEN** Owner đổi người duyệt quy tắc Bắt buộc của "Gửi email" sang "Owner hoặc Admin"
- **THEN** quy tắc được lưu, vẫn là Bắt buộc "luôn luôn", và có `AuditEvent` sửa quy tắc

### Requirement: Ai sửa quy tắc duyệt
Owner và Admin SHALL thêm, sửa, xoá quy tắc của mọi worker trong công ty; Trưởng phòng chỉ với worker phòng mình. Nhân viên, kể cả khi là người quản lý worker, MUST chỉ xem. Ai xem được hồ sơ worker thì xem được quy tắc. Mỗi lần thêm, sửa, xoá ghi `AuditEvent` không chứa giá trị ngưỡng hay tên bảng.

#### Scenario: Người quản lý là Nhân viên
- **WHEN** Nhân viên là người quản lý worker gọi API thêm quy tắc
- **THEN** API trả 403 và có `AuditEvent` truy cập bị từ chối

#### Scenario: Trưởng phòng phòng khác
- **WHEN** Trưởng phòng Kế toán sửa quy tắc của worker phòng Kinh doanh
- **THEN** API trả 403 và quy tắc giữ nguyên

#### Scenario: Worker công ty khác
- **WHEN** Owner công ty A gọi API đọc quy tắc của worker công ty B
- **THEN** API trả 404 như worker không tồn tại

### Requirement: Quyết định cần duyệt trong code
Khi worker định làm một hành động, hệ thống SHALL quyết định trong code, trên đúng tham số của hành động, những quy tắc nào khớp. Mô hình MUST NOT ảnh hưởng tới kết quả. Người nhận "ngoài công ty" là địa chỉ không phải email của một thành viên đang hoạt động của công ty. Không quy tắc nào khớp thì hành động chạy ngay.

#### Scenario: Người nhận trong công ty
- **WHEN** worker Chính thức có quy tắc Bắt buộc "người nhận ngoài công ty" gửi tin thử tới email của một thành viên đang hoạt động
- **THEN** không có `Approval` và hành động chạy ngay

#### Scenario: Người nhận ngoài công ty
- **WHEN** cùng worker đó gửi tới `minhphat.dl@gmail.com`
- **THEN** có `Approval` chờ người quản lý duyệt và hành động chưa chạy

#### Scenario: Ngưỡng số
- **WHEN** worker có quy tắc "số tiền lớn hơn 50.000.000đ → Owner hoặc Admin" gửi tin thử với số tiền 50.000.000đ
- **THEN** quy tắc đó không khớp vì không lớn hơn ngưỡng

### Requirement: Nhiều quy tắc cùng khớp
Khi nhiều quy tắc cùng khớp một hành động, `Approval` SHALL cần đủ một lần đồng ý từ mỗi nhóm người duyệt khác nhau của các quy tắc đó. Một người thuộc nhiều nhóm MUST đáp ứng tất cả các nhóm đó bằng một lần bấm.

#### Scenario: Quy tắc bắt buộc và quy tắc ngưỡng
- **WHEN** gửi tin thử ngoài công ty với số tiền 80.000.000đ khớp quy tắc Bắt buộc (người quản lý) và quy tắc ngưỡng (Owner hoặc Admin)
- **THEN** `Approval` chỉ được duyệt khi người quản lý và một Owner hoặc Admin đều đã đồng ý

#### Scenario: Một người thuộc hai nhóm
- **WHEN** người quản lý của worker là Admin và bấm Đồng ý cho `Approval` cần người quản lý và Owner hoặc Admin
- **THEN** `Approval` được duyệt bằng một lần bấm đó

### Requirement: Worker Nháp và Thử việc cần duyệt mọi hành động
Worker Nháp hoặc Thử việc SHALL cần **người quản lý** duyệt mọi hành động, bất kể quy tắc của worker (FR-02-03). Quy tắc của worker MUST chỉ có hiệu lực khi worker Chính thức. Câu trả lời trong chat và tool chỉ đọc MUST NOT cần duyệt.

#### Scenario: Thử việc với người nhận trong công ty
- **WHEN** worker Thử việc gửi tin thử tới email của một thành viên đang hoạt động
- **THEN** có `Approval` chờ người quản lý duyệt, dù quy tắc Bắt buộc chỉ áp cho người nhận ngoài công ty

#### Scenario: Thử việc chỉ trả lời
- **WHEN** worker Thử việc trả lời câu hỏi trong web chat mà không gọi hành động nào
- **THEN** câu trả lời được gửi, không có `Approval`

### Requirement: Người duyệt thay thế
Khi nhóm người duyệt không có ai (worker chưa có người quản lý, phòng chưa có trưởng phòng, thành viên cụ thể đã bị khoá), nhóm đó SHALL được thay bằng "Owner hoặc Admin". Owner và Admin MUST NOT duyệt thay việc của nhóm người duyệt khác khi nhóm đó còn người.

#### Scenario: Worker chưa có người quản lý
- **WHEN** worker Thử việc "Chưa có người quản lý" gọi hành động
- **THEN** `Approval` chờ Owner hoặc Admin duyệt

#### Scenario: Owner bấm việc của người quản lý
- **WHEN** Owner không phải người quản lý bấm Đồng ý một `Approval` chỉ cần người quản lý
- **THEN** API trả 403 và `Approval` vẫn chờ
