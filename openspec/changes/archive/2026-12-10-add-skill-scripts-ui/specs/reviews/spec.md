## MODIFIED Requirements

### Requirement: Dữ liệu script trong Review
Chi tiết `Review` có điều kiện script SHALL có thêm: danh sách file `scripts/` (đường dẫn, số dòng, cỡ, người xem đã xem chưa), các lần chạy thử (người chạy, lúc chạy, kết quả, thời gian, tiền, file ra, có tính cho lần quét hiện tại không), file giả hiện có, số lần chạy thử còn lại, và cờ chạy thử dùng được (mô hình chạy thử chạy được sandbox hay không). Các dữ liệu này MUST chỉ lấy từ dữ liệu của công ty người gọi.

#### Scenario: Chi tiết Review có script
- **WHEN** Admin đã xem 2 trong 3 file script và đã chạy thử 2 lần (một lần quá thời gian, một lần Xong), rồi mở chi tiết
- **THEN** chi tiết có 3 file script (2 file đã xem), 2 lần chạy thử kèm kết quả và tiền, và còn 8 lần chạy thử

#### Scenario: Lần chạy thử của công ty khác
- **WHEN** Admin công ty A mở chi tiết `Review` có script của công ty mình
- **THEN** danh sách file, lần chạy thử và file giả không có mục nào của công ty B

#### Scenario: Mô hình chạy thử không chạy được sandbox
- **WHEN** `WORKER_MODEL` không phải của Anthropic và Admin mở chi tiết `Review` có script
- **THEN** chi tiết ghi chạy thử không dùng được, và gọi chạy thử vẫn nhận 409 `sandbox_unavailable`
