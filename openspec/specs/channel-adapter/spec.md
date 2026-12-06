# channel-adapter Specification

## Purpose
Một giao diện kênh chat chung (web chat, Telegram, Zalo) để worker runtime nhận tin đã chuẩn hoá và gửi trả lời mà không cần biết kênh cụ thể; thêm kênh mới không phải sửa runtime.

## Requirements

### Requirement: Tin vào chuẩn hoá
Mọi kênh SHALL đổi tin nhận được thành một dạng chung gồm: kênh, công ty, worker, loại cuộc chat (1:1 hay nhóm), người gửi (đã ghép tài khoản hay chưa), nội dung, tin có gửi cho worker không (1:1, được gọi tên hoặc trả lời tin của worker). Công ty và worker MUST lấy từ cấu hình kênh hoặc phiên đăng nhập, không từ nội dung tin.

#### Scenario: Tin web chat
- **WHEN** Nhân viên đã đăng nhập gửi tin cho worker qua web chat
- **THEN** tin chuẩn hoá có kênh web, loại 1:1, người gửi là thành viên đó và được đánh dấu là gửi cho worker

#### Scenario: Tin tự khai công ty khác
- **WHEN** nội dung tin hoặc dữ liệu gửi lên ghi id của công ty B
- **THEN** tin chuẩn hoá vẫn mang công ty lấy từ phiên của người gửi, không phải công ty B

### Requirement: Gửi tin tự chia theo độ dài
Mỗi kênh SHALL khai báo độ dài tối đa một tin và tự chia câu trả lời dài thành nhiều tin không vượt giới hạn đó, ưu tiên chia ở đoạn, rồi dòng, rồi câu, rồi khoảng trắng. Việc chia MUST NOT làm mất, đổi thứ tự hay cắt đôi ký tự nào.

#### Scenario: Câu trả lời dài trên kênh 2000 ký tự
- **WHEN** worker trả lời 4.500 ký tự gồm nhiều đoạn trên kênh có giới hạn 2.000 ký tự
- **THEN** người nhận nhận 3 tin, mỗi tin ≤ 2.000 ký tự, ghép lại đúng nguyên văn, không tin nào bắt đầu giữa một từ

#### Scenario: Ký tự tiếng Việt và emoji ở chỗ cắt
- **WHEN** điểm chia rơi vào giữa một emoji hoặc chữ có dấu viết bằng ký tự tổ hợp
- **THEN** ký tự đó nằm trọn trong một tin

### Requirement: Báo đang làm
Mỗi kênh SHALL có cách báo "đang làm…" cho người nhắn. Runtime MUST báo trong vòng 3 giây sau khi bắt đầu chạy một `Task` (NFR-06).

#### Scenario: Bắt đầu làm việc
- **WHEN** runner bắt đầu chạy một `Task` của web chat
- **THEN** trong vòng 3 giây người nhắn thấy worker "đang làm…"

### Requirement: Khai báo khả năng của kênh
Mỗi kênh SHALL khai báo nó có hỗ trợ nhóm, nút bấm và file hay không. Runtime MUST dựa vào khai báo này, không dựa vào tên kênh, để quyết định cách gửi.

#### Scenario: Kênh web không có nút
- **WHEN** runtime hỏi khả năng của kênh web ở change này
- **THEN** kênh web khai báo không có nhóm, không có nút, không có file

### Requirement: Kênh giả cho test
SHALL có một kênh giả cài đúng giao diện chung, ghi lại mọi tin gửi đi và mọi lần báo đang làm, để test runtime không cần kênh thật.

#### Scenario: Test runtime với kênh giả
- **WHEN** test chạy một `Task` qua kênh giả
- **THEN** test đọc được các tin worker gửi và lần báo đang làm theo đúng thứ tự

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
