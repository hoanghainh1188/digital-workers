# runtime-config Specification

## Purpose

Quy định cách các tiến trình của platform (api, runner) nhận cấu hình từ biến môi trường và kiểm tra nó lúc khởi động, để lỗi cấu hình lộ ra ngay thay vì giữa lúc chạy, và bí mật không bao giờ bị in ra.

## Requirements

### Requirement: Kiểm tra cấu hình khi khởi động
Mỗi tiến trình SHALL đọc và kiểm tra toàn bộ biến môi trường nó cần trước khi nhận yêu cầu hay việc nào. Thiếu biến bắt buộc hoặc giá trị sai định dạng → tiến trình MUST dừng với mã thoát khác 0.

#### Scenario: Thiếu biến bắt buộc
- **WHEN** khởi động `api` mà không có `DATABASE_URL`
- **THEN** tiến trình dừng với mã thoát khác 0 trước khi mở cổng lắng nghe

#### Scenario: Giá trị sai định dạng
- **WHEN** khởi động `api` với `PORT=abc`
- **THEN** tiến trình dừng với mã thoát khác 0 và báo `PORT` không hợp lệ

#### Scenario: Cấu hình đủ và đúng
- **WHEN** khởi động `api` hoặc `runner` với đủ biến bắt buộc, đúng định dạng
- **THEN** tiến trình chạy bình thường và ghi log một dòng "đã khởi động"

### Requirement: Báo lỗi cấu hình gom một lần
Khi cấu hình sai, tiến trình SHALL báo trong một lần **tất cả** biến bị thiếu hoặc sai, mỗi biến kèm lý do ngắn, để người vận hành sửa một lượt.

#### Scenario: Nhiều biến sai cùng lúc
- **WHEN** khởi động thiếu `DATABASE_URL` và có `PORT=abc`
- **THEN** thông báo lỗi liệt kê cả `DATABASE_URL` (thiếu) và `PORT` (không hợp lệ)

### Requirement: Không in giá trị bí mật
Thông báo lỗi cấu hình và log khởi động MUST NOT chứa giá trị của biến nào; chỉ được nêu tên biến và lý do.

#### Scenario: Bí mật sai định dạng
- **WHEN** `DATABASE_URL` có giá trị không phải URL PostgreSQL hợp lệ nhưng chứa mật khẩu
- **THEN** thông báo lỗi nêu `DATABASE_URL` không hợp lệ và không chứa bất kỳ phần nào của giá trị đó

#### Scenario: Log khởi động
- **WHEN** tiến trình khởi động thành công
- **THEN** log không chứa giá trị của `DATABASE_URL` hay biến bí mật nào khác

### Requirement: Mỗi tiến trình chỉ đòi biến mình dùng
Mỗi tiến trình SHALL chỉ bắt buộc những biến nó thực sự dùng; biến của tính năng chưa có (vd. khoá mô hình, token bot) MUST NOT là điều kiện để khởi động.

#### Scenario: Chưa cấu hình khoá mô hình
- **WHEN** khởi động `api` với `DATABASE_URL` hợp lệ và không có `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`
- **THEN** tiến trình khởi động bình thường

### Requirement: Trần của trình tạo kỹ năng
`api` và `runner` SHALL đọc ba biến trần của trình tạo kỹ năng: `SKILL_BUILDER_MAX_VND` (tiền mỗi phiên, mặc định 20.000), `SKILL_BUILDER_MAX_TRIALS` (số lần chạy thử mỗi phiên, mặc định 10), `SKILL_BUILDER_MAX_VND_PER_DAY` (tiền mỗi người mỗi ngày giờ Việt Nam, mặc định 100.000). Giá trị MUST là số nguyên dương chỉ gồm chữ số; giá trị sai MUST được báo cùng các biến sai khác trong một lần.

#### Scenario: Không đặt biến
- **WHEN** khởi động `api` hoặc `runner` không có ba biến trên
- **THEN** trần là 20.000đ mỗi phiên, 10 lần chạy thử, 100.000đ mỗi người mỗi ngày

#### Scenario: Giá trị sai báo gộp
- **WHEN** khởi động `runner` với `SKILL_BUILDER_MAX_VND=20.000`, `SKILL_BUILDER_MAX_TRIALS=0` và `LOG_LEVEL` sai
- **THEN** tiến trình dừng với mã thoát khác 0, thông báo nêu mỗi biến một lần và không chứa giá trị nào
