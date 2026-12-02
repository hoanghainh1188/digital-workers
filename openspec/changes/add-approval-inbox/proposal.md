# Proposal: add-approval-inbox (change 7)

## Why

#010 và FR-04-04 / FR-08 đòi worker **dừng lại trước hành động rủi ro** (ghi dữ liệu, gửi ra ngoài) và chờ người có quyền duyệt; FR-02-03 đòi worker Thử việc cần duyệt **mọi** hành động — #122 hoãn luật này tới change 7. Change 9 (Google Sheets) và 10 (email) sẽ thêm tool ghi / gửi thật, nên cơ chế duyệt phải có trước, kiểm tra trong code, không dựa vào prompt.

## What Changes

- **Danh mục hành động** (trong code): mỗi tool ghi dữ liệu hoặc gửi ra ngoài khai báo loại hành động, mức rủi ro, cách hiển thị và các điều kiện khai báo được. Tool chỉ đọc (`load_skill`, `read_skill_file`, đọc connector sau này) không phải hành động; chạy script của kỹ năng cũng không (duyệt một lần khi giao kỹ năng, #191).
- **Quy tắc duyệt theo worker** (FR-08-01): mỗi quy tắc là một câu "Khi [worker] [hành động] [điều kiện] thì cần [người duyệt] duyệt." Điều kiện: luôn luôn / chỉ với bảng / ngưỡng số / người nhận ngoài công ty — tuỳ hành động. Người duyệt: người quản lý / trưởng phòng / Owner hoặc Admin / một người cụ thể. Hành động rủi ro cao luôn có một quy tắc **Bắt buộc**, không xoá được (#010). Sửa quy tắc: Owner, Admin, Trưởng phòng phòng mình; có `AuditEvent`.
- **`Approval`** (FR-04-04): khi mô hình gọi một hành động cần duyệt, runtime kiểm tra tham số, chụp lại đúng nội dung sẽ làm, tạo `Approval` (mã ngắn 4 ký tự), **dừng vòng lặp**, `Task` sang trạng thái mới **Chờ duyệt**, báo người giao việc. Không có gì được thực hiện trước khi duyệt. Không tạo `Approval` trùng khi cùng hành động, cùng tham số còn đang chờ; mô hình thấy việc đang chờ trong ngữ cảnh (#194).
- **Thử việc** (FR-02-03, thay #122): worker Nháp / Thử việc → mọi hành động cần **người quản lý** duyệt, bất kể quy tắc; câu trả lời trong chat vẫn không cần duyệt.
- **Duyệt / từ chối / sửa** (FR-08-02): cùng một luật cho Telegram (nút Đồng ý / Từ chối / Xem đủ–sửa trên web, nhắn riêng với bot của worker), thẻ duyệt trong web chat (khi người duyệt chính là người đang trò chuyện) và **hộp duyệt web** `/approvals`. Lần bấm đầu tiên thắng; nơi còn lại tự cập nhật. Quyền duyệt kiểm tra trong code lúc bấm; người không có quyền bị từ chối và ghi `AuditEvent`. Sửa chỉ trên web và chỉ khi chưa nhóm nào đồng ý (#193); gửi đúng bản đã sửa, lưu cả hai bản. Lý do từ chối không bắt buộc. Đồng ý trên Telegram có bước xác nhận `Gửi` / `Thôi` (#192).
- **Thực hiện sau khi duyệt**: runner chạy đúng nội dung đã duyệt (không gọi lại mô hình), kiểm lại trạng thái worker, rồi báo người giao việc bằng câu cố định. `Task` sang Xong / Đã huỷ.
- **Hạn duyệt** (FR-08-03): 24 giờ chưa ai bấm → nhắc lại **một lần** (Telegram nếu lần báo đầu đi Telegram, không thì email); 72 giờ → `Approval` hết hạn, `Task` Đã huỷ, báo người giao việc và người duyệt. Cố định, không chỉnh theo worker.
- **Worker ngừng làm việc khi đang chờ duyệt**: Tạm nghỉ / Nghỉ việc → `Approval` đang chờ bị huỷ, `Task` Đã huỷ, báo người giao việc.
- **Hành động thử (bản demo)**: một tool `demo_send` "Gửi tin thử ra ngoài" (rủi ro cao, không gửi gì thật) chỉ bật khi `DEMO_ACTIONS=1` và **không bao giờ** ở production, để test và kiểm tra tay khi chưa có connector (change 9, 10).
- **Giao diện**: hộp duyệt việc (`docs/design/screens/approval-inbox.html`), tab **Quy tắc duyệt** trên hồ sơ worker (`worker-profile.html?tab=rules`), thẻ duyệt trong web chat, mục "Hộp duyệt việc" (kèm số việc chờ) ở thanh bên.
- **Ma trận quyền** mục 1: thêm hàng "Sửa quy tắc duyệt của worker" (#185) — ghi vào bảng cùng code khi apply vì test ma trận đọc bảng này; hàng "Duyệt việc của worker" giữ "theo quy tắc duyệt".

## Capabilities

### New Capabilities
- `approval-rules`: danh mục hành động, quy tắc duyệt của worker (khai báo, bắt buộc, ai sửa), cách quyết định một hành động có cần duyệt và ai duyệt (kể cả Thử việc).
- `approvals`: vòng đời `Approval` — tạo, duyệt / từ chối / sửa, lần bấm đầu thắng, quyền duyệt, thực hiện sau khi duyệt, nhắc 24 giờ, huỷ 72 giờ, huỷ khi worker ngừng làm việc, giữ nội dung.
- `approval-inbox`: hộp duyệt việc trên web và cách yêu cầu duyệt tới người duyệt qua kênh chat (Telegram, thẻ web chat, email).

### Modified Capabilities
- `worker-tasks`: thêm trạng thái **Chờ duyệt**; việc chờ duyệt không giữ chỗ trong cuộc trò chuyện; Đã huỷ gồm cả bị từ chối / hết hạn duyệt.
- `worker-runtime`: tool hành động đi qua kiểm tra duyệt trong code; bỏ kịch bản "hành động cần duyệt chưa có trong change này".
- `channel-telegram`: nhận lần bấm nút (callback) trên bot của worker.
- `web-chat`: loại tin thứ tư — thẻ duyệt.

## Impact

- **DB** (migration chỉ thêm): giá trị `waiting_approval` cho `task_status`; lý do dừng `approval_rejected`, `approval_expired`; bảng `approval_rules`, `approvals`, `approval_requirements`, `approval_notifications`; cột `approval_id` (nullable) ở `task_messages`. Mọi bảng có `company_id`, RLS ENABLE + FORCE.
- **packages/core**: `approvals/` — danh mục hành động, đánh giá quy tắc (hàm thuần), quyền duyệt, câu tiếng Việt cho quy tắc.
- **packages/db**: truy vấn quy tắc / approval qua `withCompany`; dọn nội dung `Approval` sau 90 ngày (#019) trong job dọn có sẵn.
- **apps/runner**: tool hành động trong vòng lặp → `Approval`; job `approval.execute`; quét hạn mỗi phút (dùng chung job `reap`).
- **apps/api**: `GET/POST/PATCH/DELETE /api/workers/:id/approval-rules`, `GET /api/approvals`, `GET /api/approvals/:id`, `POST /api/approvals/:id/approve`, `POST /api/approvals/:id/reject`; callback Telegram trong webhook có sẵn.
- **packages/channels**: `sendApproval` / `updateApproval` cho Telegram (inline keyboard, `editMessageText`) và web (tin thẻ duyệt).
- **packages/mail**: email báo / nhắc duyệt (kèm link hộp duyệt, không kèm nội dung việc).
- **apps/web**: trang `/approvals`, tab Quy tắc duyệt, thẻ duyệt trong web chat, i18n `approvals.vi.ts`.
- **Thư viện**: không thêm.
- **Tài liệu**: 0.2 #174 – #194 trong `docs/requirements.md`; ma trận quyền mục 1; `docs/architecture.md` (Task Chờ duyệt, `sendApproval`).
- **Phạm vi**: change lớn (rules + engine + 3 nơi duyệt + 2 màn hình). Tasks chia 2 nửa độc lập (backend + Telegram / giao diện) để apply trong 2 buổi; xem câu hỏi tách change trong mô tả PR.
