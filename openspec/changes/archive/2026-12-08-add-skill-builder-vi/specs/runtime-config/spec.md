## ADDED Requirements

### Requirement: Trần của trình tạo kỹ năng
`api` và `runner` SHALL đọc ba biến trần của trình tạo kỹ năng: `SKILL_BUILDER_MAX_VND` (tiền mỗi phiên, mặc định 20.000), `SKILL_BUILDER_MAX_TRIALS` (số lần chạy thử mỗi phiên, mặc định 10), `SKILL_BUILDER_MAX_VND_PER_DAY` (tiền mỗi người mỗi ngày giờ Việt Nam, mặc định 100.000). Giá trị MUST là số nguyên dương chỉ gồm chữ số; giá trị sai MUST được báo cùng các biến sai khác trong một lần.

#### Scenario: Không đặt biến
- **WHEN** khởi động `api` hoặc `runner` không có ba biến trên
- **THEN** trần là 20.000đ mỗi phiên, 10 lần chạy thử, 100.000đ mỗi người mỗi ngày

#### Scenario: Giá trị sai báo gộp
- **WHEN** khởi động `runner` với `SKILL_BUILDER_MAX_VND=20.000`, `SKILL_BUILDER_MAX_TRIALS=0` và `LOG_LEVEL` sai
- **THEN** tiến trình dừng với mã thoát khác 0, thông báo nêu mỗi biến một lần và không chứa giá trị nào
