# reviews Specification

## Purpose
Kiểm duyệt (`Review`) worker và kỹ năng trước khi chúng được làm việc thật: khi nào tạo, kết quả quét và kiểm tra quyền thừa, mức rủi ro, duyệt nhanh và duyệt đầy đủ, từ chối, ai xem và ai quyết.

## Requirements

### Requirement: Khi nào tạo Review
Hệ thống SHALL tạo một `Review` khi: đề nghị hoặc cho worker Thử việc lên Chính thức; giao kỹ năng cho worker Chính thức hoặc Tạm nghỉ; gửi duyệt một version kỹ năng; nâng mức quyền connector của worker Chính thức hoặc Tạm nghỉ. Thêm bot, đăng ký nhóm chat và thao tác trên worker Nháp / Thử việc khác MUST NOT tạo `Review`.

#### Scenario: Thêm kỹ năng cho worker chính thức
- **WHEN** Trưởng phòng giao kỹ năng "Tóm tắt email" cho worker Chính thức của phòng mình
- **THEN** có một `Review` loại giao kỹ năng đang chờ, kèm kết quả quét của version đang dùng, và worker chưa dùng kỹ năng

#### Scenario: Giao kỹ năng cho worker thử việc
- **WHEN** Trưởng phòng giao kỹ năng không có script cho worker Thử việc
- **THEN** không có `Review` nào được tạo và worker dùng kỹ năng ngay

#### Scenario: Đăng ký nhóm chat
- **WHEN** Admin đăng ký một nhóm Telegram cho worker Chính thức
- **THEN** không có `Review` nào được tạo

### Requirement: Một Review đang chờ cho mỗi đối tượng
Mỗi đối tượng (một worker lên chính thức, một cặp worker – kỹ năng, một version, một cặp worker – tài nguyên) SHALL có tối đa một `Review` đang chờ. Đối tượng đổi trước khi quyết (version mới thay version cũ, gỡ kỹ năng, worker rời Thử việc, quyền bị hạ hay thu hồi, có yêu cầu nâng quyền mới) thì `Review` cũ MUST chuyển "Đã thay" và không quyết được nữa.

#### Scenario: Đề nghị chính thức hai lần
- **WHEN** worker đã có `Review` lên chính thức đang chờ và Trưởng phòng đề nghị lần nữa
- **THEN** API trả 409 và vẫn chỉ có một `Review` đang chờ

#### Scenario: Gỡ kỹ năng khi đang chờ
- **WHEN** Trưởng phòng gỡ kỹ năng có `Review` giao kỹ năng đang chờ
- **THEN** `Review` thành "Đã thay" và duyệt nó trả 409

### Requirement: Kết quả quét chụp lúc tạo
Khi tạo `Review`, hệ thống SHALL quét đối tượng và lưu danh sách phát hiện cùng phiên bản bộ quét. Với lên chính thức, phạm vi gồm cấu hình worker, mọi kỹ năng có hiệu lực của worker và mọi quyền connector. `Review` MUST hiện đúng nội dung đã được quét, không đổi theo sửa đổi sau đó.

#### Scenario: Lên chính thức quét đủ
- **WHEN** Trưởng phòng đề nghị chính thức cho worker có 2 kỹ năng và quyền `read` trên một file
- **THEN** `Review` có kết quả quét của cấu hình worker, của 2 version kỹ năng đang dùng và kết quả kiểm tra quyền thừa của quyền đó

### Requirement: Kiểm tra quyền thừa
Với mỗi quyền connector trong phạm vi `Review`, hệ thống SHALL so mức quyền với mức mà mô tả công việc cần, theo quy tắc từ khoá cố định (không hỏi mô hình). Quyền cao hơn mức cần MUST thành phát hiện "quyền thừa": mức cao nếu quyền là `write`, trung bình nếu không.

#### Scenario: Worker tóm tắt email xin quyền ghi Sheets
- **WHEN** worker có mô tả công việc "tóm tắt email khách gửi mỗi sáng" được đề nghị chính thức với quyền `write` trên một file Sheets
- **THEN** `Review` có phát hiện quyền thừa mức cao cho file đó

#### Scenario: Quyền khớp mô tả
- **WHEN** worker có mô tả "cập nhật bảng đơn hàng khi khách đặt" có quyền `write` trên file đơn hàng
- **THEN** không có phát hiện quyền thừa cho quyền đó

### Requirement: Mức rủi ro của Review
Mỗi `Review` SHALL có mức rủi ro thấp / trung bình / cao, là mức cao nhất của: đối tượng (`write` hoặc kỹ năng có script → cao; quyền `read` / `draft` → trung bình; kỹ năng theo mức của version) và phát hiện (phát hiện mức cao → cao; trung bình → ít nhất trung bình). Người duyệt MUST nâng được mức, MUST NOT hạ thấp hơn mức hệ thống tính.

#### Scenario: Phát hiện cao kéo mức lên
- **WHEN** version kỹ năng chỉ soạn văn bản có ký tự zero-width được gửi duyệt
- **THEN** `Review` có mức rủi ro cao

#### Scenario: Hạ mức rủi ro
- **WHEN** Admin duyệt `Review` mức cao và gửi mức trung bình
- **THEN** API trả 400 và `Review` vẫn đang chờ

### Requirement: Duyệt nhanh chỉ cho rủi ro không cao
`Review` mức thấp hoặc trung bình SHALL duyệt được một bước, ghi chú tuỳ chọn. `Review` mức cao MUST NOT duyệt nhanh: chi tiết `Review` trả `quickApprove: false` và lần duyệt không kèm đủ xác nhận của duyệt đầy đủ MUST bị từ chối với 400.

#### Scenario: Worker rủi ro cao không có nút duyệt nhanh
- **WHEN** Admin mở `Review` lên chính thức của worker có quyền `write`
- **THEN** chi tiết trả `quickApprove: false`, còn `Review` mức trung bình trả `quickApprove: true`

#### Scenario: Gọi thẳng API duyệt nhanh mức cao
- **WHEN** Owner gửi duyệt `Review` mức cao chỉ với ghi chú, không có xác nhận
- **THEN** API trả 400, `Review` vẫn đang chờ và worker vẫn ở Thử việc

### Requirement: Duyệt đầy đủ rủi ro cao
Duyệt `Review` mức cao SHALL cần cả ba: chính người duyệt đã mở chi tiết `Review`; xác nhận đã xem từng phát hiện mức trung bình và cao; ghi chú từ 10 ký tự. Thiếu một điều MUST bị từ chối với 400 nêu điều thiếu.

#### Scenario: Thiếu xác nhận một phát hiện
- **WHEN** Admin đã mở `Review` mức cao có 3 phát hiện đáng chú ý, gửi duyệt với ghi chú hợp lệ nhưng chỉ xác nhận 2
- **THEN** API trả 400 nêu phát hiện chưa xác nhận và `Review` vẫn đang chờ

#### Scenario: Duyệt đầy đủ
- **WHEN** Admin đã mở `Review` mức cao, xác nhận đủ mọi phát hiện và ghi chú "Đã kiểm tra quyền ghi với chị Lan"
- **THEN** `Review` được duyệt, đối tượng có hiệu lực và lịch sử ghi người duyệt, ghi chú, các phát hiện đã xác nhận

#### Scenario: Người khác đã mở chi tiết
- **WHEN** Owner mở chi tiết `Review` mức cao rồi Admin gửi duyệt đầy đủ mà Admin chưa từng mở
- **THEN** API trả 400 với lý do người duyệt chưa xem chi tiết

### Requirement: Từ chối Review
Owner / Admin SHALL từ chối được `Review` đang chờ kèm lý do bắt buộc. Từ chối MUST trả đối tượng về như trước khi có yêu cầu: worker ở lại Thử việc, yêu cầu giao kỹ năng bị xoá, version bị Từ chối, mức quyền giữ như cũ.

#### Scenario: Từ chối không lý do
- **WHEN** Admin từ chối một `Review` mà để trống lý do
- **THEN** API trả 400 và `Review` vẫn đang chờ

#### Scenario: Từ chối nâng quyền
- **WHEN** Admin từ chối `Review` nâng quyền từ `read` lên `write`
- **THEN** worker vẫn chỉ có `read` trên tài nguyên đó và người yêu cầu thấy lý do

### Requirement: Quét lại Review
Owner / Admin SHALL quét lại được `Review` đang chờ bằng phiên bản bộ quét hiện tại trên cùng nội dung. Quét lại MUST thay danh sách phát hiện, tính lại mức rủi ro và xoá các xác nhận đã có. `Review` chưa quét (chép từ bản trước) MUST chỉ được quét khi Owner / Admin mở hoặc quét lại, và MUST không duyệt được khi chưa quét.

#### Scenario: Quét lại sau khi có quy tắc mới
- **WHEN** Admin quét lại một `Review` và quy tắc mới tìm thêm một phát hiện mức cao
- **THEN** `Review` có phát hiện mới, mức rủi ro thành cao và các xác nhận cũ bị xoá

#### Scenario: Đề nghị chép sang chưa quét, Trưởng phòng mở
- **WHEN** Trưởng phòng mở chi tiết `Review` lên chính thức chép từ bản trước, chưa có kết quả quét
- **THEN** thấy trạng thái "chưa quét", không có lần quét nào chạy và dữ liệu `Review` không đổi

#### Scenario: Đề nghị chép sang chưa quét, Admin mở
- **WHEN** Admin mở chi tiết `Review` chép từ bản trước, chưa có kết quả quét
- **THEN** `Review` được quét bằng phiên bản bộ quét hiện tại và có mức rủi ro trước khi Admin duyệt

#### Scenario: Duyệt Review chưa quét
- **WHEN** Admin gửi thẳng yêu cầu duyệt một `Review` chưa có kết quả quét
- **THEN** API trả 409 `scan_required` và `Review` vẫn đang chờ

### Requirement: Ai quyết Review
Chỉ Owner / Admin SHALL duyệt, từ chối hoặc quét lại `Review`. Trưởng phòng / Nhân viên làm các việc này MUST nhận 403 kèm `AuditEvent` truy cập bị từ chối.

#### Scenario: Trưởng phòng tự duyệt
- **WHEN** Trưởng phòng gửi thẳng yêu cầu duyệt `Review` giao kỹ năng do chính mình tạo
- **THEN** API trả 403, `Review` vẫn đang chờ và có `AuditEvent` truy cập bị từ chối

### Requirement: Ai xem Review
Owner / Admin SHALL xem mọi `Review` của công ty. Trưởng phòng MUST chỉ xem `Review` của worker phòng mình và `Review` version do mình gửi; Nhân viên chỉ xem `Review` version do mình gửi. Không xem được MUST trả 404.

#### Scenario: Trưởng phòng xem phòng khác
- **WHEN** Trưởng phòng Kinh doanh mở `Review` lên chính thức của worker phòng Kế toán
- **THEN** API trả 404

#### Scenario: Danh sách chờ của Admin
- **WHEN** Admin mở danh sách `Review` đang chờ
- **THEN** thấy mọi `Review` đang chờ của công ty với loại, đối tượng, mức rủi ro, số phát hiện theo mức và người yêu cầu

### Requirement: Review tách theo công ty
Mọi thao tác trên `Review` SHALL chỉ chạm `Review` của công ty người gọi. Id `Review` của công ty khác MUST trả 404 và không đổi gì.

#### Scenario: Duyệt Review công ty khác
- **WHEN** Admin công ty A duyệt id `Review` của công ty B
- **THEN** API trả 404 và `Review` của công ty B vẫn đang chờ

#### Scenario: Danh sách không lẫn công ty
- **WHEN** công ty A và B đều có `Review` đang chờ và Admin công ty A mở danh sách
- **THEN** danh sách chỉ có `Review` của công ty A

### Requirement: Báo khi có Review mới
Khi có `Review` đang chờ do Trưởng phòng hoặc Nhân viên tạo, Owner và Admin của công ty SHALL nhận email gồm loại, tên worker hoặc kỹ năng, mức rủi ro và link — không có nội dung kỹ năng hay phát hiện. Người tạo `Review` MUST được báo kết quả khi `Review` được quyết.

#### Scenario: Email không lộ nội dung
- **WHEN** Trưởng phòng đề nghị chính thức cho worker có phát hiện bí mật lộ
- **THEN** Owner / Admin nhận email có tên worker, mức rủi ro cao và link, không có đoạn trích phát hiện

### Requirement: Nhật ký Review
Hệ thống SHALL ghi `AuditEvent` cho mỗi lần tạo, duyệt nhanh, duyệt đầy đủ, từ chối, quét lại và chuyển "Đã thay" của `Review`, chỉ với id, loại, mức rủi ro và số phát hiện — không có đoạn trích.

#### Scenario: Ghi khi duyệt nhanh
- **WHEN** Admin duyệt nhanh một `Review` mức trung bình
- **THEN** có `AuditEvent` duyệt nhanh với người thực hiện, id `Review`, loại và mức rủi ro

### Requirement: Dữ liệu hiển thị của Review
Chi tiết `Review` SHALL có tên worker và màu ảnh, tên kỹ năng, tên tài nguyên (với `grant_raise`), tên người tạo, tên người quyết và nhật ký của `Review` (tạo, duyệt, từ chối, quét lại, "Đã thay" — ai, lúc nào). Danh sách MUST có tên tài nguyên cho `grant_raise`. Tên và nhật ký MUST chỉ lấy từ dữ liệu của công ty người gọi.

#### Scenario: Chi tiết nâng quyền
- **WHEN** Admin mở `Review` nâng quyền Gmail kinh doanh của worker Bình
- **THEN** chi tiết có tên worker "Bình", tên tài nguyên "Gmail kinh doanh", mức hiện tại và mức xin

#### Scenario: Nhật ký sau khi quét lại
- **WHEN** Admin B quét lại `Review` rồi Admin A mở chi tiết
- **THEN** nhật ký có dòng tạo và dòng quét lại của Admin B kèm thời điểm, theo thứ tự thời gian

#### Scenario: Tên của công ty khác
- **WHEN** Admin công ty A mở chi tiết `Review` của công ty mình
- **THEN** không tên nào trong chi tiết hay nhật ký thuộc công ty B

### Requirement: Thứ tự danh sách Review
Danh sách `Review` lọc trạng thái đang chờ SHALL sắp mức rủi ro cao trước, rồi trung bình, rồi thấp; cùng mức thì tạo trước ở trên. Bộ lọc `decided` MUST trả mọi `Review` đã duyệt, đã từ chối và "Đã thay", quyết (hoặc được thay) gần nhất ở trên. Các trạng thái đơn lẻ giữ thứ tự mới nhất trước.

#### Scenario: Cao trước, cũ trước
- **WHEN** có `Review` trung bình tạo hôm qua, `Review` cao tạo hôm nay và `Review` cao tạo hôm qua đang chờ
- **THEN** danh sách đang chờ theo thứ tự: cao hôm qua, cao hôm nay, trung bình hôm qua

#### Scenario: Danh sách đã xử lý
- **WHEN** công ty có 60 `Review` đang chờ, một `Review` duyệt hôm qua tạo tuần trước và một `Review` từ chối hôm nay, rồi Admin lọc `decided`
- **THEN** trang đầu có `Review` từ chối hôm nay rồi `Review` duyệt hôm qua, không có `Review` đang chờ nào

#### Scenario: Đã xử lý không lẫn công ty
- **WHEN** công ty B có `Review` đã duyệt và Admin công ty A lọc `decided`
- **THEN** không có `Review` nào của công ty B
