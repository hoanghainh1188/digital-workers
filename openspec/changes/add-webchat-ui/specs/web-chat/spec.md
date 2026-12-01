# Spec Delta

## ADDED Requirements

### Requirement: Thông tin hiển thị danh sách trò chuyện
API danh sách worker được trò chuyện SHALL trả kèm thông tin hiển thị tối thiểu cho mỗi worker (`avatarColor`, tên phòng ban, tên người quản lý, tin nhắn cuối cùng của chính người gọi trong cuộc trò chuyện đang mở nếu có) và sắp theo thời điểm tin cuối giảm dần rồi theo tên. Dữ liệu tin cuối MUST chỉ lấy từ cuộc trò chuyện của chính người gọi, không bao giờ lộ tin của người khác hay công ty khác.

#### Scenario: Hiện tin cuối của chính mình
- **WHEN** Nhân viên mở danh sách worker được trò chuyện sau khi đã nhắn với worker An
- **THEN** mục của worker An trả kèm nội dung và thời điểm tin cuối trong cuộc trò chuyện của chính Nhân viên đó

#### Scenario: Không lộ tin cuối của người khác
- **WHEN** Owner mở danh sách worker được trò chuyện trong khi một Nhân viên vừa nhắn worker Bình còn Owner chưa nhắn
- **THEN** mục của worker Bình với Owner không chứa nội dung tin nhắn của Nhân viên

#### Scenario: Tách công ty trên danh sách trò chuyện
- **WHEN** Owner công ty A gọi API danh sách worker được trò chuyện
- **THEN** danh sách không chứa worker, tên phòng ban, tin cuối hay gợi ý thử việc nào của công ty B

### Requirement: Gợi ý Owner và Admin khi worker đang thử việc
Khi Owner hoặc Admin mở màn hình `/chat` và công ty có worker đang Thử việc mà họ chưa có tên trong danh sách người được giao thử, giao diện SHALL hiển thị gợi ý cho biết chỉ người được giao thử mới nhắn được, kèm đường dẫn sang hồ sơ worker để tự thêm mình. Vai trò khác MUST NOT thấy gợi ý này.

#### Scenario: Owner chưa có tên trong danh sách thử việc
- **WHEN** Owner chưa có tên trong danh sách người được giao thử của worker Thử việc An mở `/chat`
- **THEN** màn hình hiển thị gợi ý nhắc về worker An kèm liên kết tới `/workers/<id>`

#### Scenario: Nhân viên không thấy gợi ý
- **WHEN** Nhân viên không có tên trong danh sách người được giao thử của worker Thử việc An mở `/chat`
- **THEN** màn hình không hiển thị gợi ý tự thêm mình cho worker An

### Requirement: Màn hình danh sách và cuộc trò chuyện
Người dùng đăng nhập công ty SHALL mở được `/chat` và `/chat/:workerId` từ mục "Trò chuyện" trên thanh điều hướng và từ nút "Trò chuyện" trên hồ sơ worker. Nút "Trò chuyện" trên hồ sơ worker MUST chỉ hiển thị khi người xem có quyền trò chuyện với worker đó. Khi chưa được trò chuyện với worker nào, `/chat` SHALL hiển thị trạng thái rỗng hướng dẫn rõ ràng.

#### Scenario: Nút Trò chuyện theo vai trò trên hồ sơ worker
- **WHEN** người có tên trong danh sách người được giao thử mở hồ sơ worker Thử việc
- **THEN** nút "Trò chuyện" hiển thị và dẫn tới `/chat/<workerId>`

#### Scenario: Ẩn nút Trò chuyện khi không có quyền
- **WHEN** Owner chưa có tên trong danh sách người được giao thử mở hồ sơ worker Thử việc, hoặc bất kỳ ai mở hồ sơ worker Nháp
- **THEN** nút "Trò chuyện" không hiển thị trên hồ sơ

#### Scenario: Chưa được trò chuyện với worker nào
- **WHEN** Nhân viên chưa được gán vào worker nào mở `/chat`
- **THEN** màn hình hiển thị thông báo chưa được giao việc cho nhân viên số nào và đường dẫn sang sơ đồ nhân sự số

#### Scenario: Màn hình hẹp hiển thị từng khung
- **WHEN** người dùng mở `/chat/<workerId>` trên màn hình rộng nhỏ hơn 900px
- **THEN** giao diện chỉ hiển thị khung cuộc trò chuyện kèm nút quay lại danh sách `/chat` và không bị tràn ngang

### Requirement: Loại câu báo trong dữ liệu tin
Mọi tin trả về từ API đọc tin, API gửi tin và WebSocket SHALL kèm `noticeKind` (`stop`, `warn` hoặc rỗng) do server điền. Câu báo của việc bị dừng hoặc lỗi MUST có `noticeKind` là `stop`; câu báo worker không nhận việc (tạm nghỉ, nghỉ việc, hết credit, hết ngân sách, chưa được giao) hoặc việc bị huỷ trong hàng đợi MUST có `noticeKind` là `warn`; tin của người dùng và worker MUST có `noticeKind` rỗng.

#### Scenario: Việc bị dừng vì quá thời gian
- **WHEN** một việc chạy quá thời gian cho phép và hệ thống gửi câu báo dừng
- **THEN** tin câu báo đó trả về với `noticeKind` là `stop`

#### Scenario: Worker tạm nghỉ không nhận việc
- **WHEN** người dùng nhắn worker đang Tạm nghỉ và hệ thống trả câu báo
- **THEN** tin câu báo đó trả về với `noticeKind` là `warn`, còn tin của người dùng có `noticeKind` rỗng

### Requirement: Hiển thị ba loại tin và an toàn nội dung
Giao diện cuộc trò chuyện SHALL phân biệt rõ tin của người dùng, tin của worker và câu báo hệ thống (`notice`). Màu câu báo MUST lấy từ `noticeKind` (đỏ cho `stop`, vàng cho `warn`, trung tính khi rỗng), không đoán từ câu chữ. Nội dung văn bản của worker MUST được hiển thị như dữ liệu thuần, không chèn HTML thô và không tự kích hoạt mã kịch bản.

#### Scenario: Phân biệt câu báo hệ thống với tin worker
- **WHEN** cuộc trò chuyện có tin của worker, một câu báo `warn` (worker tạm nghỉ) và một câu báo `stop` (việc bị dừng)
- **THEN** hai câu báo hiển thị theo kiểu thông báo căn giữa khác hẳn thẻ tin của worker, câu báo `warn` màu vàng và câu báo `stop` màu đỏ

#### Scenario: Nội dung worker chứa thẻ HTML
- **WHEN** worker trả lời có chuỗi `<img src=x onerror=alert(1)>` hoặc `<script>`
- **THEN** trình duyệt hiển thị đúng chuỗi văn bản thuần và không thực thi mã nào

### Requirement: Lặp báo đang làm trên web
Runtime SHALL lặp lại sự kiện `typing` tới cuộc trò chuyện web ít nhất mỗi 10 giây trong suốt thời gian một `Task` chạy, và MUST dừng lặp ngay khi `Task` kết thúc (trả lời, dừng, lỗi hay huỷ).

#### Scenario: Task web chạy lâu
- **WHEN** một `Task` của cuộc trò chuyện web chạy 60 giây trước khi trả lời
- **THEN** kênh web nhận sự kiện `typing` lúc bắt đầu và lặp lại không quá 10 giây một lần cho tới khi có câu trả lời, sau đó không nhận thêm `typing` nào

### Requirement: Trạng thái đang làm và nhập tin bằng bàn phím
Khi nhận sự kiện `typing` qua WebSocket, giao diện SHALL hiển thị trạng thái "… đang làm…" (`role="status"`) và giữ trạng thái này cho tới khi nhận tin trả lời của worker hoặc câu báo hệ thống; trạng thái chỉ tự ẩn khi quá 20 giây không có `typing` mới. Người dùng vẫn gõ và gửi tin tiếp theo được. Phím `Enter` SHALL gửi tin, `Shift+Enter` SHALL xuống dòng, và `Enter` trong lúc bộ gõ IME đang soạn chữ MUST NOT gửi tin.

#### Scenario: Gửi tin và thấy trạng thái đang làm rồi câu trả lời
- **WHEN** người dùng gõ tin và nhấn `Enter` trong cuộc trò chuyện với worker đang hoạt động
- **THEN** tin người dùng xuất hiện ngay, trạng thái "… đang làm…" hiển thị rồi thay bằng câu trả lời của worker qua WebSocket

#### Scenario: Task chạy hơn 20 giây vẫn hiện đang làm
- **WHEN** worker làm một việc mất 60 giây và giao diện nhận `typing` lặp lại trong lúc đó
- **THEN** trạng thái "… đang làm…" hiển thị liên tục tới khi câu trả lời của worker xuất hiện

#### Scenario: Runner ngừng báo đang làm
- **WHEN** giao diện đang hiện "… đang làm…" và quá 20 giây không nhận `typing` hay tin mới
- **THEN** trạng thái "… đang làm…" tự ẩn

#### Scenario: Shift+Enter xuống dòng và chặn tin quá dài
- **WHEN** người dùng nhấn `Shift+Enter` trong ô nhập hoặc dán chuỗi dài hơn 4.000 ký tự
- **THEN** `Shift+Enter` chèn ký tự xuống dòng không gửi tin, và khi vượt 4.000 ký tự nút Gửi bị tắt kèm cảnh báo số ký tự

#### Scenario: Giữ nguyên chữ khi bị giới hạn tốc độ
- **WHEN** API gửi tin trả 429
- **THEN** giao diện hiện thông báo lỗi ngay trên ô nhập và giữ nguyên nội dung người dùng đang gõ

### Requirement: Đồng bộ tin sau mỗi lần đăng ký
Khi mất kết nối WebSocket, giao diện SHALL hiện dải báo đang nối lại và tự nối lại có lùi thời gian. Sau **mọi** lần đăng ký thành công (`subscribed`), kể cả lần đầu mở cuộc trò chuyện, giao diện MUST gọi API đọc tin với `after=` mã tin cuối đã nhận và đọc tiếp cho tới khi một trang trả về ít tin hơn giới hạn trang, rồi hiển thị đủ tin đúng thứ tự `seq`, không trùng.

#### Scenario: Nối lại WebSocket và tải bù tin
- **WHEN** kết nối WebSocket bị ngắt rồi nối lại trong lúc worker vừa trả lời
- **THEN** giao diện tải bù qua `after=` và hiển thị câu trả lời đúng một lần theo thứ tự `seq`

#### Scenario: Tin tới trong lúc mở cuộc trò chuyện lần đầu
- **WHEN** worker trả lời sau khi giao diện tải danh sách tin ban đầu nhưng trước khi WebSocket đăng ký xong
- **THEN** sau khi đăng ký, giao diện tải bù qua `after=` và hiển thị câu trả lời đó đúng một lần

#### Scenario: Nối lại khi có hơn 100 tin mới
- **WHEN** trong lúc mất kết nối cuộc trò chuyện có thêm 250 tin
- **THEN** sau khi nối lại, giao diện đọc nhiều trang `after=` và hiển thị đủ 250 tin đúng thứ tự `seq`, không thiếu, không trùng

### Requirement: Gửi lại cùng clientMessageId và mất quyền giữa chừng
Gửi tin SHALL đi qua API HTTP, không phụ thuộc trạng thái WebSocket; giao diện chỉ giữ tin ở trạng thái "Đang chờ mạng…" khi trình duyệt báo mất mạng. Khi gửi tin bị lỗi mạng, giao diện SHALL cho bấm "Gửi lại" với đúng `clientMessageId` đã sinh lần đầu. Khi mất quyền (403) giữa chừng, khung nhập MUST được thay bằng thông báo không còn quyền giao việc.

#### Scenario: Gửi tin khi WebSocket đang nối lại
- **WHEN** WebSocket đang nối lại nhưng trình duyệt vẫn có mạng và người dùng gửi tin
- **THEN** tin được gửi ngay qua API, không bị giữ ở trạng thái "Đang chờ mạng…"

#### Scenario: Gửi lại tin lỗi dùng cùng clientMessageId
- **WHEN** yêu cầu gửi tin gặp lỗi mạng và người dùng bấm "Gửi lại"
- **THEN** giao diện gửi lại yêu cầu với đúng `clientMessageId` của lần gửi đầu tiên

#### Scenario: Bị gỡ quyền khi đang mở cuộc trò chuyện
- **WHEN** người dùng gửi tin và API trả 403 do bị gỡ khỏi danh sách
- **THEN** khung nhập tin được thay bằng thông báo không còn quyền giao việc cho nhân viên số này

### Requirement: Xác nhận bắt đầu cuộc trò chuyện mới
Bấm nút "Cuộc trò chuyện mới" SHALL mở hộp thoại xác nhận nêu rõ worker sẽ không còn thấy các tin trước; chỉ khi người dùng xác nhận mới gọi API tạo cuộc trò chuyện mới (`fresh: true`).

#### Scenario: Xác nhận tạo cuộc trò chuyện mới
- **WHEN** người dùng bấm "Cuộc trò chuyện mới" rồi bấm xác nhận trong hộp thoại
- **THEN** cuộc trò chuyện mới trống được mở và không còn hiển thị các tin của cuộc trò chuyện cũ
