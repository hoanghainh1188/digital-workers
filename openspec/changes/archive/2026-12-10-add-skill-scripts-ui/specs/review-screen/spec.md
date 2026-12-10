## ADDED Requirements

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

## MODIFIED Requirements

### Requirement: Duyệt đầy đủ trên web
Với `Review` rủi ro cao, Owner / Admin SHALL có ô "đã đọc" cho mỗi phát hiện cao / trung bình, ghi chú bắt buộc 10–1000 ký tự và khối ba điều kiện (đã mở chi tiết, đã đọc mọi phát hiện cao / trung bình, có ghi chú). Với `Review` có điều kiện script, khối MUST có thêm hai điều: đã mở mọi file `scripts/` ở lần quét hiện tại (kèm số file còn chưa mở) và có ít nhất một lần chạy thử Xong ở lần quét hiện tại. Nút **Duyệt đầy đủ** MUST bị tắt tới khi đủ mọi điều. Web gửi kèm các phát hiện đã đánh dấu đọc và lần quét đang xem.

#### Scenario: Chưa đủ điều kiện
- **WHEN** Admin đánh dấu đọc 1 trong 3 phát hiện cao / trung bình và chưa ghi chú
- **THEN** nút Duyệt đầy đủ bị tắt và khối điều kiện ghi còn 2 phát hiện chưa đọc

#### Scenario: Đủ điều kiện
- **WHEN** Admin đánh dấu đọc cả 3 phát hiện, ghi chú 30 ký tự và bấm Duyệt đầy đủ
- **THEN** `Review` được duyệt đầy đủ và worker lên Chính thức

#### Scenario: Phát hiện thấp không cần đánh dấu
- **WHEN** `Review` mức cao có thêm một phát hiện mức thấp
- **THEN** phát hiện thấp không có ô đã đọc và không tính vào điều kiện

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
