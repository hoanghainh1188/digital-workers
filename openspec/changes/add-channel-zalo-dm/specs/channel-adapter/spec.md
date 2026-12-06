## ADDED Requirements

### Requirement: Khả năng của kênh Zalo
Kênh Zalo SHALL khai báo không có nhóm, không có nút bấm, không có file ở change này, và độ dài tối đa một tin 2.000 ký tự đếm theo đơn vị UTF-16 (không vượt giới hạn của Zalo dù Zalo đếm theo đơn vị nào). Tin MUST gửi dạng văn bản thường, không bật định dạng. Báo "đang làm…" MUST được lặp lại cho tới khi worker gửi câu trả lời hoặc `Task` dừng.

#### Scenario: Câu trả lời dài trên Zalo
- **WHEN** worker trả lời 4.500 ký tự gồm nhiều đoạn trên Zalo
- **THEN** người nhận nhận 3 tin, mỗi tin ≤ 2.000 ký tự, ghép lại đúng nguyên văn, không tin nào bắt đầu giữa một từ

#### Scenario: Câu trả lời có ký tự định dạng
- **WHEN** câu trả lời của worker có `**đậm**` hoặc thẻ `<b>`
- **THEN** tin Zalo hiện đúng các ký tự đó, không đổi thành chữ đậm

#### Scenario: Câu trả lời trên Zalo không ra web chat
- **WHEN** runner chạy xong một `Task` nguồn Zalo 1:1
- **THEN** câu trả lời được gửi qua bot Zalo của worker tới đúng chat đó, không xuất hiện trong web chat hay Telegram
