## ADDED Requirements

### Requirement: Tạo lần nạp
Owner SHALL tạo được một lần nạp credit cho công ty mình bằng một số tiền nguyên VNĐ, từ 100.000đ đến 100.000.000đ và là bội số của 1.000đ. Lần nạp mới MUST ở trạng thái chờ và kèm mã chuyển khoản, chuỗi VietQR, tên ngân hàng, số tài khoản, tên chủ tài khoản và số tiền. Lần nạp MUST chụp lại thông tin xuất hoá đơn của công ty tại lúc tạo. Tạo lần nạp MUST NOT làm đổi số dư credit.

#### Scenario: Owner tạo lần nạp
- **WHEN** Owner đã xác minh email tạo lần nạp 2.000.000đ
- **THEN** API trả 201 kèm lần nạp trạng thái chờ, mã chuyển khoản, chuỗi VietQR và thông tin tài khoản nhận, và số dư công ty không đổi

#### Scenario: Số tiền không hợp lệ
- **WHEN** Owner tạo lần nạp 50.000đ, hoặc 2.000.500đ
- **THEN** API trả 400 và không có lần nạp mới

#### Scenario: Gửi lại yêu cầu tạo
- **WHEN** cùng một yêu cầu tạo lần nạp (cùng khoá chống lặp) được gửi hai lần
- **THEN** chỉ có một lần nạp và lần gửi thứ hai trả lại lần nạp đó

### Requirement: Điều kiện tạo lần nạp
Owner chưa xác minh email MUST NOT tạo được lần nạp (0.2 #033). Công ty chưa khai thông tin xuất hoá đơn MUST NOT tạo được lần nạp. Một công ty MUST có tối đa 3 lần nạp đang chờ cùng lúc. Khi platform chưa cấu hình tài khoản nhận tiền, API MUST từ chối tạo lần nạp và không sinh mã.

#### Scenario: Chưa xác minh email
- **WHEN** Owner chưa xác minh email tạo lần nạp
- **THEN** API trả 403 với mã cần xác minh email và không có lần nạp mới

#### Scenario: Chưa khai thông tin xuất hoá đơn
- **WHEN** công ty chưa có thông tin xuất hoá đơn và Owner tạo lần nạp
- **THEN** API trả 409 với mã cần khai thông tin xuất hoá đơn và không có lần nạp mới

#### Scenario: Quá số lần nạp đang chờ
- **WHEN** công ty đã có 3 lần nạp đang chờ và Owner tạo thêm một lần
- **THEN** API trả 409 và không có lần nạp mới

#### Scenario: Chưa cấu hình tài khoản nhận tiền
- **WHEN** biến môi trường tài khoản nhận tiền còn trống và Owner tạo lần nạp
- **THEN** API trả 503 với mã chưa cấu hình nạp tiền và không có lần nạp mới

### Requirement: Mã chuyển khoản duy nhất
Mỗi lần nạp SHALL có một mã chuyển khoản gồm tiền tố `DW` và 8 ký tự chữ in hoa hoặc số, bỏ các ký tự dễ nhầm (`I`, `L`, `O`, `U`). Mã MUST duy nhất trên toàn platform, kể cả giữa các công ty và với lần nạp đã huỷ, và MUST NOT chứa tên hay mã định danh của công ty.

#### Scenario: Hai công ty tạo lần nạp
- **WHEN** công ty A và công ty B mỗi bên tạo một lần nạp
- **THEN** hai mã khác nhau, mỗi mã có dạng `DW` + 8 ký tự hợp lệ

#### Scenario: Mã không lộ công ty
- **WHEN** công ty "Gốm An Phú" tạo lần nạp
- **THEN** mã chuyển khoản không chứa chữ nào lấy từ tên công ty hay id công ty

### Requirement: Chuỗi VietQR
Chuỗi VietQR SHALL theo chuẩn EMVCo QR của NAPAS cho chuyển khoản tới tài khoản: có mã ngân hàng (BIN) và số tài khoản nhận, loại mã QR động, đơn vị tiền VNĐ, số tiền của lần nạp, nội dung chuyển khoản là đúng mã chuyển khoản, và mã kiểm tra CRC hợp lệ. Ứng dụng ngân hàng quét chuỗi này MUST thấy sẵn số tiền và nội dung.

#### Scenario: Đọc lại chuỗi VietQR
- **WHEN** đọc chuỗi VietQR của lần nạp 2.000.000đ mã `DW7KQ4M2XP`
- **THEN** chuỗi có số tiền `2000000`, mã tiền tệ `704`, nội dung `DW7KQ4M2XP`, BIN và số tài khoản đã cấu hình, và CRC tính lại khớp với 4 ký tự cuối

### Requirement: Quyền với lần nạp
Chỉ Owner SHALL tạo và huỷ được lần nạp. Owner và Admin SHALL xem được lần nạp của công ty mình. Trưởng phòng và Nhân viên gọi các API lần nạp MUST nhận 403, kèm `AuditEvent` truy cập bị từ chối.

#### Scenario: Admin tạo lần nạp
- **WHEN** Admin gọi API tạo lần nạp
- **THEN** API trả 403 và không có lần nạp mới

#### Scenario: Admin xem lần nạp
- **WHEN** Admin gọi API danh sách lần nạp của công ty mình
- **THEN** API trả 200 với các lần nạp của công ty

#### Scenario: Trưởng phòng xem lần nạp
- **WHEN** Trưởng phòng gọi API danh sách lần nạp
- **THEN** API trả 403 và có `AuditEvent` truy cập bị từ chối

### Requirement: Lần nạp theo công ty
Owner và Admin SHALL chỉ thấy, mở, huỷ được lần nạp của công ty mình. Id lần nạp của công ty khác MUST được trả như không tồn tại.

#### Scenario: Owner công ty A mở lần nạp của công ty B
- **WHEN** Owner công ty A gọi API chi tiết hoặc huỷ bằng id lần nạp của công ty B
- **THEN** API trả 404 và lần nạp của công ty B không đổi

#### Scenario: Danh sách theo công ty
- **WHEN** công ty A và công ty B đều có lần nạp và Owner công ty A xem danh sách
- **THEN** danh sách chỉ có lần nạp của công ty A

### Requirement: Owner huỷ lần nạp đang chờ
Owner SHALL huỷ được lần nạp đang chờ của công ty mình. Lần nạp đã xác nhận MUST NOT huỷ được; huỷ lần nạp đã huỷ MUST trả lại lần nạp đó mà không đổi gì.

#### Scenario: Huỷ lần nạp đang chờ
- **WHEN** Owner huỷ lần nạp đang chờ
- **THEN** lần nạp sang trạng thái đã huỷ, ghi người huỷ là Owner, và số dư không đổi

#### Scenario: Huỷ lần nạp đã xác nhận
- **WHEN** Owner huỷ lần nạp đã xác nhận
- **THEN** API trả 409 và lần nạp vẫn đã xác nhận

### Requirement: Platform admin xem lần nạp
Platform admin SHALL xem danh sách lần nạp của mọi công ty, lọc theo trạng thái hoặc "đã xác nhận, chưa có số hoá đơn", và tìm theo mã chuyển khoản. Mỗi dòng MUST chỉ có tên công ty, email hiện tại của người tạo, mã chuyển khoản, số tiền yêu cầu, số tiền thực nhận, ngày nhận tiền, trạng thái, thời điểm tạo, xác nhận hoặc huỷ, số hoá đơn, và thông tin xuất hoá đơn đã chụp trên lần nạp. API MUST NOT trả dữ liệu nghiệp vụ khác của công ty (0.2 #077).

#### Scenario: Lọc lần nạp đang chờ
- **WHEN** platform admin lọc trạng thái chờ
- **THEN** danh sách chỉ có các lần nạp đang chờ, cũ nhất lên đầu

#### Scenario: Lọc lần nạp chưa có hoá đơn
- **WHEN** có một lần nạp đã xác nhận chưa có số hoá đơn, một lần đã có số hoá đơn, và platform admin lọc "chưa có số hoá đơn"
- **THEN** danh sách chỉ có lần nạp chưa có số hoá đơn, kèm ngày nhận tiền và thông tin xuất hoá đơn của nó

#### Scenario: Tìm theo mã trong sao kê ngân hàng
- **WHEN** platform admin tìm `dw7kq4m2xp`
- **THEN** danh sách có đúng lần nạp mã `DW7KQ4M2XP`

#### Scenario: Owner gọi API quản trị lần nạp
- **WHEN** Owner của một công ty gọi `GET /api/platform/top-ups`
- **THEN** API trả 404 như các route quản trị platform khác

### Requirement: Xác nhận lần nạp
Platform admin SHALL xác nhận một lần nạp đang chờ với số tiền thực nhận (nguyên VNĐ, từ 1đ đến 100.000.000đ), ngày nhận tiền và ghi chú đối soát tuỳ chọn (tối đa 200 ký tự, không có dãy từ 9 chữ số liền nhau). Xác nhận MUST cộng đúng số tiền thực nhận vào số dư bằng một giao dịch credit mới gắn với lần nạp, đặt lại ngưỡng báo sắp hết theo số tiền này (0.2 #071), và cho worker nhận việc lại ngay nếu số dư lên trên 0.

#### Scenario: Xác nhận đúng số tiền
- **WHEN** platform admin xác nhận lần nạp 2.000.000đ với số tiền thực nhận 2.000.000đ cho công ty có số dư 0đ
- **THEN** lần nạp đã xác nhận, công ty có giao dịch +2.000.000đ gắn với lần nạp, số dư 2.000.000đ, và lần gọi mô hình tiếp theo được thực hiện

#### Scenario: Khách chuyển khác số tiền
- **WHEN** lần nạp yêu cầu 2.000.000đ và platform admin xác nhận với số tiền thực nhận 1.500.000đ
- **THEN** credit cộng 1.500.000đ, lần nạp ghi cả số tiền yêu cầu và số tiền thực nhận

#### Scenario: Ghi chú có số tài khoản
- **WHEN** ghi chú đối soát có dãy 12 chữ số liền nhau
- **THEN** API trả 400 và lần nạp vẫn đang chờ

### Requirement: Ngày nhận tiền
Ngày nhận tiền SHALL là ngày tiền về theo sao kê ngân hàng, tính theo giờ Việt Nam, và là ngày dùng để lập hoá đơn điện tử. Ngày nhận tiền MUST NOT trước ngày tạo lần nạp hay sau hôm nay. Platform admin SHALL sửa được ngày nhận tiền của lần nạp đã xác nhận khi lần nạp chưa có số hoá đơn; mỗi lần sửa ghi một sự kiện nhật ký cấp platform. Owner và Admin SHALL thấy ngày nhận tiền trong lịch sử lần nạp.

#### Scenario: Ngày nhận tiền không hợp lệ
- **WHEN** platform admin xác nhận với ngày nhận tiền là ngày mai, hoặc trước ngày tạo lần nạp
- **THEN** API trả 400 và lần nạp vẫn đang chờ

#### Scenario: Sửa ngày nhận tiền nhập nhầm
- **WHEN** lần nạp đã xác nhận với ngày nhận tiền 4/12/2026, chưa có số hoá đơn, và platform admin sửa thành 3/12/2026
- **THEN** lần nạp có ngày nhận tiền 3/12/2026, số dư và giao dịch không đổi, và nhật ký cấp platform có một dòng sửa ngày nhận tiền

#### Scenario: Sửa ngày khi đã có số hoá đơn
- **WHEN** platform admin sửa ngày nhận tiền của lần nạp đã có số hoá đơn
- **THEN** API trả 409 và ngày nhận tiền không đổi

#### Scenario: Tiền về hôm trước, xác nhận hôm sau
- **WHEN** tiền về ngày 3/12/2026 và platform admin xác nhận ngày 4/12/2026 với ngày nhận tiền 3/12/2026
- **THEN** lần nạp ghi ngày nhận tiền 3/12/2026 và thời điểm xác nhận ngày 4/12/2026

### Requirement: Credit chỉ cộng một lần
Một lần nạp MUST cộng credit nhiều nhất một lần. Xác nhận lại một lần nạp đã xác nhận MUST trả lại kết quả của lần xác nhận đầu mà không tạo giao dịch mới; xác nhận với số tiền khác số đã ghi MUST trả 409. Hai lần xác nhận chạy cùng lúc MUST chỉ tạo một giao dịch. Lần nạp đã huỷ MUST NOT xác nhận được.

#### Scenario: Xác nhận hai lần
- **WHEN** platform admin xác nhận cùng một lần nạp 2.000.000đ hai lần liên tiếp
- **THEN** công ty chỉ có một giao dịch +2.000.000đ và lần thứ hai trả lại kết quả của lần đầu

#### Scenario: Hai người xác nhận cùng lúc
- **WHEN** hai yêu cầu xác nhận cùng một lần nạp được gửi đồng thời
- **THEN** chỉ có một giao dịch credit và số dư tăng đúng một lần

#### Scenario: Xác nhận lại với số tiền khác
- **WHEN** lần nạp đã xác nhận 2.000.000đ và platform admin xác nhận lại với 3.000.000đ
- **THEN** API trả 409 và không có giao dịch mới

#### Scenario: Xác nhận lần nạp đã huỷ
- **WHEN** platform admin xác nhận một lần nạp Owner đã huỷ
- **THEN** API trả 409, lần nạp vẫn đã huỷ, và số dư không đổi

### Requirement: Platform admin tạo lần nạp hộ
Khi tiền về mà không khớp lần nạp nào đang chờ (sai mã, thiếu mã, hoặc chuyển vào lần nạp đã huỷ), platform admin SHALL tạo hộ công ty một lần nạp và xác nhận luôn, với số tiền thực nhận, ngày nhận tiền và ghi chú đối soát. Lần nạp này MUST chụp thông tin xuất hoá đơn của công ty (chưa khai thì bị từ chối), có mã mới, ghi người tạo là platform admin, và cộng credit qua cùng đường xác nhận. Mức tối thiểu và bội số 1.000đ chỉ áp cho lần nạp Owner tạo.

#### Scenario: Tiền về sai mã
- **WHEN** công ty chuyển 1.500.500đ với nội dung không có mã, và platform admin tạo lần nạp hộ công ty đó với số tiền thực nhận 1.500.500đ và ngày nhận tiền
- **THEN** công ty có một lần nạp đã xác nhận do platform admin tạo, kèm thông tin xuất hoá đơn đã chụp, credit cộng 1.500.500đ một lần, Owner nhận biên nhận, và lần nạp nằm trong danh sách "chưa có số hoá đơn"

#### Scenario: Công ty chưa khai thông tin xuất hoá đơn
- **WHEN** platform admin tạo lần nạp hộ cho công ty chưa có thông tin xuất hoá đơn
- **THEN** API trả 409 với mã cần khai thông tin xuất hoá đơn, không có lần nạp và số dư không đổi

#### Scenario: Gửi lại yêu cầu tạo hộ
- **WHEN** cùng một yêu cầu tạo lần nạp hộ (cùng khoá chống lặp) được gửi hai lần
- **THEN** chỉ có một lần nạp, một giao dịch credit, và lần gửi thứ hai trả lại lần nạp đó

#### Scenario: Owner gọi API tạo hộ
- **WHEN** Owner của một công ty gọi API tạo lần nạp hộ
- **THEN** API trả 404 như các route quản trị platform khác

### Requirement: Platform admin huỷ lần nạp
Platform admin SHALL huỷ được lần nạp đang chờ kèm lý do bắt buộc (tối đa 200 ký tự, không có dãy từ 9 chữ số liền nhau). Lần nạp đã xác nhận MUST NOT huỷ được; muốn trả lại credit thì dùng điều chỉnh credit tay.

#### Scenario: Huỷ vì không thấy tiền về
- **WHEN** platform admin huỷ lần nạp đang chờ với lý do "Không thấy chuyển khoản sau 14 ngày"
- **THEN** lần nạp đã huỷ kèm lý do, Owner thấy lý do trong lịch sử lần nạp, và số dư không đổi

#### Scenario: Huỷ lần nạp đã xác nhận
- **WHEN** platform admin huỷ một lần nạp đã xác nhận
- **THEN** API trả 409 và lần nạp vẫn đã xác nhận

### Requirement: Biên nhận nạp tiền
Khi một lần nạp được xác nhận, hệ thống SHALL gửi một email biên nhận cho mọi Owner đang hoạt động của công ty. Biên nhận có tên công ty, mã chuyển khoản, số tiền thực nhận, thời điểm xác nhận, số dư sau và câu báo hoá đơn điện tử gửi riêng. Xác nhận lại (trả lại kết quả cũ) MUST NOT gửi biên nhận lần nữa. Gửi email lỗi MUST NOT làm hỏng việc cộng credit.

#### Scenario: Gửi biên nhận
- **WHEN** lần nạp của công ty có 2 Owner đang hoạt động và 1 Admin được xác nhận
- **THEN** mỗi Owner nhận một email biên nhận, Admin không nhận

#### Scenario: Biên nhận không lộ công ty khác
- **WHEN** lần nạp của công ty A được xác nhận
- **THEN** không ai của công ty B nhận email biên nhận đó

#### Scenario: Máy chủ email lỗi
- **WHEN** gửi email biên nhận bị lỗi
- **THEN** lần nạp vẫn đã xác nhận, credit vẫn đã cộng, và lỗi được ghi log không kèm địa chỉ email

### Requirement: Số hoá đơn điện tử
Platform admin SHALL ghi số hoá đơn điện tử (1–50 ký tự) vào một lần nạp đã xác nhận, và sửa được khi ghi nhầm. Lần nạp đang chờ hoặc đã huỷ MUST NOT nhận số hoá đơn. Owner và Admin SHALL thấy số hoá đơn trong lịch sử lần nạp và sao kê.

#### Scenario: Ghi số hoá đơn
- **WHEN** platform admin ghi số hoá đơn `00001234` cho lần nạp đã xác nhận
- **THEN** lần nạp có số hoá đơn đó và Owner thấy nó trong lịch sử lần nạp

#### Scenario: Ghi số hoá đơn cho lần nạp đang chờ
- **WHEN** platform admin ghi số hoá đơn cho lần nạp đang chờ
- **THEN** API trả 409 và lần nạp không có số hoá đơn

### Requirement: Nhật ký các thao tác nạp tiền
Tạo hộ, xác nhận, huỷ của platform admin, sửa ngày nhận tiền và ghi hoặc sửa số hoá đơn SHALL mỗi việc ghi một sự kiện nhật ký cấp platform (người làm, hành động, lần nạp, công ty, thời điểm). Owner tạo hoặc huỷ lần nạp SHALL ghi một `AuditEvent` của công ty. Nhật ký MUST NOT chứa số tài khoản, ghi chú đối soát hay thông tin xuất hoá đơn.

#### Scenario: Xác nhận được ghi nhật ký
- **WHEN** platform admin xác nhận một lần nạp
- **THEN** nhật ký cấp platform có một dòng xác nhận lần nạp với người làm, công ty và thời điểm

#### Scenario: Sửa số hoá đơn được ghi nhật ký
- **WHEN** platform admin sửa số hoá đơn của một lần nạp
- **THEN** nhật ký cấp platform có thêm một dòng sửa số hoá đơn của lần nạp đó

#### Scenario: Owner tạo lần nạp được ghi nhật ký
- **WHEN** Owner tạo lần nạp
- **THEN** công ty có một `AuditEvent` tạo lần nạp với người làm và mã lần nạp, không có số tài khoản nhận

### Requirement: Thông tin xuất hoá đơn
Owner SHALL khai và sửa được thông tin xuất hoá đơn của công ty mình: loại người mua (tổ chức / hộ kinh doanh, hoặc cá nhân), tên người mua (1–200 ký tự), mã số thuế, địa chỉ (1–300 ký tự) và email nhận hoá đơn. Mã số thuế MUST có dạng 10 chữ số, 10 chữ số kèm `-` và 3 chữ số, hoặc 12 chữ số; người mua là tổ chức / hộ kinh doanh MUST có mã số thuế. Sửa thông tin MUST NOT đổi thông tin đã chụp trên các lần nạp cũ.

#### Scenario: Owner khai thông tin xuất hoá đơn
- **WHEN** Owner khai người mua là tổ chức "Công ty TNHH Gốm An Phú", mã số thuế `0312345678`, địa chỉ và email nhận hoá đơn
- **THEN** API trả 200 và lần nạp tạo sau đó chụp đúng các thông tin này

#### Scenario: Tổ chức thiếu mã số thuế
- **WHEN** Owner khai người mua là tổ chức mà để trống mã số thuế, hoặc mã số thuế `03123`
- **THEN** API trả 400 và thông tin cũ không đổi

#### Scenario: Sửa sau khi đã nạp
- **WHEN** công ty có một lần nạp đã chụp địa chỉ cũ và Owner sửa địa chỉ
- **THEN** lần nạp cũ vẫn giữ địa chỉ cũ, lần nạp mới chụp địa chỉ mới

### Requirement: Quyền với thông tin xuất hoá đơn
Chỉ Owner SHALL xem và sửa thông tin xuất hoá đơn của công ty mình, vì với người mua là cá nhân hay hộ kinh doanh đây là dữ liệu cá nhân. Admin, Trưởng phòng và Nhân viên MUST nhận 403 kèm `AuditEvent` truy cập bị từ chối.

#### Scenario: Admin xem thông tin xuất hoá đơn
- **WHEN** Admin gọi API thông tin xuất hoá đơn
- **THEN** API trả 403 và có `AuditEvent` truy cập bị từ chối

#### Scenario: Thông tin theo công ty
- **WHEN** Owner công ty A đọc thông tin xuất hoá đơn
- **THEN** API chỉ trả thông tin của công ty A

### Requirement: Dữ liệu cá nhân trong lần nạp
Lần nạp SHALL chỉ lưu dữ liệu cá nhân cần cho kế toán và đối soát. Lần nạp MUST NOT lưu số tài khoản hay tên người chuyển, ảnh giấy tờ, hay nội dung sao kê ngân hàng. Lần nạp MUST lưu người tạo bằng id, không chép email; email người tạo MUST được đọc lúc xem. Xoá hoặc gỡ một thành viên MUST NOT xoá lần nạp, giao dịch hay thông tin xuất hoá đơn đã chụp. Log và nhật ký MUST NOT chứa mã số thuế, địa chỉ hay email nhận hoá đơn.

#### Scenario: Người tạo đã rời công ty
- **WHEN** Owner tạo lần nạp rồi bị gỡ khỏi công ty, và platform admin xem danh sách lần nạp
- **THEN** lần nạp vẫn còn đủ số tiền, mã và thông tin xuất hoá đơn, và dòng đó không hiện email của người đã rời

#### Scenario: Sửa thông tin xuất hoá đơn được ghi nhật ký
- **WHEN** Owner sửa mã số thuế trong thông tin xuất hoá đơn
- **THEN** công ty có một `AuditEvent` sửa thông tin xuất hoá đơn ghi tên trường đã đổi, không có giá trị cũ hay mới
