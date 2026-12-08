## ADDED Requirements

### Requirement: Xem nội dung script trong Review
`Review` có script SHALL cho mọi người xem được `Review` đó đọc nội dung từng file trong `scripts/`: số dòng, dòng bị bộ quét gắn cờ, và phần khác so với version đang dùng (nếu có). Khi Owner / Admin đọc một file, hệ thống MUST ghi "người đó đã xem file đó ở lần quét hiện tại". Người khác đọc thì không ghi gì. File của công ty khác MUST trả 404.

#### Scenario: Admin mở một script
- **WHEN** Admin mở `scripts/tao_phieu.py` của `Review` version v2 có script
- **THEN** Admin nhận nội dung có số dòng, dòng 41 bị gắn cờ truy cập mạng, phần khác so với v1, và hệ thống ghi Admin đã xem file đó ở lần quét hiện tại

#### Scenario: Trưởng phòng mở script
- **WHEN** Trưởng phòng mở một file script của `Review` mình được xem
- **THEN** Trưởng phòng thấy nội dung, và không có dấu đã xem nào được ghi

#### Scenario: Script công ty khác
- **WHEN** Admin công ty A đọc file script của `Review` công ty B
- **THEN** API trả 404

### Requirement: Kiểm duyệt script của version
Duyệt đầy đủ một `Review` có điều kiện script SHALL đánh dấu version đó "đã kiểm duyệt script". `Review` version có script luôn có điều kiện script. `Review` giao kỹ năng có script chỉ có điều kiện script khi version đang dùng chưa được đánh dấu. Version có script được duyệt trước change này MUST coi là chưa kiểm duyệt script.

#### Scenario: Version đã kiểm duyệt script
- **WHEN** Admin giao cho worker Chính thức kỹ năng có v2 đã kiểm duyệt script
- **THEN** `Review` giao kỹ năng mức cao không có điều kiện script, và không bắt chạy thử lại

#### Scenario: Version duyệt từ trước
- **WHEN** Admin giao cho worker Chính thức kỹ năng có script mà v1 được duyệt trước change này
- **THEN** `Review` giao kỹ năng có điều kiện script, và duyệt đầy đủ xong thì v1 được đánh dấu đã kiểm duyệt script

## MODIFIED Requirements

### Requirement: Duyệt đầy đủ rủi ro cao
Duyệt `Review` mức cao SHALL cần cả ba: chính người duyệt đã mở chi tiết `Review`; xác nhận đã xem từng phát hiện mức trung bình và cao; ghi chú từ 10 ký tự. `Review` có điều kiện script MUST cần thêm hai điều: chính người duyệt đã xem mọi file trong `scripts/` ở lần quét hiện tại; có ít nhất một lần chạy thử kết quả Xong ở lần quét hiện tại. Thiếu một điều MUST bị từ chối với 400 nêu điều thiếu. `Review` có điều kiện script MUST NOT duyệt nhanh.

#### Scenario: Thiếu xác nhận một phát hiện
- **WHEN** Admin đã mở `Review` mức cao có 3 phát hiện đáng chú ý, gửi duyệt với ghi chú hợp lệ nhưng chỉ xác nhận 2
- **THEN** API trả 400 nêu phát hiện chưa xác nhận và `Review` vẫn đang chờ

#### Scenario: Duyệt đầy đủ
- **WHEN** Admin đã mở `Review` mức cao, xác nhận đủ mọi phát hiện và ghi chú "Đã kiểm tra quyền ghi với chị Lan"
- **THEN** `Review` được duyệt, đối tượng có hiệu lực và lịch sử ghi người duyệt, ghi chú, các phát hiện đã xác nhận

#### Scenario: Người khác đã mở chi tiết
- **WHEN** Owner mở chi tiết `Review` mức cao rồi Admin gửi duyệt đầy đủ mà Admin chưa từng mở
- **THEN** API trả 400 với lý do người duyệt chưa xem chi tiết

#### Scenario: Chưa xem hết script
- **WHEN** Admin gửi duyệt đầy đủ `Review` version có 3 file script, đủ các điều khác, mới xem 2 file
- **THEN** API trả 400 nêu file `scripts/` chưa xem và `Review` vẫn đang chờ

#### Scenario: Chưa chạy thử xong
- **WHEN** Admin đã xem hết script nhưng lần chạy thử duy nhất bị quá thời gian
- **THEN** API trả 400 nêu chưa có lần chạy thử xong và `Review` vẫn đang chờ

#### Scenario: Người khác xem script, Admin chạy thử
- **WHEN** Owner xem hết script, Admin chạy thử xong rồi Owner gửi duyệt đầy đủ
- **THEN** `Review` được duyệt, vì việc xem script tính theo người duyệt còn lần chạy thử thì tính của bất kỳ Owner / Admin nào

#### Scenario: Đủ điều kiện script
- **WHEN** Admin đã mở chi tiết, xem hết 3 file script, có lần chạy thử Xong, xác nhận mọi phát hiện và ghi chú "Đã chạy thử, phiếu đúng 3 dòng"
- **THEN** `Review` được duyệt, version có hiệu lực và được đánh dấu đã kiểm duyệt script, và lịch sử ghi id lần chạy thử đã dùng

### Requirement: Quét lại Review
Owner / Admin SHALL quét lại được `Review` đang chờ bằng phiên bản bộ quét hiện tại trên cùng nội dung. Quét lại MUST thay danh sách phát hiện, tính lại mức rủi ro, và xoá các xác nhận đã có cùng mọi dấu đã xem script. Lần chạy thử trước đó MUST còn trong lịch sử nhưng không còn tính cho điều kiện "đã chạy thử xong". `Review` chưa quét (chép từ bản trước) MUST chỉ được quét khi Owner / Admin mở hoặc quét lại, và MUST không duyệt được khi chưa quét.

#### Scenario: Quét lại sau khi có quy tắc mới
- **WHEN** Admin quét lại một `Review` và quy tắc mới tìm thêm một phát hiện mức cao
- **THEN** `Review` có phát hiện mới, mức rủi ro thành cao và các xác nhận cũ bị xoá

#### Scenario: Quét lại Review có script
- **WHEN** Admin đã xem hết script và có một lần chạy thử Xong, rồi Owner bấm Quét lại
- **THEN** dấu đã xem script bị xoá, lần chạy thử cũ vẫn hiện nhưng không tính, và duyệt đầy đủ cần xem script và chạy thử lại

#### Scenario: Đề nghị chép sang chưa quét, Trưởng phòng mở
- **WHEN** Trưởng phòng mở chi tiết `Review` lên chính thức chép từ bản trước, chưa có kết quả quét
- **THEN** thấy trạng thái "chưa quét", không có lần quét nào chạy và dữ liệu `Review` không đổi

#### Scenario: Đề nghị chép sang chưa quét, Admin mở
- **WHEN** Admin mở chi tiết `Review` chép từ bản trước, chưa có kết quả quét
- **THEN** `Review` được quét bằng phiên bản bộ quét hiện tại và có mức rủi ro trước khi Admin duyệt

#### Scenario: Duyệt Review chưa quét
- **WHEN** Admin gửi thẳng yêu cầu duyệt một `Review` chưa có kết quả quét
- **THEN** API trả 409 `scan_required` và `Review` vẫn đang chờ

### Requirement: Dữ liệu hiển thị của Review
Chi tiết `Review` SHALL có tên worker và màu ảnh, tên kỹ năng, tên tài nguyên (với `grant_raise`), tên người tạo, tên người quyết và nhật ký của `Review` (tạo, duyệt, từ chối, quét lại, "Đã thay" — ai, lúc nào). `Review` có điều kiện script MUST có thêm: danh sách file `scripts/` (đường dẫn, số dòng, cỡ, người xem đã xem chưa), các lần chạy thử (người chạy, lúc chạy, kết quả, thời gian, tiền, file ra, có tính cho lần quét hiện tại không), file giả hiện có, và số lần chạy thử còn lại. Danh sách MUST có tên tài nguyên cho `grant_raise`, và cờ "Có script". Tên và nhật ký MUST chỉ lấy từ dữ liệu của công ty người gọi.

#### Scenario: Chi tiết nâng quyền
- **WHEN** Admin mở `Review` nâng quyền Gmail kinh doanh của worker Bình
- **THEN** chi tiết có tên worker "Bình", tên tài nguyên "Gmail kinh doanh", mức hiện tại và mức xin

#### Scenario: Nhật ký sau khi quét lại
- **WHEN** Admin B quét lại `Review` rồi Admin A mở chi tiết
- **THEN** nhật ký có dòng tạo và dòng quét lại của Admin B kèm thời điểm, theo thứ tự thời gian

#### Scenario: Tên của công ty khác
- **WHEN** Admin công ty A mở chi tiết `Review` của công ty mình
- **THEN** không tên nào trong chi tiết hay nhật ký thuộc công ty B

#### Scenario: Chi tiết Review có script
- **WHEN** Admin đã xem 2 trong 3 file script và đã chạy thử 2 lần (một lần quá thời gian, một lần Xong), rồi mở chi tiết
- **THEN** chi tiết có 3 file script (2 file đã xem), 2 lần chạy thử kèm kết quả và tiền, và còn 8 lần chạy thử
