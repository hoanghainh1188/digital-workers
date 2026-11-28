# Spec Delta

## ADDED Requirements

### Requirement: Gửi qua kênh của cuộc trò chuyện
Runtime SHALL gửi câu trả lời, câu báo và "đang làm…" qua đúng kênh của cuộc trò chuyện đã nhận tin (web, Telegram 1:1 hay nhóm Telegram), chọn theo loại kênh lưu ở cuộc trò chuyện, không theo nội dung tin hay câu trả lời của mô hình.

#### Scenario: Tin tới từ Telegram
- **WHEN** runner chạy xong một `Task` có nguồn Telegram 1:1
- **THEN** câu trả lời được gửi qua bot Telegram của worker tới đúng chat đó, không xuất hiện trong web chat

#### Scenario: Cuộc trò chuyện của công ty khác
- **WHEN** runner gửi câu trả lời cho `Task` của công ty A
- **THEN** kênh được tra trong công ty A, không dùng bot hay chat của công ty B

### Requirement: Khả năng của kênh Telegram
Kênh Telegram SHALL khai báo có nhóm, có nút bấm, chưa có file ở change này, và độ dài tối đa một tin 4.096 ký tự. Báo "đang làm…" MUST được lặp lại cho tới khi worker gửi câu trả lời hoặc `Task` dừng, vì Telegram chỉ giữ trạng thái này vài giây.

#### Scenario: Câu trả lời dài trên Telegram
- **WHEN** worker trả lời 9.000 ký tự trên Telegram
- **THEN** người nhận nhận 3 tin, mỗi tin ≤ 4.096 ký tự, ghép lại đúng nguyên văn

#### Scenario: Task chạy lâu
- **WHEN** một `Task` Telegram chạy 20 giây
- **THEN** người nhắn thấy "đang làm…" trong suốt thời gian đó
