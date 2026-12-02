# Spec Delta

## MODIFIED Requirements

### Requirement: Trạng thái của Task
`Task` SHALL đi qua các trạng thái Đang gom → Chờ chạy → Đang chạy → (có thể Chờ duyệt) → một trạng thái kết thúc: Xong, Lỗi, Đã dừng (vượt giới hạn hoặc hết credit) hoặc Đã huỷ (worker không còn nhận việc lúc bắt đầu, việc bị từ chối, hết hạn duyệt hoặc worker ngừng làm việc khi đang chờ duyệt). Chờ duyệt chỉ đi tới Xong, Lỗi hoặc Đã huỷ. Trạng thái kết thúc MUST NOT đổi nữa.

#### Scenario: Việc chạy xong
- **WHEN** worker trả lời xong một `Task` mà không vượt giới hạn
- **THEN** `Task` ở Xong, có thời điểm bắt đầu, kết thúc, số bước và số credit đã dùng

#### Scenario: Bị huỷ vì worker tạm nghỉ trong lúc chờ
- **WHEN** worker bị cho tạm nghỉ khi `Task` của nó còn đang gom
- **THEN** `Task` sang Đã huỷ, không có lần gọi mô hình nào và người nhắn nhận câu "đang tạm nghỉ"

#### Scenario: Không đổi trạng thái kết thúc
- **WHEN** một `Task` đã Xong nhận lệnh chuyển sang Đang chạy
- **THEN** trạng thái vẫn là Xong

#### Scenario: Dừng chờ duyệt
- **WHEN** worker gọi một hành động cần duyệt trong lúc `Task` Đang chạy
- **THEN** `Task` sang Chờ duyệt, không còn lần gọi mô hình nào cho `Task` đó

#### Scenario: Bị từ chối
- **WHEN** `Approval` của một `Task` Chờ duyệt bị từ chối
- **THEN** `Task` sang Đã huỷ với lý do bị từ chối

### Requirement: Chạy theo thứ tự trong một cuộc trò chuyện
Trong một cuộc trò chuyện, `Task` SHALL chạy lần lượt theo thứ tự tạo; `Task` sau chỉ bắt đầu khi `Task` trước đã kết thúc hoặc đang Chờ duyệt. Các cuộc trò chuyện khác nhau chạy song song được.

#### Scenario: Hai việc nối tiếp
- **WHEN** người dùng gửi việc thứ hai khi việc thứ nhất của cùng cuộc trò chuyện đang chạy
- **THEN** việc thứ hai chờ, bắt đầu sau khi việc thứ nhất kết thúc, và câu trả lời hiện theo đúng thứ tự

#### Scenario: Hai người cùng lúc
- **WHEN** hai người trò chuyện với cùng một worker cùng lúc
- **THEN** hai `Task` chạy song song, mỗi câu trả lời chỉ về đúng cuộc trò chuyện của người đó

#### Scenario: Việc trước đang chờ duyệt
- **WHEN** người dùng gửi việc mới khi việc trước của cùng cuộc trò chuyện đang Chờ duyệt
- **THEN** việc mới chạy ngay, không đợi việc trước được duyệt
