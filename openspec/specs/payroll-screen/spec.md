# payroll-screen Specification

## Purpose
Màn Bảng lương trên web cho Owner, Admin và Trưởng phòng: xem chi phí, khối lượng việc và giờ công tiết kiệm (ước tính) của nhân viên số theo tháng, nhập định mức giờ công, và tự cài báo cáo sáng của mình — trong đúng phạm vi vai trò.

## Requirements

### Requirement: Mục Bảng lương theo vai trò
Thanh bên SHALL có mục **Bảng lương** ở nhóm *Công ty* cho Owner, Admin và Trưởng phòng. Nhân viên MUST NOT thấy mục này; mở `/payroll` thì trang hiện "Không tìm thấy trang" và không gọi dữ liệu bảng lương.

#### Scenario: Trưởng phòng thấy mục
- **WHEN** Trưởng phòng đăng nhập
- **THEN** thanh bên có mục Bảng lương dẫn tới `/payroll`

#### Scenario: Nhân viên mở URL
- **WHEN** Nhân viên mở `/payroll`
- **THEN** thanh bên không có mục Bảng lương và trang hiện "Không tìm thấy trang"

### Requirement: Chọn tháng của bảng lương
Màn SHALL cho chọn tháng hiện tại (giờ Việt Nam) và 11 tháng trước; mặc định tháng hiện tại. Tháng, tab, chế độ xem và bộ lọc MUST nằm trên URL để mở lại hoặc gửi link cho người khác thấy đúng trạng thái. Tháng ngoài dải trên URL MUST đưa về tháng hiện tại.

#### Scenario: Đổi tháng
- **WHEN** Owner chọn Tháng 11/2026 trong ô chọn tháng
- **THEN** URL có `month=2026-11` và các số trên màn là của tháng 11

#### Scenario: Tháng ngoài dải
- **WHEN** Owner mở `/payroll?month=2020-01`
- **THEN** màn hiện tháng hiện tại

### Requirement: Thẻ số của tháng
Màn SHALL hiện bốn thẻ: tổng chi phí trên tổng ngân sách, số việc Xong kèm chi phí trung bình mỗi việc và số việc lỗi / dừng, tỉ lệ phải duyệt, giờ công tiết kiệm. Giờ công tiết kiệm MUST có nhãn "Ước tính" và kèm số ngày công (giờ / 8). Khi tháng trước nằm trong dải xem được và có chi phí, thẻ chi phí SHALL hiện chênh lệch phần trăm so với tháng trước.

#### Scenario: Thẻ số của Trưởng phòng
- **WHEN** Trưởng phòng Kinh doanh mở bảng lương tháng có 332 việc Xong trong phòng
- **THEN** thẻ việc hoàn thành ghi "332 việc" và mọi thẻ chỉ tính worker của Phòng Kinh doanh

#### Scenario: Không có tháng trước để so
- **WHEN** Owner xem tháng xa nhất trong dải (11 tháng trước)
- **THEN** thẻ chi phí không có dòng so với tháng trước

### Requirement: Bảng theo nhân viên số
Bảng SHALL có mỗi worker trong phạm vi một dòng: tên, phòng, trạng thái, chi phí trên ngân sách với thanh tiến độ (vàng và nhãn "Cảnh báo 80%" khi ≥ 80%, đỏ và "Đã hết ngân sách" khi hết), số việc Xong và lỗi / dừng, tỉ lệ phải duyệt, giờ tiết kiệm (ước tính) kèm định mức đang dùng hoặc "Chưa nhập định mức", và link tới hồ sơ worker. Cuối bảng có dòng tổng của phạm vi.

#### Scenario: Worker hết ngân sách
- **WHEN** worker Huy đã dùng 800.000đ trên ngân sách 800.000đ trong tháng
- **THEN** dòng của Huy có thanh màu đỏ và nhãn "Đã hết ngân sách"

#### Scenario: Worker chưa có định mức
- **WHEN** worker Vy không có định mức nào
- **THEN** ô giờ tiết kiệm của Vy hiện "—" và "Chưa nhập định mức"

#### Scenario: Công ty khác
- **WHEN** công ty A và B đều có worker phát sinh chi phí và Owner công ty A mở bảng lương
- **THEN** bảng không có dòng nào của công ty B

### Requirement: Chi phí chung trên màn
Dòng **Chi phí chung** (chi phí không gắn worker) SHALL hiện trong bảng theo nhân viên số và bảng theo phòng ban cho Owner / Admin khi xem cả công ty, ghi "Ngoài ngân sách worker". Trưởng phòng MUST NOT thấy dòng này.

#### Scenario: Owner thấy chi phí chung
- **WHEN** Owner mở bảng lương tháng có 8.400đ chi phí không gắn worker
- **THEN** bảng có dòng Chi phí chung 8.400đ và dòng tổng gồm cả khoản này

#### Scenario: Trưởng phòng không thấy
- **WHEN** Trưởng phòng mở bảng lương cùng tháng đó
- **THEN** bảng không có dòng Chi phí chung

### Requirement: Bảng theo phòng ban
Owner / Admin SHALL chuyển được sang chế độ **Theo phòng ban**: mỗi phòng một dòng với trưởng phòng, số worker, chi phí và tỉ trọng trong tổng, phần trăm ngân sách phòng, số việc, tỉ lệ phải duyệt, giờ tiết kiệm (ước tính) và số worker ≥ 80% / hết ngân sách. Trưởng phòng MUST NOT có nút chuyển chế độ; URL `view=departments` với Trưởng phòng vẫn hiện bảng theo nhân viên số của phòng mình.

#### Scenario: Admin xem theo phòng ban
- **WHEN** Admin chọn Theo phòng ban
- **THEN** bảng có một dòng cho mỗi phòng của công ty, dòng Chi phí chung và dòng tổng toàn công ty

#### Scenario: Trưởng phòng gõ URL
- **WHEN** Trưởng phòng mở `/payroll?view=departments`
- **THEN** màn hiện bảng theo nhân viên số của phòng mình, không có nút chuyển chế độ

### Requirement: Lọc bảng lương
Owner / Admin SHALL lọc được bảng theo một phòng ban; khi đang lọc, các thẻ số và dòng tổng là của phòng đó và không có dòng Chi phí chung. Mọi vai trò được xem SHALL lọc được theo mức ngân sách: mọi mức, ≥ 80%, đã hết; bộ lọc này chỉ ẩn dòng, không đổi thẻ số. Trưởng phòng không có bộ lọc phòng ban và thấy nhãn "Phạm vi: Phòng …".

#### Scenario: Lọc một phòng
- **WHEN** Owner chọn lọc Phòng Kế toán
- **THEN** bảng chỉ có worker Phòng Kế toán và thẻ tổng chi phí là của Phòng Kế toán

#### Scenario: Lọc mức ngân sách
- **WHEN** Owner chọn "Cảnh báo ≥ 80%"
- **THEN** bảng chỉ còn worker có mức ≥ 80% (gồm cả đã hết), các thẻ số không đổi

### Requirement: Băng cảnh báo ngân sách
Khi trong phạm vi có worker ≥ 80% hoặc hết ngân sách của tháng đang xem, màn SHALL hiện một băng nêu từng worker và mức của họ, mỗi tên link tới hồ sơ worker để chỉnh ngân sách. Không có worker nào như vậy thì không hiện băng.

#### Scenario: Hai worker cần chú ý
- **WHEN** Huy hết ngân sách và An đạt 90% trong tháng
- **THEN** băng ghi "2 nhân viên số cần chú ý ngân sách", nêu Huy đã hết và An 90%, mỗi tên link tới hồ sơ

### Requirement: Tháng trống và chú thích
Tháng không có việc Xong, việc lỗi / dừng hay chi phí nào trong phạm vi SHALL hiện trạng thái trống "Chưa có dữ liệu bảng lương trong tháng …" thay cho bảng. Chân bảng SHALL ghi: chi phí tính bằng VNĐ đã nhân hệ số giá, các hệ số giá đã dùng trong tháng, tổng làm tròn một lần nên có thể lớn hơn cộng các dòng dưới 1đ mỗi dòng, và giờ công tiết kiệm chỉ là ước tính.

#### Scenario: Tháng chưa có gì
- **WHEN** Owner mở một tháng không có `Task` hay `CostEntry` nào
- **THEN** màn hiện "Chưa có dữ liệu bảng lương trong tháng" thay cho bảng

#### Scenario: Hai hệ số giá trong tháng
- **WHEN** tháng đang xem có `CostEntry` với hệ số 1,3× và 1,4×
- **THEN** chú thích chân bảng nêu cả hai hệ số

### Requirement: Hộp thoại định mức giờ công
Nút **Định mức giờ công** SHALL mở hộp thoại liệt kê worker trong phạm vi người xem; mỗi worker có ô số phút cho từng kỹ năng đang giao (kèm số việc Xong của tháng) và một ô mặc định cho việc khác. Ô nhận số nguyên 1–480 hoặc để trống; ngoài khoảng đó thì báo lỗi tại ô và không lưu. Hộp thoại SHALL ghi rõ đổi định mức chỉ đổi số ước tính, không đổi chi phí.

#### Scenario: Lưu định mức
- **WHEN** Trưởng phòng nhập 12 phút cho kỹ năng "Lập báo giá" của worker Minh phòng mình và bấm Lưu định mức
- **THEN** định mức được lưu và giờ tiết kiệm của Minh trên bảng tính lại theo định mức mới

#### Scenario: Số phút sai
- **WHEN** người dùng nhập 600 vào một ô
- **THEN** ô báo lỗi "Nhập số phút từ 1 đến 480" và không có gì được lưu

### Requirement: Quyền sửa định mức trên màn
Chỉ worker người xem được sửa (Owner / Admin: mọi worker; Trưởng phòng: worker phòng mình) SHALL có ô nhập và được gửi khi lưu. Màn MUST NOT tự cho sửa: quyền vẫn kiểm ở API, API từ chối thì hộp thoại hiện lỗi và giữ số người dùng đã nhập. Hộp thoại chỉ có worker của công ty người xem.

#### Scenario: Trưởng phòng không có worker phòng khác
- **WHEN** Trưởng phòng Kinh doanh mở hộp thoại định mức
- **THEN** hộp thoại chỉ có worker Phòng Kinh doanh

#### Scenario: Mất quyền giữa chừng
- **WHEN** Trưởng phòng bị chuyển sang phòng khác trong lúc hộp thoại đang mở rồi bấm Lưu
- **THEN** hộp thoại hiện "Bạn không có quyền sửa định mức của nhân viên số này" và không có gì được lưu

#### Scenario: Công ty khác
- **WHEN** Owner công ty A mở hộp thoại định mức
- **THEN** không có worker nào của công ty B

### Requirement: Cài đặt báo cáo sáng của tôi
Tab **Báo cáo sáng** SHALL cho người xem bật / tắt báo cáo sáng của chính mình, chọn giờ (06:00 – 10:00, bước 30 phút), ngày gửi (T2–T6, T2–T7, hằng ngày) và bot Telegram trong danh sách API trả hoặc "Chưa chọn — gửi qua email". Tab SHALL ghi phạm vi dữ liệu theo vai trò, trạng thái đã ghép Telegram và nhắc nhắn /start cho bot trước. Màn MUST NOT có chỗ sửa cài đặt của người khác.

#### Scenario: Admin tự bật
- **WHEN** Admin bật báo cáo sáng, chọn 07:30, T2–T7, bot Huy và bấm Lưu cài đặt
- **THEN** cài đặt được lưu và tải lại tab vẫn thấy đúng các giá trị đó

#### Scenario: Bot không còn được chọn
- **WHEN** Trưởng phòng lưu với bot vừa bị đưa ra khỏi danh sách được chọn
- **THEN** tab hiện "Bot này không còn dùng được, hãy chọn bot khác" và nạp lại danh sách bot

### Requirement: Gửi thử báo cáo sáng trên màn
Nút **Gửi thử ngay** SHALL gửi báo cáo của kỳ hiện tại cho chính người xem qua kênh đang lưu (kỳ trống vẫn gửi) và báo kết quả: đã gửi qua Telegram, hoặc đã gửi qua email. Quá 3 lần trong một giờ thì màn hiện "Bạn đã gửi thử 3 lần trong 1 giờ, hãy thử lại sau". Gửi lỗi thì hiện câu lỗi, không đổi cài đặt. Gửi thử dùng cài đặt đã lưu: khi form có thay đổi chưa lưu, nút MUST tắt kèm câu "Lưu cài đặt trước khi gửi thử".

#### Scenario: Gửi thử thành công
- **WHEN** Owner đã ghép Telegram, chọn bot Huy và bấm Gửi thử ngay
- **THEN** màn báo đã gửi qua Telegram

#### Scenario: Chưa lưu thay đổi
- **WHEN** Owner đổi giờ gửi sang 07:00 nhưng chưa bấm Lưu cài đặt
- **THEN** nút Gửi thử ngay bị tắt và có câu "Lưu cài đặt trước khi gửi thử"

#### Scenario: Gửi thử lần thứ tư
- **WHEN** Owner bấm Gửi thử ngay lần thứ tư trong một giờ
- **THEN** màn hiện "Bạn đã gửi thử 3 lần trong 1 giờ, hãy thử lại sau"

### Requirement: Xem trước báo cáo sáng trên màn
Tab Báo cáo sáng SHALL có ô **Xem trước tin nhắn** hiện chữ báo cáo của kỳ hiện tại đúng như bản gửi Telegram của người xem, kèm hàng nút của việc chờ duyệt (chỉ để xem, không bấm được). Chữ MUST hiện nguyên văn dạng chữ (tên worker, nội dung việc không được diễn giải thành HTML hay link). Kỳ không có gì thì ô ghi "Kỳ này chưa có gì để báo cáo".

#### Scenario: Tên worker có thẻ HTML
- **WHEN** một worker tên `<b>Huy</b>` có việc trong kỳ và Owner mở tab Báo cáo sáng
- **THEN** ô xem trước hiện nguyên văn `<b>Huy</b>`, không có chữ in đậm

#### Scenario: Trưởng phòng xem trước
- **WHEN** Trưởng phòng Kinh doanh mở tab Báo cáo sáng
- **THEN** ô xem trước chỉ có worker Phòng Kinh doanh, không có dòng credit

### Requirement: Danh sách người nhận trên màn
Owner / Admin SHALL thấy danh sách người nhận báo cáo sáng của công ty: tên, vai trò và phòng, giờ và ngày gửi, kênh (Telegram qua bot nào, hoặc email kèm lý do), đang bật / tắt. Danh sách MUST NOT có nút bật / tắt hộ. Trưởng phòng không thấy danh sách này. Danh sách chỉ có người của công ty người xem.

#### Scenario: Owner xem người nhận
- **WHEN** Owner mở tab Báo cáo sáng khi Trưởng phòng Mai chưa ghép Telegram
- **THEN** dòng của Mai ghi "Chưa ghép Telegram (sẽ dùng email)" và không có nút bật hộ

#### Scenario: Trưởng phòng không thấy
- **WHEN** Trưởng phòng mở tab Báo cáo sáng
- **THEN** tab không có danh sách người nhận của công ty

#### Scenario: Công ty khác
- **WHEN** Owner công ty A mở tab Báo cáo sáng
- **THEN** danh sách không có ai của công ty B
