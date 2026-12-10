# skill-builder-screen Specification

## Purpose
Trang Trình tạo kỹ năng trên web: tạo kỹ năng bằng cách kể quy trình bằng tiếng Việt hoặc sửa kỹ năng có sẵn bằng trò chuyện, trả lời câu hỏi lại, xem và sửa tay SKILL.md nháp, dữ liệu giả và chạy thử với tool giả lập, chi phí và trần, rời trang và phiên hết hạn, lưu thành kỹ năng Nháp / version nháp; và chỉ đúng chỗ `[CẦN BỔ SUNG` khi gửi duyệt bị từ chối.

## Requirements

### Requirement: Đường vào trình tạo
Thư viện kỹ năng SHALL có tab "Kể quy trình bằng tiếng Việt" mở trang tạo kỹ năng bằng trò chuyện, cho mọi vai trò. Chi tiết một kỹ năng chưa lưu trữ SHALL có nút "Sửa bằng trò chuyện" cạnh nút sửa, cho mọi vai trò được sửa bản nháp. Kỹ năng đã lưu trữ MUST NOT có nút này. Vào trang trình tạo MUST NOT tự mở phiên: phiên chỉ mở khi người dùng bấm Bắt đầu / Bắt đầu sửa.

#### Scenario: Nhân viên mở trình tạo
- **WHEN** Nhân viên bấm tab "Kể quy trình bằng tiếng Việt" ở thư viện
- **THEN** trang tạo kỹ năng bằng trò chuyện mở ở màn Bắt đầu, tab không còn nhãn "CHANGE 14"

#### Scenario: Kỹ năng đã lưu trữ
- **WHEN** người dùng mở chi tiết một kỹ năng đã lưu trữ
- **THEN** không có nút "Sửa bằng trò chuyện"

#### Scenario: Sửa kỹ năng của công ty khác
- **WHEN** người dùng công ty A mở trang sửa bằng trò chuyện với id kỹ năng của công ty B
- **THEN** trang báo "Không tìm thấy kỹ năng" như id không tồn tại, không có nút Bắt đầu sửa và không có phiên nào được mở

#### Scenario: Vào trang sửa khi đang có phiên dở
- **WHEN** người dùng đang có phiên tạo mới dở ở tab khác và mở trang sửa bằng trò chuyện của một kỹ năng
- **THEN** trang hiện nút "Bắt đầu sửa" và câu "Nếu đang có phiên trình tạo dở, phiên đó sẽ bị bỏ.", phiên ở tab kia còn nguyên cho tới khi bấm nút

### Requirement: Màn Bắt đầu
Màn Bắt đầu SHALL có ô kể quy trình (1–20.000 ký tự), các gợi ý mở đầu, chọn file đi kèm theo luật của nhập `.zip`, ước lượng chi phí một phiên và trần của phiên, lời nhắc không dán dữ liệu thật của khách, và câu "Nếu đang có phiên trình tạo dở, phiên đó sẽ bị bỏ.". Bấm **Bắt đầu** MUST mở phiên, tải các file đã chọn rồi bắt đầu lượt 1. Lỗi mở phiên (hết credit, hết hạn mức ngày) MUST hiện bằng câu tiếng Việt và giữ nguyên đoạn kể.

#### Scenario: Bắt đầu có file đi kèm
- **WHEN** người dùng kể quy trình, chọn `bang-gia-2026.xlsx` rồi bấm Bắt đầu
- **THEN** màn chuyển sang Hỏi lại, file nằm trong cây file của bản nháp, và trợ lý bắt đầu lượt 1 / 3

#### Scenario: Hết hạn mức ngày khi bắt đầu
- **WHEN** người dùng đã dùng hết hạn mức ngày và bấm Bắt đầu
- **THEN** màn hiện "Hôm nay bạn đã dùng hết 100.000đ cho trình tạo kỹ năng." và đoạn kể còn nguyên

#### Scenario: File không cho phép
- **WHEN** người dùng chọn file `.exe` ở màn Bắt đầu
- **THEN** màn báo lý do như khi nhập `.zip` và file đó không được tải lên

### Requirement: Trò chuyện và lượt hỏi
Khung trò chuyện SHALL hiện đoạn kể, các câu trả lời, phần "Mình hiểu là" và câu hỏi của trợ lý kèm số lượt "Lượt n / 3", cùng lỗi của lượt gần nhất. Người dùng MUST gửi được câu trả lời hoặc yêu cầu sửa, và bấm được "Viết luôn" khi còn lượt hỏi. Khi trợ lý đang làm, ô nhắn và các nút gọi trợ lý MUST bị tắt và màn hiện "Trợ lý đang làm…".

#### Scenario: Trả lời lượt 1
- **WHEN** trợ lý hỏi 2 câu ở lượt 1 và người dùng gửi câu trả lời
- **THEN** câu trả lời hiện ngay trong khung, ô nhắn bị tắt tới khi trợ lý trả lời lượt 2

#### Scenario: Viết luôn
- **WHEN** người dùng bấm "Viết luôn" ở lượt 1
- **THEN** không còn câu hỏi hay nút "Viết luôn", bản nháp có các dòng `[CẦN BỔ SUNG: …]` ở chỗ thiếu

#### Scenario: Trợ lý trả lời lỗi
- **WHEN** lượt gần nhất của trợ lý bị lỗi khung
- **THEN** khung trò chuyện hiện "Trợ lý trả lời chưa đúng mẫu, bản nháp giữ nguyên. Gửi lại nhé." và bản nháp không đổi

### Requirement: Khung bản nháp
Khung bản nháp SHALL hiện tiêu đề và `name`, danh sách 5 mục của khung với trạng thái đủ / thiếu (kèm số chỗ `[CẦN BỔ SUNG`), nội dung `SKILL.md` với dấu thiếu được làm nổi bật, cây file đi kèm và dung lượng. Bấm một mục thiếu MUST cuộn tới và làm nổi bật dấu `[CẦN BỔ SUNG` đầu tiên của mục đó.

#### Scenario: Mục còn thiếu
- **WHEN** bản nháp có một dấu `[CẦN BỔ SUNG` trong mục "Các bước"
- **THEN** danh sách mục ghi "Các bước · thiếu 1 chỗ" và bấm vào đó làm nổi bật dấu đó trong `SKILL.md`

### Requirement: Sửa tay trên web
Người dùng SHALL sửa tay `SKILL.md` trong khung bản nháp rồi lưu bản sửa vào phiên. Lỗi kiểm tra MUST hiện bằng câu tiếng Việt và giữ nội dung đang gõ. Bản nháp đã đổi do trợ lý trong lúc sửa MUST được báo, kèm lựa chọn tải bản mới.

#### Scenario: Sửa tay hợp lệ
- **WHEN** người dùng thêm một dòng vào mục "Không được làm" và lưu
- **THEN** khung bản nháp hiện nội dung mới và danh sách kiểm tra được cập nhật

#### Scenario: Trợ lý vừa đổi bản nháp
- **WHEN** người dùng lưu bản sửa tay dựa trên bản nháp cũ hơn bản trợ lý vừa viết
- **THEN** màn báo bản nháp đã thay đổi, nội dung đang gõ còn nguyên, và có nút tải bản mới

### Requirement: Kiểm tra gói trên màn
Khung bản nháp SHALL hiện danh sách kiểm tra của phiên: `name` và `description`, tên chưa có trong thư viện, còn `[CẦN BỔ SUNG` hay không, `scripts/`, số file và dung lượng, mức rủi ro gợi ý. Tên trùng MUST hiện tên hiển thị của kỹ năng đã có, ô tên mới điền sẵn tên gợi ý, và nút đổi tên; khi tên còn trùng, nút **Lưu vào thư viện** MUST bị tắt.

#### Scenario: Đổi tên khi trùng
- **WHEN** bản nháp có tên đã có trong thư viện và người dùng bấm đổi tên với tên gợi ý
- **THEN** `name` trong `SKILL.md` đổi thành tên gợi ý, kiểm tra tên thành ✓ và nút Lưu bật lại

#### Scenario: Tên trùng chỉ xét công ty mình
- **WHEN** công ty B có kỹ năng `xac-nhan-don-dai-ly` và người dùng công ty A tạo bản nháp cùng tên
- **THEN** màn của công ty A báo tên chưa có và không hiện gì của công ty B

### Requirement: Cập nhật thời gian thực
Trang SHALL nhận thông báo của phiên qua WebSocket và tải lại phiên sau mỗi thông báo, nên câu trả lời của trợ lý, bản nháp, dữ liệu giả và kết quả chạy thử hiện ra mà không cần tải lại trang. Chỉ người mở phiên MUST nhận được thông báo của phiên.

#### Scenario: Trợ lý trả lời
- **WHEN** runner xong lượt 2 của phiên
- **THEN** màn hiện câu hỏi lượt 2 và bản nháp mới, ô nhắn bật lại, không cần tải lại trang

### Requirement: Mất kết nối khi đang làm
Khi WebSocket mất kết nối, trang SHALL hiện "Mất kết nối, đang kết nối lại…", tự kết nối lại và tải lại phiên khi kết nối được. Trong lúc mất kết nối mà trợ lý đang làm, trang MUST hỏi lại trạng thái phiên định kỳ, để kết quả vẫn hiện khi kết nối chưa về.

#### Scenario: Mất kết nối giữa lượt
- **WHEN** WebSocket rớt trong lúc trợ lý đang viết bản nháp và runner xong lượt khi chưa kết nối lại
- **THEN** màn vẫn hiện bản nháp mới trong vòng 10 giây, và báo mất kết nối tới khi kết nối lại

### Requirement: Rời trang khi chưa lưu
Khi phiên đang mở và chưa lưu, rời trang (đi trang khác trong app, đóng tab, tải lại) SHALL hỏi trước. Đồng ý rời trong app MUST bỏ phiên. Bấm **Bỏ phiên này** MUST hỏi xác nhận rồi bỏ phiên và về màn Bắt đầu. Phiên đã bỏ hoặc trang đã tải lại MUST NOT mở lại được phiên cũ.

#### Scenario: Bấm sang thư viện khi chưa lưu
- **WHEN** người dùng đang có bản nháp chưa lưu và bấm "Thư viện kỹ năng" ở thanh bên
- **THEN** trang hỏi có bỏ phiên không; chọn ở lại thì mọi thứ giữ nguyên, chọn rời thì phiên bị bỏ và trang thư viện mở

#### Scenario: Tải lại trang
- **WHEN** người dùng đồng ý tải lại trang khi phiên chưa lưu
- **THEN** trang mở ở màn Bắt đầu, không có phiên cũ

### Requirement: Phiên hết hạn hoặc kết thúc
Khi phiên đang mở không còn trên máy chủ, trang SHALL báo lý do: đã quá thời điểm hết hạn của phiên thì "Phiên đã hết hạn sau 2 giờ không thao tác."; chưa quá thì "Phiên đã kết thúc — có thể bạn đã mở trình tạo ở tab hoặc máy khác.". Cả hai MUST tắt mọi thao tác vào phiên, giữ bản nháp cuối ở dạng chỉ đọc kèm nút sao chép `SKILL.md`, và có nút mở phiên mới. Trước thời điểm hết hạn 15 phút, trang MUST nhắc người dùng thao tác hoặc lưu.

#### Scenario: Quay lại sau 2 giờ
- **WHEN** người dùng để trang mở hơn 2 giờ không thao tác rồi gửi tin
- **THEN** màn báo phiên đã hết hạn, bản nháp cuối vẫn xem và sao chép được, và không có lệnh nào được gửi lại

#### Scenario: Mở trình tạo ở tab khác
- **WHEN** người dùng đang có phiên ở tab 1, bấm Bắt đầu ở tab 2, rồi quay lại tab 1 gửi tin
- **THEN** tab 1 báo "Phiên đã kết thúc — có thể bạn đã mở trình tạo ở tab hoặc máy khác.", bản nháp cuối vẫn xem và sao chép được

### Requirement: Chi phí trên màn
Trang SHALL hiện chi phí phiên "đã dùng / trần", số lần chạy thử "n / 10", và phần còn lại của hạn mức hôm nay. Owner / Admin MUST thấy ghi chú khoản này vào "Chi phí chung" của bảng lương; vai trò khác thấy "Trừ credit của công ty".

#### Scenario: Chi phí sau một lần chạy thử
- **WHEN** phiên đã dùng 6.420đ và chạy thử 1 lần
- **THEN** màn hiện "6.420đ / 20.000đ" và "chạy thử 1 / 10 lần"

### Requirement: Chạm trần và hết credit
Khi phiên chạm trần tiền, hết lượt chạy thử, hết hạn mức ngày hoặc công ty hết credit, trang SHALL hiện câu báo tương ứng, tắt ô nhắn, "Viết luôn" và chạy thử, nhưng MUST giữ được sửa tay và **Lưu vào thư viện**.

#### Scenario: Chạm trần tiền
- **WHEN** chi phí phiên đạt 20.000đ
- **THEN** màn hiện "Phiên này đã dùng hết hạn mức tiền. Vẫn sửa tay và lưu được.", ô nhắn và nút chạy thử bị tắt, nút Lưu vẫn bật

#### Scenario: Hết credit giữa phiên
- **WHEN** lượt của trợ lý dừng vì công ty hết credit
- **THEN** màn hiện "Công ty đã hết credit. Vẫn sửa tay và lưu được." và người dùng vẫn lưu được bản nháp

### Requirement: Dữ liệu giả trên web
Tab Chạy thử SHALL liệt kê các bộ dữ liệu giả với nhãn "GIẢ", tên, tin đầu vào, dữ liệu cho tool và nguồn (trợ lý tạo / bạn viết). Người dùng MUST thêm, sửa, xoá được bộ dữ liệu và nhờ trợ lý tạo lại; lỗi giới hạn (5 bộ, 8 KB) MUST hiện bằng câu tiếng Việt. Chưa có bản nháp đủ 5 mục thì tab Chạy thử MUST bị tắt kèm lý do.

#### Scenario: Thêm bộ thứ sáu
- **WHEN** phiên có 5 bộ và người dùng thêm một bộ
- **THEN** màn hiện "Tối đa 5 bộ dữ liệu giả." và danh sách vẫn 5 bộ

### Requirement: Chạy thử trên web
Người dùng SHALL chọn một bộ dữ liệu giả và chạy thử bản nháp hiện tại. Kết quả MUST hiện từng bước (tên việc, bước giả lập có nhãn "giả lập", thời gian), câu trả lời, lý do dừng, ghi chú (ví dụ "Chạy script chưa hỗ trợ khi chạy thử.") và chi phí lần chạy. Màn MUST nhắc rằng mọi tool đều giả lập và file đi kèm là file thật.

#### Scenario: Chạy thử đọc sheet giả
- **WHEN** người dùng chạy thử bộ "Đại lý Hồng Phát" và worker giả đọc sheet
- **THEN** kết quả có bước đọc sheet ghi "giả lập", câu trả lời của worker giả, "Đã trả lời", số bước, thời gian và tiền

### Requirement: Lưu và trang Đã lưu
Bấm **Lưu vào thư viện** SHALL lưu phiên; phiên tạo mới thành kỹ năng Nháp, phiên sửa thành version nháp. Sau khi lưu, trang MUST hiện màn Đã lưu nói kỹ năng đang là Nháp, chưa giao được cho nhân viên số chính thức, các bước gửi duyệt, cùng link mở kỹ năng và link gửi duyệt; màn MUST NOT có nút giao kỹ năng. Lưu bị từ chối (tên trùng, có bản mới hơn) MUST giữ phiên và hiện lý do.

#### Scenario: Lưu kỹ năng mới
- **WHEN** người dùng lưu bản nháp `xac-nhan-don-dai-ly`
- **THEN** màn Đã lưu hiện, và thư viện kỹ năng có `xac-nhan-don-dai-ly` ở trạng thái Nháp

#### Scenario: Có người lưu trước ở phiên sửa
- **WHEN** người dùng lưu phiên sửa sau khi người khác đã lưu bản nháp mới của kỹ năng
- **THEN** màn hiện "Kỹ năng đã có bản mới hơn, mở lại để sửa trên bản mới." và phiên giữ nguyên

### Requirement: Sửa kỹ năng có sẵn trên web
Trang sửa bằng trò chuyện SHALL có nút **Bắt đầu sửa** trước khi mở phiên, và SHALL nói version gốc và trạng thái của nó, version đang dùng, version nháp sẽ được tạo, và rằng `name` không đổi được. Khung bản nháp MUST có thêm phần thay đổi theo dòng so với version gốc (số dòng thêm / bớt). Phiên sửa MUST NOT có chọn file đi kèm.

#### Scenario: Sửa từ v3 chờ duyệt
- **WHEN** người dùng mở "Sửa bằng trò chuyện" của `lap-bao-gia` có v2 đang dùng, v3 chờ duyệt, bấm "Bắt đầu sửa", và trợ lý sửa bước 3
- **THEN** màn ghi đang sửa trên v3, lưu sẽ thành v4 bản nháp, và phần thay đổi hiện dòng bớt / thêm ở bước 3

### Requirement: Chỉ chỗ còn thiếu khi gửi duyệt
Ở màn sửa kỹ năng, khi gửi duyệt bị từ chối vì còn dấu `[CẦN BỔ SUNG`, màn SHALL hiện số chỗ và danh sách các mục chứa dấu; bấm một mục MUST đưa con trỏ tới và chọn dấu `[CẦN BỔ SUNG` đầu tiên của mục đó trong ô `SKILL.md`.

#### Scenario: Gửi duyệt còn hai chỗ thiếu
- **WHEN** người dùng gửi duyệt bản nháp còn dấu thiếu ở "Các bước" và "Kết quả trả về"
- **THEN** màn hiện "Còn 2 chỗ cần bổ sung", hai nút "Các bước" và "Kết quả trả về", và bấm "Các bước" chọn đúng dấu trong mục đó

### Requirement: Chuỗi, trợ năng và độ rộng của trình tạo
Mọi chuỗi của trình tạo SHALL nằm trong file i18n tiếng Việt. Mọi thao tác MUST dùng được bằng bàn phím; tab Bản nháp / Chạy thử MUST là tab có `aria-selected`; trạng thái trợ lý đang làm và câu trả lời mới MUST được đọc bởi trình đọc màn hình. Trang MUST không cuộn ngang ở 320, 768, 1024 và 1440 px.

#### Scenario: Màn hẹp
- **WHEN** người dùng mở trình tạo ở màn rộng 320 px
- **THEN** khung trò chuyện và khung bản nháp xếp chồng, không có cuộn ngang, và mọi nút vẫn bấm được
