## MODIFIED Requirements

### Requirement: Thư mục scripts
Script SHALL chỉ được nằm trong thư mục `scripts/` ở gốc và chỉ là file `.py` UTF-8. File `.py` ngoài `scripts/` hoặc file khác trong `scripts/` (kể cả `requirements.txt`) MUST bị từ chối. Gói có ít nhất một script MUST được đánh dấu "Có script" và rủi ro cao; script chỉ chạy được trong sandbox của nhà cung cấp, sau khi version qua kiểm duyệt script.

#### Scenario: Gói có script Python
- **WHEN** gói có `scripts/doi_chieu.py`
- **THEN** gói được nhận, danh sách kiểm tra cảnh báo kỹ năng sẽ ở mức rủi ro cao, script phải qua kiểm duyệt script (xem nội dung, chạy thử) trước khi worker Chính thức chạy được

#### Scenario: Script không phải Python
- **WHEN** gói có `scripts/run.sh`
- **THEN** bị từ chối với lý do script chỉ nhận `.py`

#### Scenario: Khai báo thư viện cần cài
- **WHEN** gói có `scripts/requirements.txt`
- **THEN** bị từ chối với lý do sandbox không có mạng nên không cài thêm thư viện được, chỉ dùng thư viện có sẵn
