# channel-screen Specification

## Purpose
Kênh chat trên web: tab Kênh chat trong hồ sơ worker (Owner / Admin gắn bot Telegram / Zalo, xem trạng thái, kiểm tra lại, gỡ bot, đăng ký nhóm Telegram; người khác chỉ xem tên bot và trạng thái), câu theo vòng đời worker, trang Tài khoản chat để mỗi người ghép và gỡ tài khoản chat của mình, hộp tài khoản chat của người khác cho Owner / Admin và câu báo lỗi tiếng Việt.

## Requirements

### Requirement: Ai thấy tab Kênh chat
Hồ sơ worker SHALL có tab **Kênh chat** cho mọi người xem được worker. Owner và Admin thấy bản đầy đủ: thẻ Telegram, thẻ Zalo, nút thao tác và nhóm. Trưởng phòng và Nhân viên thấy bản chỉ xem: tên bot, @username, trạng thái và link tới trang Tài khoản chat; MUST NOT có nút thao tác, danh sách nhóm, số nhóm, thời điểm gắn hay dòng token (0.2 #324).

#### Scenario: Owner thấy bản đầy đủ
- **WHEN** Owner mở tab Kênh chat của worker có bot Telegram đang chạy
- **THEN** thấy tên bot, @username, ngày gắn, "Token: Đã cấu hình", nút Kiểm tra lại, Gỡ bot và danh sách nhóm

#### Scenario: Nhân viên thấy bản chỉ xem
- **WHEN** Nhân viên phòng Kinh doanh mở tab Kênh chat của worker phòng Kinh doanh
- **THEN** thấy tên bot, @username, trạng thái và link "ghép tài khoản chat của bạn", không có nút, nhóm, ngày gắn hay dòng token

#### Scenario: Worker công ty khác
- **WHEN** Admin công ty B mở tab Kênh chat với id worker công ty A
- **THEN** trang báo không tìm thấy worker và không có dữ liệu bot nào của công ty A

### Requirement: Gắn bot trên web
Owner và Admin SHALL gắn bot Telegram và bot Zalo cho worker trên tab Kênh chat: thẻ chưa gắn có các bước tạo bot, ô dán token kiểu mật khẩu và nút **Kiểm tra và gắn**. Sau khi gắn, token MUST NOT hiện lại; thẻ chỉ ghi "Đã cấu hình". Token MUST NOT nằm trong URL, log trình duyệt hay bộ nhớ đệm của trang sau khi gửi.

#### Scenario: Gắn bot Telegram
- **WHEN** Admin dán token hợp lệ vào thẻ Telegram và bấm Kiểm tra và gắn
- **THEN** thẻ chuyển sang bot đã gắn với tên và @username của bot, ô token biến mất và không có token nào trong trang

#### Scenario: Token sai
- **WHEN** Admin dán token mà Telegram không nhận
- **THEN** ô token báo lỗi tiếng Việt ngay dưới ô, thẻ vẫn ở trạng thái chưa gắn

#### Scenario: Trưởng phòng không gắn được
- **WHEN** Trưởng phòng gọi thẳng API gắn bot cho worker phòng mình
- **THEN** API trả 403 như hiện có và trang của Trưởng phòng không có ô token

### Requirement: Trạng thái bot trên web
Thẻ bot SHALL hiện trạng thái bằng nhãn và câu tiếng Việt: Đang chạy; Cần chỉnh khi privacy mode của bot Telegram còn bật (kèm cách tắt, không chặn gì); Mất kết nối khi token bị thu hồi (kèm hướng dẫn gỡ rồi gắn lại); Chưa nhận tin thử khi webhook Zalo chưa kiểm được. Với Owner / Admin, thẻ Telegram SHALL hiện số nhóm đã đăng ký và đang chờ, đếm từ danh sách nhóm (0.2 #325).

#### Scenario: Privacy mode bật
- **WHEN** Owner mở tab Kênh chat của worker có bot Telegram còn bật privacy mode
- **THEN** thẻ Telegram có nhãn Cần chỉnh và câu hướng dẫn `/setprivacy` → Disable, các nút khác vẫn dùng được

#### Scenario: Token bị thu hồi
- **WHEN** Admin mở tab Kênh chat của worker có kênh Telegram ở trạng thái lỗi
- **THEN** thẻ có nhãn Mất kết nối và câu bảo gỡ bot rồi gắn lại bằng token mới

#### Scenario: Số nhóm
- **WHEN** Owner mở tab của worker có 2 nhóm đã đăng ký và 1 nhóm chờ
- **THEN** thẻ Telegram ghi "2 nhóm đã đăng ký · 1 nhóm chờ"

### Requirement: Kiểm tra lại và gỡ bot trên web
Owner và Admin SHALL bấm **Kiểm tra lại** để cập nhật trạng thái bot, và **Gỡ bot** qua hộp xác nhận riêng mỗi kênh. Hộp Telegram MUST nói token bị xoá, bot rời mọi nhóm (kèm số nhóm) và tài khoản Telegram đã ghép vẫn giữ. Hộp Zalo MUST nói token bị xoá, bản ghép Zalo với bot này vẫn giữ và dùng tiếp nếu gắn lại đúng bot, gắn bot khác thì mọi người phải ghép lại. Không có thay token giữ nhóm (0.2 #326).

#### Scenario: Gỡ bot Telegram
- **WHEN** Admin bấm Gỡ bot ở thẻ Telegram rồi xác nhận
- **THEN** thẻ trở về chưa gắn, các nhóm sang Đã rời, và hộp xác nhận đã nêu số nhóm bot sẽ rời

#### Scenario: Huỷ hộp xác nhận
- **WHEN** Admin bấm Gỡ bot ở thẻ Zalo rồi bấm Huỷ
- **THEN** không có lệnh gỡ nào được gửi và bot vẫn đang chạy

### Requirement: Nhóm Telegram trên web
Với bot Telegram đã gắn, Owner và Admin SHALL thấy nhóm theo ba phần: Chờ đăng ký (kèm câu tự rời sau 7 ngày), Đã đăng ký, Đã rời (gọn lại, kèm lý do). Nhóm chờ có nút Đăng ký và Từ chối; nhóm đã đăng ký có nút Huỷ đăng ký, MUST qua hộp xác nhận nói bot rời nhóm ngay (0.2 #327). Danh sách nhóm của worker công ty khác MUST NOT hiện.

#### Scenario: Đăng ký nhóm chờ
- **WHEN** Owner bấm Đăng ký ở nhóm "Đại lý miền Trung" đang chờ
- **THEN** nhóm chuyển sang phần Đã đăng ký và số nhóm trên thẻ cập nhật

#### Scenario: Huỷ đăng ký có xác nhận
- **WHEN** Admin bấm Huỷ đăng ký ở nhóm đã đăng ký rồi xác nhận
- **THEN** nhóm chuyển sang Đã rời; nếu Admin bấm Huỷ trong hộp thì nhóm giữ nguyên

#### Scenario: Nhóm đổi trạng thái giữa chừng
- **WHEN** Admin bấm Đăng ký ở một nhóm mà bot đã tự rời trước đó
- **THEN** trang báo nhóm đã đổi trạng thái và nạp lại danh sách

### Requirement: Kênh chat theo vòng đời worker
Tab Kênh chat SHALL nói rõ khi worker chưa làm việc trên kênh thật: worker Nháp / Thử việc có câu "chỉ nhận việc qua web chat" nhưng vẫn gắn được bot (#146); worker đã nghỉ việc không có ô gắn bot mới, có câu bot đã rời nhóm, và chỉ Owner / Admin thấy câu bảo gỡ bot để xoá token (#154). Người chỉ xem MUST NOT thấy lời mời ghép tài khoản cho worker đã nghỉ việc.

#### Scenario: Worker thử việc
- **WHEN** Owner mở tab Kênh chat của worker đang thử việc
- **THEN** thấy câu worker chưa nhận việc trên Telegram / Zalo và vẫn có ô dán token

#### Scenario: Worker đã nghỉ việc
- **WHEN** Trưởng phòng mở tab Kênh chat của worker đã nghỉ việc chưa có bot
- **THEN** thấy "đã nghỉ việc nên không gắn bot mới được", không có ô token, không có câu mời ghép tài khoản hay câu bảo gỡ bot

### Requirement: Ghép tài khoản trên web
Mọi thành viên đang hoạt động SHALL có trang **Tài khoản chat** (mục "Của tôi" ở thanh bên) để nhập mã ghép 8 ký tự. Ô mã nhận chữ thường, tự viết hoa và bỏ dấu cách khi dán. Trước khi ghép, trang MUST hiện tên và username trên app chat (Zalo: kèm tên worker của bot) và câu hỏi có đúng tài khoản của mình không; chỉ khi bấm **Ghép tài khoản** mới ghép.

#### Scenario: Ghép Telegram
- **WHEN** Nhân viên nhập mã " k7q2 mz4x " rồi bấm Tiếp tục
- **THEN** trang hiện tên và @username Telegram sắp ghép; bấm Ghép tài khoản thì tài khoản vào danh sách Đã ghép

#### Scenario: Không phải tôi
- **WHEN** Nhân viên thấy tên sắp ghép không phải của mình và bấm "Không phải tôi"
- **THEN** không ghép gì, ô mã trống lại

#### Scenario: Ghép Zalo
- **WHEN** Trưởng phòng nhập mã do bot Zalo của worker An gửi
- **THEN** phần xác nhận ghi tên Zalo và "bot của An"

### Requirement: Tài khoản đã ghép của tôi
Trang Tài khoản chat SHALL liệt kê tài khoản đã ghép của chính người xem: kênh, tên, username nếu có, bot của worker nào (Zalo) và ngày ghép. Mỗi dòng có nút Gỡ qua hộp xác nhận. Danh sách trống có câu "Bạn vẫn giao việc được qua web chat". Trang MUST NOT hiện tài khoản của người khác.

#### Scenario: Gỡ tài khoản của mình
- **WHEN** Nhân viên bấm Gỡ ở tài khoản Telegram của mình rồi xác nhận
- **THEN** dòng đó biến mất khỏi danh sách

#### Scenario: Chỉ thấy của mình
- **WHEN** Nhân viên A mở trang Tài khoản chat trong công ty có Nhân viên B đã ghép Telegram
- **THEN** danh sách không có tài khoản của Nhân viên B

### Requirement: Tài khoản chat của người khác
Owner và Admin SHALL mở hộp **Tài khoản chat** từ hàng của một thành viên ở trang Người dùng, thấy tài khoản đã ghép của người đó và gỡ được qua hộp xác nhận ghi tên người đó. Trưởng phòng và Nhân viên MUST NOT có lối vào hộp này. Thành viên công ty khác MUST NOT hiện.

#### Scenario: Admin gỡ cho người khác
- **WHEN** Admin mở Tài khoản chat của Hoàng Văn Việt và gỡ tài khoản Telegram
- **THEN** hộp xác nhận ghi "của Hoàng Văn Việt" và sau khi gỡ dòng đó biến mất

#### Scenario: Trưởng phòng không có lối vào
- **WHEN** Trưởng phòng mở trang Người dùng
- **THEN** hàng thành viên không có mục Tài khoản chat

### Requirement: Câu báo lỗi kênh chat
Mọi lỗi từ API kênh chat SHALL hiện bằng câu tiếng Việt tại chỗ người dùng thao tác, không hiện mã thô. MUST có câu riêng cho: token sai / không phải bot, bot đã thuộc worker khác, worker đã có bot kênh đó, worker đã nghỉ việc, Telegram / Zalo không trả lời, máy chủ chưa cấu hình địa chỉ công khai, mã ghép sai hoặc hết hạn, tài khoản chat đã thuộc người khác, nhập sai quá nhiều lần ("Thử lại sau ít phút (tối đa 1 giờ)"). Mã lạ hiện câu chung.

#### Scenario: Bot đã thuộc worker khác
- **WHEN** Admin dán token của bot đang gắn cho worker khác
- **THEN** ô token báo bot này đã gắn cho một worker khác, không hiện chữ `BOT_IN_USE`

#### Scenario: Nhập sai quá nhiều
- **WHEN** Nhân viên nhập sai mã lần thứ 11 trong một giờ
- **THEN** trang báo "Bạn nhập sai quá nhiều lần. Thử lại sau ít phút (tối đa 1 giờ)." và nút Tiếp tục tắt

#### Scenario: Tài khoản đã thuộc người khác
- **WHEN** Nhân viên nhập mã từ tài khoản Telegram đã ghép với thành viên khác
- **THEN** trang báo tài khoản đã ghép với người khác và bảo nhờ Owner / Admin gỡ, không ghép gì
