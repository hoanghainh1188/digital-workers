# Spec Delta

## MODIFIED Requirements

### Requirement: Tool do code quyết định
Danh sách tool đưa cho mô hình SHALL được dựng trong code từ quyền của worker. Mô hình yêu cầu một tool không có trong danh sách MUST nhận lỗi và không có gì được thực hiện. Tool hành động MUST đi qua kiểm tra quy tắc duyệt trong code trước khi chạy; hành động cần duyệt kết thúc vòng lặp của `Task` ở lời gọi đó, các lời gọi tool sau nó trong cùng bước không chạy.

#### Scenario: Mô hình gọi tool không có
- **WHEN** mô hình trả lời bằng lời gọi tool `sheets_write` mà worker không được cấp
- **THEN** tool không chạy, mô hình nhận kết quả lỗi và lần gọi vẫn tính là một bước

#### Scenario: Hành động cần duyệt chưa có trong change này
- **WHEN** mô hình cố gửi email ra ngoài trong một `Task` web chat trước khi có connector email (change 10)
- **THEN** không có tool gửi email, không có gì được gửi đi và câu trả lời không được nói là đã gửi

#### Scenario: Hành động cần duyệt
- **WHEN** mô hình gọi "Gửi tin thử ra ngoài" và quy tắc duyệt khớp
- **THEN** không có gì được gửi, có `Approval` và không có lần gọi mô hình tiếp theo cho `Task` đó

#### Scenario: Hai lời gọi trong một bước
- **WHEN** một bước có lời gọi hành động cần duyệt rồi lời gọi một hành động khác
- **THEN** chỉ có một `Approval` cho lời gọi đầu, lời gọi sau không chạy

#### Scenario: Hành động không cần duyệt
- **WHEN** worker Chính thức gọi hành động không khớp quy tắc nào
- **THEN** hành động chạy, kết quả trả cho mô hình và vòng lặp tiếp tục
