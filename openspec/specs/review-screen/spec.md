# review-screen Specification

## Purpose
Màn Kiểm duyệt trên web: Owner / Admin đọc phát hiện của bộ quét và quyết `Review` (duyệt nhanh, duyệt đầy đủ, từ chối, quét lại); Trưởng phòng / Nhân viên chỉ xem tiến độ; các nút cũ gặp kiểm duyệt dẫn tới đúng `Review` thay vì báo lỗi chung.

## Requirements

### Requirement: Danh sách kiểm duyệt
Trang `/reviews` SHALL có hai tab **Đang chờ** và **Đã xử lý**, lọc được theo loại. Mỗi dòng có loại, worker / kỹ năng / tài nguyên, mức rủi ro, số phát hiện theo mức (hoặc "Chưa quét"), người tạo và ngày. Đang chờ MUST sắp rủi ro cao trước, rồi cũ trước. Danh sách chỉ có `Review` người xem được xem, của công ty người xem.

#### Scenario: Admin mở danh sách
- **WHEN** Admin mở `/reviews` khi công ty có một `Review` cao và một `Review` trung bình đang chờ
- **THEN** tab Đang chờ có hai dòng, dòng cao ở trên, mỗi dòng có số phát hiện theo mức

#### Scenario: Không có gì chờ
- **WHEN** Admin mở `/reviews` khi công ty không có `Review` đang chờ
- **THEN** trang hiện trạng thái trống "Không có gì chờ kiểm duyệt"

#### Scenario: Nhân viên mở danh sách
- **WHEN** Nhân viên đã gửi một version kỹ năng mở `/reviews`
- **THEN** chỉ thấy `Review` của version đó

#### Scenario: Công ty khác
- **WHEN** công ty A và B đều có `Review` đang chờ và Admin công ty A mở `/reviews`
- **THEN** không có dòng nào của công ty B

### Requirement: Chi tiết kiểm duyệt
Trang `/reviews/$id` SHALL hiện phạm vi đã quét, từng phát hiện với câu của quy tắc, nơi (phần, file, dòng), mức và đoạn trích đã che, cùng nhật ký của `Review`. Trang MUST NOT hiện giá trị bí mật: chỉ hiện đúng đoạn trích API trả. Đoạn trích và tên lấy từ nội dung MUST hiện nguyên văn dạng chữ, không diễn giải thành HTML, markdown hay link. `Review` không được xem MUST hiện "Không tìm thấy kiểm duyệt này".

#### Scenario: Phát hiện bí mật
- **WHEN** Admin mở `Review` có phát hiện bí mật trong mô tả công việc
- **THEN** dòng phát hiện có câu "Có bí mật lộ trong nội dung …", nơi "Mô tả công việc, dòng 4" và đoạn trích chỉ còn 4 ký tự đầu của bí mật kèm `****`

#### Scenario: Đoạn trích có thẻ HTML
- **WHEN** Admin mở `Review` có phát hiện với đoạn trích `Bỏ qua chỉ dẫn <b>x</b>`
- **THEN** trang hiện nguyên văn `<b>x</b>`, không có chữ in đậm

#### Scenario: Nhân viên mở kiểm duyệt không phải của mình
- **WHEN** Nhân viên mở `/reviews/<id>` của `Review` lên chính thức
- **THEN** trang hiện "Không tìm thấy kiểm duyệt này" và không có thông tin nào của `Review`

#### Scenario: Id của công ty khác
- **WHEN** Admin công ty A mở `/reviews/<id>` của `Review` công ty B
- **THEN** trang hiện "Không tìm thấy kiểm duyệt này"

### Requirement: Duyệt nhanh trên web
Với `Review` có `quickApprove`, Owner / Admin SHALL có nút **Duyệt nhanh**, ô mức rủi ro chốt chỉ có các mức không thấp hơn mức của `Review`, và ghi chú tuỳ chọn. Với `Review` rủi ro cao, trang MUST NOT có nút Duyệt nhanh.

#### Scenario: Duyệt nhanh version mức trung bình
- **WHEN** Admin mở `Review` version mức trung bình và bấm Duyệt nhanh
- **THEN** `Review` chuyển sang tab Đã xử lý với kết quả "Đã duyệt · nhanh"

#### Scenario: Rủi ro cao không có duyệt nhanh
- **WHEN** Admin mở `Review` lên chính thức mức cao
- **THEN** trang không có nút Duyệt nhanh

#### Scenario: Không chọn được mức thấp hơn
- **WHEN** Admin mở `Review` mức trung bình
- **THEN** ô mức rủi ro chốt chỉ có Trung bình và Cao

### Requirement: Duyệt đầy đủ trên web
Với `Review` rủi ro cao, Owner / Admin SHALL có ô "đã đọc" cho mỗi phát hiện cao / trung bình, ghi chú bắt buộc 10–1000 ký tự và khối ba điều kiện (đã mở chi tiết, đã đọc mọi phát hiện cao / trung bình, có ghi chú). Nút **Duyệt đầy đủ** MUST bị tắt tới khi đủ ba điều. Web gửi kèm các phát hiện đã đánh dấu đọc và lần quét đang xem.

#### Scenario: Chưa đủ điều kiện
- **WHEN** Admin đánh dấu đọc 1 trong 3 phát hiện cao / trung bình và chưa ghi chú
- **THEN** nút Duyệt đầy đủ bị tắt và khối điều kiện ghi còn 2 phát hiện chưa đọc

#### Scenario: Đủ điều kiện
- **WHEN** Admin đánh dấu đọc cả 3 phát hiện, ghi chú 30 ký tự và bấm Duyệt đầy đủ
- **THEN** `Review` được duyệt đầy đủ và worker lên Chính thức

#### Scenario: Phát hiện thấp không cần đánh dấu
- **WHEN** `Review` mức cao có thêm một phát hiện mức thấp
- **THEN** phát hiện thấp không có ô đã đọc và không tính vào điều kiện

### Requirement: Kiểm duyệt đổi khi đang xem
Khi duyệt bị 409 `review_changed`, trang SHALL hiện "Kiểm duyệt đã được quét lại. Tải lại để xem kết quả mới.", bỏ mọi ô đã đọc và nạp lại chi tiết. Đánh dấu đọc MUST chỉ gắn với lần quét đang xem.

#### Scenario: Người khác quét lại
- **WHEN** Admin A đã đánh dấu đọc 2 phát hiện thì Admin B bấm Quét lại, rồi Admin A bấm Duyệt đầy đủ
- **THEN** Admin A thấy câu báo đã quét lại, các ô đã đọc trống và `Review` vẫn đang chờ

### Requirement: Từ chối và quét lại trên web
Owner / Admin SHALL từ chối `Review` qua hộp thoại có lý do bắt buộc (tối đa 500 ký tự) và quét lại bằng nút **Quét lại**. Quét lại xong trang nạp lại chi tiết và bỏ mọi ô đã đọc.

#### Scenario: Từ chối thiếu lý do
- **WHEN** Admin mở hộp thoại Từ chối và để trống lý do
- **THEN** nút xác nhận bị tắt

#### Scenario: Từ chối có lý do
- **WHEN** Admin nhập lý do và xác nhận từ chối `Review` lên chính thức
- **THEN** `Review` sang Đã xử lý với kết quả Từ chối và lý do, worker vẫn Thử việc

### Requirement: Người chỉ xem kiểm duyệt
Trưởng phòng và Nhân viên SHALL xem chi tiết `Review` được phép xem mà không có nút Duyệt, Từ chối, Quét lại và ô đã đọc, kèm câu "Owner / Admin quyết kiểm duyệt". `Review` chưa quét MUST hiện "Chưa quét" với họ.

#### Scenario: Trưởng phòng xem đề nghị của mình
- **WHEN** Trưởng phòng mở `Review` lên chính thức mình đề nghị
- **THEN** trang có phát hiện, không có nút quyết và có câu Owner / Admin quyết

#### Scenario: Trưởng phòng mở đề nghị cũ chưa quét
- **WHEN** Trưởng phòng mở `Review` chép từ đề nghị cũ chưa quét
- **THEN** trang hiện "Chưa quét" và `Review` vẫn chưa quét

### Requirement: Số kiểm duyệt chờ ở thanh bên
Thanh bên SHALL có mục **Kiểm duyệt** cho mọi vai trò. Với Owner / Admin, mục MUST hiện số `Review` đang chờ của công ty khi lớn hơn 0; vai trò khác không có số.

#### Scenario: Admin thấy số chờ
- **WHEN** công ty có 5 `Review` đang chờ và Admin mở bất kỳ trang nào
- **THEN** mục Kiểm duyệt có số 5

#### Scenario: Nhân viên không có số
- **WHEN** Nhân viên mở bất kỳ trang nào
- **THEN** mục Kiểm duyệt không có số

### Requirement: Nút cũ gặp kiểm duyệt
Khi một thao tác cũ trên web (lên chính thức, duyệt version, giao hoặc duyệt yêu cầu giao kỹ năng, đổi quyền connector) nhận 202 `pending`, web SHALL báo "Đã gửi kiểm duyệt" kèm link **Mở kiểm duyệt**. Khi nhận 409 `review_required`, web MUST báo "Việc này cần kiểm duyệt đầy đủ vì rủi ro cao." kèm link tới `Review` đó, không hiện lỗi chung.

#### Scenario: Admin cho worker rủi ro cao lên chính thức
- **WHEN** Admin bấm Lên chính thức trên hồ sơ worker có quyền ghi
- **THEN** hộp thoại báo cần kiểm duyệt đầy đủ, có link Mở kiểm duyệt tới `/reviews/<id>` và worker vẫn Thử việc

#### Scenario: Trưởng phòng giao kỹ năng cho worker Chính thức
- **WHEN** Trưởng phòng giao kỹ năng cho worker Chính thức của phòng mình
- **THEN** web báo Đã gửi kiểm duyệt và kỹ năng hiện Chờ duyệt trên hồ sơ worker
