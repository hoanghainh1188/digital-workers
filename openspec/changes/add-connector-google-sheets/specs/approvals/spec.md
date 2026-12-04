## MODIFIED Requirements

### Requirement: Thực hiện sau khi duyệt
Khi `Approval` đủ đồng ý, hệ thống SHALL thực hiện đúng một lần nội dung đã duyệt mà không gọi lại mô hình, kiểm lại trước khi làm rằng worker vẫn Thử việc hoặc Chính thức và, với hành động connector, worker vẫn có `WorkerGrant` đủ mức trên đúng file và kết nối còn hoạt động; rồi chuyển `Task` sang Xong và báo người giao việc bằng câu cố định. Thực hiện lỗi MUST chuyển `Task` sang Lỗi, báo người giao việc và MUST NOT tự thực hiện lại.

#### Scenario: Duyệt xong
- **WHEN** người quản lý Đồng ý `Approval` gửi tin thử
- **THEN** hành động chạy một lần, `Task` Xong, người giao việc nhận "Nguyễn Thị Lan đã đồng ý. Đã gửi …" và không có `CostEntry` mới

#### Scenario: Thực hiện lỗi
- **WHEN** hành động đã duyệt báo lỗi khi thực hiện
- **THEN** `Task` Lỗi, người giao việc nhận câu báo lỗi và hành động không được thực hiện lại

#### Scenario: Quyền bị thu hồi trước khi duyệt xong
- **WHEN** `Approval` ghi Sheets được đồng ý sau khi Admin hạ quyền của worker trên file đó xuống `read`
- **THEN** không có gì được ghi, `Approval` Lỗi, `Task` Lỗi với lý do lỗi quyền và người giao việc nhận câu báo lỗi quyền

#### Scenario: Kết nối bị gỡ trước khi duyệt xong
- **WHEN** `Approval` ghi Sheets được đồng ý sau khi Owner gỡ kết nối Google Sheets
- **THEN** không có gì được ghi và `Task` Lỗi với lý do lỗi quyền
