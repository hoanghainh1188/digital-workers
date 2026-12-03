## MODIFIED Requirements

### Requirement: Nhật ký chỉ thêm
`AuditEvent` SHALL chỉ được thêm mới. Kết nối của ứng dụng MUST NOT sửa hoặc xoá được sự kiện đã ghi. Chỉ việc dọn hạn lưu, qua một hàm của cơ sở dữ liệu, xoá được sự kiện quá 1 năm (#046).

#### Scenario: Ứng dụng cố sửa nhật ký
- **WHEN** ứng dụng chạy lệnh `UPDATE` hoặc `DELETE` trên bảng nhật ký
- **THEN** cơ sở dữ liệu từ chối lệnh

#### Scenario: Dọn theo hạn lưu
- **WHEN** việc dọn hằng đêm chạy khi có sự kiện 366 ngày trước và 10 ngày trước
- **THEN** chỉ sự kiện 366 ngày bị xoá
