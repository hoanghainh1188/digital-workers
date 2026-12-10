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
Với `Review` rủi ro cao, Owner / Admin SHALL có ô "đã đọc" cho mỗi phát hiện cao / trung bình, ghi chú bắt buộc 10–1000 ký tự và khối ba điều kiện (đã mở chi tiết, đã đọc mọi phát hiện cao / trung bình, có ghi chú). Nút **Duyệt đầy đủ** MUST bị tắt tới khi đủ mọi điều. Web gửi kèm các phát hiện đã đánh dấu đọc và lần quét đang xem.

#### Scenario: Chưa đủ điều kiện
- **WHEN** Admin đánh dấu đọc 1 trong 3 phát hiện cao / trung bình và chưa ghi chú
- **THEN** nút Duyệt đầy đủ bị tắt và khối điều kiện ghi còn 2 phát hiện chưa đọc

#### Scenario: Đủ điều kiện
- **WHEN** Admin đánh dấu đọc cả 3 phát hiện, ghi chú 30 ký tự và bấm Duyệt đầy đủ
- **THEN** `Review` được duyệt đầy đủ và worker lên Chính thức

#### Scenario: Phát hiện thấp không cần đánh dấu
- **WHEN** `Review` mức cao có thêm một phát hiện mức thấp
- **THEN** phát hiện thấp không có ô đã đọc và không tính vào điều kiện

### Requirement: Điều kiện script khi duyệt đầy đủ
Với `Review` có điều kiện script, khối điều kiện của **Duyệt đầy đủ** MUST có thêm hai điều: đã mở mọi file `scripts/` ở lần quét hiện tại (kèm số file còn chưa mở) và có ít nhất một lần chạy thử Xong ở lần quét hiện tại. Nút MUST bị tắt tới khi đủ cả hai điều cùng ba điều chung.

#### Scenario: Chưa mở hết script
- **WHEN** Admin đã đọc mọi phát hiện, có ghi chú, có lần chạy thử Xong nhưng mới mở 2 trong 3 file script
- **THEN** nút Duyệt đầy đủ bị tắt và khối điều kiện ghi còn 1 file script chưa mở

#### Scenario: Đủ năm điều
- **WHEN** Admin mở hết file script, có lần chạy thử Xong ở lần quét hiện tại, đọc mọi phát hiện và ghi chú, rồi bấm Duyệt đầy đủ
- **THEN** `Review` được duyệt đầy đủ và version được đánh dấu đã kiểm duyệt script

#### Scenario: Owner duyệt sau khi Admin chạy thử
- **WHEN** Admin đã chạy thử Xong, rồi Owner tự mở hết file script, đọc phát hiện và ghi chú
- **THEN** nút Duyệt đầy đủ mở cho Owner mà Owner không phải chạy thử lại

### Requirement: Kiểm duyệt đổi khi đang xem
Khi duyệt bị 409 `review_changed`, trang SHALL hiện "Kiểm duyệt đã được quét lại. Tải lại để xem kết quả mới.", bỏ mọi ô đã đọc và nạp lại chi tiết. Đánh dấu đọc MUST chỉ gắn với lần quét đang xem. Sau khi nạp lại, dấu đã xem script và lần chạy thử của lần quét cũ MUST không còn tính vào điều kiện duyệt.

#### Scenario: Người khác quét lại
- **WHEN** Admin A đã đánh dấu đọc 2 phát hiện thì Admin B bấm Quét lại, rồi Admin A bấm Duyệt đầy đủ
- **THEN** Admin A thấy câu báo đã quét lại, các ô đã đọc trống và `Review` vẫn đang chờ

#### Scenario: Quét lại khoá nút Duyệt của Review có script
- **WHEN** Admin đã đủ năm điều thì Admin khác bấm Quét lại, rồi Admin bấm Duyệt đầy đủ
- **THEN** Admin thấy câu báo đã quét lại, mọi file script hiện chưa xem, lần chạy cũ ghi "Lần quét cũ — không tính" và nút Duyệt đầy đủ bị tắt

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

### Requirement: Tag Có script
Danh sách kiểm duyệt SHALL có tag **Có script** trên dòng `Review` mà version kỹ năng có script. Chi tiết `Review` giao kỹ năng mà version đã kiểm duyệt script MUST ghi "Script đã kiểm duyệt ở version này, không cần chạy thử lại", vẫn xem được script, và không có khối chạy thử hay hai điều kiện script.

#### Scenario: Version mới có script
- **WHEN** Admin mở `/reviews` khi có `Review` version v2 có script đang chờ
- **THEN** dòng của `Review` đó có tag Có script

#### Scenario: Giao kỹ năng đã kiểm duyệt script
- **WHEN** Admin mở `Review` giao kỹ năng có v1 đã kiểm duyệt script cho worker Chính thức
- **THEN** chi tiết ghi script đã kiểm duyệt ở version này, không có khối chạy thử, và khối điều kiện chỉ có ba điều

### Requirement: Xem script trên web
Chi tiết `Review` có script SHALL có phần **Script**: danh sách file `scripts/` (số dòng, dấu đã xem của người đang xem) và trình xem một file với số dòng, dòng bị bộ quét gắn cờ tô theo mức kèm câu phát hiện ngay dưới dòng, và phần khác so với version đang dùng. Nội dung script MUST hiện nguyên văn dạng chữ, không diễn giải HTML, markdown hay link. Owner / Admin mở một file thì dấu đã xem của file đó MUST cập nhật ngay trên danh sách.

#### Scenario: Mở file chưa xem
- **WHEN** Admin mở `scripts/tao_phieu.py` chưa xem
- **THEN** trình xem hiện 86 dòng có số dòng, dòng 41 tô màu cao với câu "Script cố truy cập mạng", và file đó chuyển sang đã xem

#### Scenario: So với version đang dùng
- **WHEN** Admin mở script của v2 khi v1 đang dùng và bật "Chỉ dòng đổi"
- **THEN** trình xem chỉ hiện các dòng thêm / bớt so với v1, các đoạn không đổi gộp thành dòng "… N dòng không đổi …"

#### Scenario: Script có chuỗi HTML
- **WHEN** script có dòng `print("<b>x</b>")`
- **THEN** trình xem hiện nguyên văn `<b>x</b>`, không có chữ in đậm

### Requirement: File giả trên web
Owner / Admin SHALL tải lên và xoá file giả cho `Review` đang chờ có điều kiện script: từng file, tối đa 5 file / tổng 10 MB, không nhận `.py`, mỗi file gắn nhãn **GIẢ**. Khối file giả MUST có câu cảnh báo file được gửi tới sandbox của nhà cung cấp mô hình ở nước ngoài, chỉ dùng dữ liệu giả. File sai loại hoặc vượt cỡ MUST báo lỗi tiếng Việt ngay ở khối file, không tải lên.

#### Scenario: Tải file giả
- **WHEN** Admin chọn `don-hang-gia.xlsx` 12 KB
- **THEN** file hiện trong khối với nhãn GIẢ và cỡ 12 KB, và chọn được khi chạy thử

#### Scenario: Tải file Python
- **WHEN** Admin chọn `them.py`
- **THEN** khối báo loại file không được nhận và không có file mới

#### Scenario: Vượt tổng dung lượng
- **WHEN** đã có 9 MB file giả và Admin chọn thêm file 2 MB
- **THEN** khối báo vượt tổng 10 MB và không có file mới

### Requirement: Bắt đầu chạy thử trên web
Owner / Admin SHALL chạy thử từ khối **Chạy thử**: chọn script, nhập yêu cầu tuỳ chọn (đếm ký tự, tối đa 2.000), chọn file giả, thấy số lần chạy thử còn lại. Nút Chạy thử MUST tắt khi: đang có lần chạy, hết lượt, chạy thử không dùng được với mô hình hiện tại, hoặc yêu cầu quá dài; mỗi trường hợp có câu giải thích. Web gửi kèm lần quét đang xem.

#### Scenario: Chạy thử
- **WHEN** Admin chọn `scripts/tao_phieu.py`, nhập "Tạo phiếu xuất kho cho đơn DH-1042", chọn `don-hang-gia.xlsx` và bấm Chạy thử
- **THEN** khối kết quả hiện lần chạy mới ở trạng thái Đang chạy và số lần còn lại giảm 1

#### Scenario: Hết lượt
- **WHEN** `Review` đã có 10 lần chạy thử
- **THEN** nút Chạy thử tắt kèm câu đã chạy thử tối đa 10 lần

#### Scenario: Mô hình không chạy được sandbox
- **WHEN** chi tiết ghi chạy thử không dùng được
- **THEN** nút Chạy thử tắt kèm câu chỉ mô hình của Anthropic chạy được script

### Requirement: Theo dõi và dừng chạy thử
Khi có lần chạy thử đang chạy, trang SHALL tự cập nhật trạng thái tới khi lần chạy kết thúc, hiện thời gian đã chạy trên giới hạn 120 giây và nút **Dừng** cho Owner / Admin. Rời trang MUST NOT dừng lần chạy; mở lại trang thấy đúng trạng thái hiện tại. Bấm Dừng thì nút chuyển "Đang dừng…" tới khi lần chạy ghi Đã dừng.

#### Scenario: Lần chạy xong khi đang xem
- **WHEN** Admin đang xem trang thì lần chạy thử xong
- **THEN** trong vài giây trang hiện kết quả Xong mà Admin không phải tải lại

#### Scenario: Dừng lần chạy
- **WHEN** Admin bấm Dừng khi lần chạy đã chạy 40 giây
- **THEN** trong vài giây lần chạy hiện Đã dừng, không có file ra, kèm tiền đã dùng

#### Scenario: Rời trang rồi quay lại
- **WHEN** Admin bắt đầu chạy thử, mở trang khác, rồi quay lại `/reviews/<id>` sau khi lần chạy xong
- **THEN** trang hiện lần chạy đó với kết quả Xong

### Requirement: Kết quả chạy thử trên web
Mỗi lần chạy thử SHALL hiện: người chạy, lúc chạy, script, trạng thái bằng tiếng Việt, thời gian, tiền (đồng), log (nguyên văn dạng chữ) và file ra có link tải. File ra đã bị xoá (khi `Review` được quyết) MUST hiện tên kèm "Đã xoá khi kiểm duyệt được quyết", không có link. Lần chạy không tính cho lần quét hiện tại MUST ghi "Lần quét cũ — không tính". Lần chạy Xong mà script báo lỗi MUST ghi rõ script có lỗi.

#### Scenario: Chạy thử xong có file ra
- **WHEN** lần chạy thử xong trong 18 giây, tốn 1.260đ, tạo `phieu-DH-1042.pdf`
- **THEN** kết quả có Xong, 18 giây, 1.260đ, log và link tải `phieu-DH-1042.pdf`

#### Scenario: Quá thời gian
- **WHEN** lần chạy thử chạy quá 120 giây
- **THEN** kết quả ghi Quá thời gian (120 giây), không có file ra, kèm tiền đã dùng

#### Scenario: Quá dung lượng ra
- **WHEN** script tạo 25 MB file ra
- **THEN** kết quả ghi file ra quá 20 MB nên không lưu, kèm tiền đã dùng

#### Scenario: File ra đã xoá khi kiểm duyệt được quyết
- **WHEN** `Review` có lần chạy thử Xong tạo `phieu-DH-1042.pdf` đã được duyệt, rồi Trưởng phòng mở lại chi tiết
- **THEN** kết quả vẫn có tên `phieu-DH-1042.pdf` kèm "Đã xoá khi kiểm duyệt được quyết" và không có link tải

#### Scenario: Lần chạy của lần quét cũ
- **WHEN** `Review` được quét lại sau một lần chạy thử Xong
- **THEN** lần chạy đó ghi "Lần quét cũ — không tính"

### Requirement: Câu báo lỗi chạy thử
Mọi lỗi của file giả và chạy thử SHALL hiện câu tiếng Việt từ file i18n, không hiện mã lỗi thô: quét lại (`review_changed`), sandbox không dùng được, hết lượt, đang có lần chạy, hết credit (kèm link Nạp credit), file giả sai loại / quá cỡ, yêu cầu quá dài, script hoặc file giả không còn, `Review` không còn chờ. Khi gặp `review_changed`, trang MUST nạp lại chi tiết như khi duyệt gặp 409.

#### Scenario: Hết credit
- **WHEN** công ty hết credit và Admin bấm Chạy thử
- **THEN** khối chạy thử báo hết credit kèm link Nạp credit, không có lần chạy mới

#### Scenario: Người khác quét lại trước khi chạy
- **WHEN** Admin B quét lại rồi Admin A bấm Chạy thử trên trang cũ
- **THEN** Admin A thấy câu báo đã quét lại, chi tiết được nạp lại, và không có lần chạy mới

### Requirement: Người chỉ xem phần script
Trưởng phòng và Nhân viên xem được `Review` (theo luật xem của `Review`) SHALL xem được phần Script, phát hiện, file giả hiện có (tên, cỡ) và kết quả chạy thử, và tải được file ra của chạy thử. Trang MUST NOT có nút tải / xoá file giả, Chạy thử, Dừng hay Duyệt đầy đủ với họ, mà có câu "Chỉ Owner / Admin chạy thử. Bạn xem được kết quả." Họ mở script MUST NOT tạo dấu đã xem.

#### Scenario: Trưởng phòng mở Review có script
- **WHEN** Trưởng phòng mở `Review` version có script do mình gửi
- **THEN** trang có nội dung script và các lần chạy thử, không có nút tải file giả, Chạy thử, Dừng hay Duyệt đầy đủ

#### Scenario: Người gửi tải file ra của chạy thử
- **WHEN** Nhân viên đã gửi version mở chi tiết sau khi Admin chạy thử xong và bấm link file ra
- **THEN** Nhân viên tải được file đó
