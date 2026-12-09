## MODIFIED Requirements

### Requirement: Tool do code quyết định
Danh sách tool đưa cho mô hình SHALL được dựng trong code từ quyền của worker: tool connector theo `WorkerGrant`, và tool `run_skill_script` theo luật của `skill-scripts`. Mô hình gọi tool không có trong danh sách MUST nhận lỗi, và không có gì được thực hiện; riêng tool connector vượt quyền thì `Task` dừng với lỗi quyền (worker-grants). Tool hành động MUST đi qua kiểm tra quy tắc duyệt trong code trước khi chạy; hành động cần duyệt kết thúc vòng lặp ở lời gọi đó, lời gọi sau trong cùng bước không chạy.

#### Scenario: Mô hình gọi tool không có
- **WHEN** mô hình trả lời bằng lời gọi tool `xoa_du_lieu` không có trong khai báo nào
- **THEN** tool không chạy, mô hình nhận kết quả lỗi và lần gọi vẫn tính là một bước

#### Scenario: Mô hình gọi tool connector không được cấp
- **WHEN** worker chỉ có `read` trên mọi file và mô hình gọi `sheets_update_cells`
- **THEN** không có gì được ghi, `Task` Lỗi với lý do lỗi quyền và không có lần gọi mô hình tiếp theo

#### Scenario: Tool theo quyền
- **WHEN** worker có `read` trên một file và `draft` trên một file khác
- **THEN** mô hình được đưa `sheets_list_files`, `sheets_read_range` và hai tool ghi nháp, không có `sheets_append_rows` hay `sheets_update_cells`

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

#### Scenario: Worker không có kỹ năng có script
- **WHEN** worker chỉ có kỹ năng không script và mô hình gọi `run_skill_script`
- **THEN** không có lần chạy nào, mô hình nhận kết quả lỗi, và lần gọi vẫn tính là một bước

#### Scenario: Worker có kỹ năng script đã kiểm duyệt
- **WHEN** worker Chính thức dùng mô hình Anthropic và có kỹ năng có script ở version đã kiểm duyệt script
- **THEN** mô hình được đưa `run_skill_script`
