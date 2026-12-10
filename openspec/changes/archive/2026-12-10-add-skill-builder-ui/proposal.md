# Proposal

## Why

Change 14 (`add-skill-builder-vi`) đã có API, job và WebSocket cho trình tạo kỹ năng, nhưng chưa có màn hình (0.2 #277). Người dùng hiện chỉ tạo kỹ năng bằng mẫu, `.zip` hoặc sửa tay `SKILL.md`; tab "Kể quy trình bằng tiếng Việt" trong thư viện vẫn mang nhãn "CHANGE 14". FR-12 cần màn kể quy trình → hỏi lại → bản nháp → chạy thử → lưu theo `docs/design/screens/skill-builder.html`.

## What Changes

- Trang mới **Tạo kỹ năng bằng trò chuyện** (`/skills/builder`) và **Sửa bằng trò chuyện** (`/skills/$id/builder`), theo bản vẽ: màn Bắt đầu (đoạn kể, gợi ý, file đi kèm, ước lượng chi phí), khung trò chuyện + khung bản nháp (danh sách 5 mục đủ / thiếu, `SKILL.md`, kiểm tra gói, sửa tay), tab Chạy thử (bộ dữ liệu giả, kết quả từng bước), chi phí phiên, trang Đã lưu.
- Cập nhật thời gian thực: đăng ký `builder:<sessionId>` qua WebSocket của web chat, tải lại phiên sau mỗi frame; mất kết nối thì kết nối lại và hỏi lại phiên định kỳ khi trợ lý đang làm.
- Vào trang không tự mở phiên: bấm Bắt đầu / Bắt đầu sửa mới mở, kèm câu báo phiên dở (nếu có) sẽ bị bỏ.
- Rời trang khi phiên chưa lưu thì hỏi trước (0.2 #281); phiên hết hạn sau 2 giờ, hoặc bị kết thúc vì mở trình tạo ở tab / máy khác, thì báo đúng lý do và vẫn cho sao chép bản nháp cuối.
- Hiện chi phí (đã dùng / trần, số lần chạy thử, còn lại hôm nay) và mọi lỗi trần, hạn mức ngày, hết credit bằng câu đã có trong `skill-builder.vi.ts`.
- Đường vào: tab "Kể quy trình bằng tiếng Việt" của thư viện (bỏ nhãn "CHANGE 14") và nút "Sửa bằng trò chuyện" ở chi tiết kỹ năng.
- Gửi duyệt bị 422 `missing_sections` ở màn sửa kỹ năng: chỉ đúng mục và chọn đúng dấu `[CẦN BỔ SUNG` trong ô `SKILL.md`.
- API phiên sửa trả thêm số version gốc và thay đổi theo dòng so với bản gốc, để màn "Sửa kỹ năng có sẵn" hiện "Thay đổi so với v3 +3 −2" như bản vẽ; mọi phiên trả thêm thời điểm hết hạn.
- Một số chi tiết của bản vẽ không làm vì API không có dữ liệu (ghi chú thay đổi gợi ý, người tạo của kỹ năng trùng tên, đường dẫn file trong bước chạy thử); Harry đã chốt ở 0.2 #308.

## Capabilities

### New Capabilities
- `skill-builder-screen`: màn Trình tạo kỹ năng trên web — các trạng thái, cập nhật thời gian thực, rời trang, hết hạn phiên, chi phí, chạy thử, lưu, đường vào, và chỉ chỗ `[CẦN BỔ SUNG` khi gửi duyệt.

### Modified Capabilities
- `skill-builder`: thêm requirement phiên sửa trả version gốc và thay đổi theo dòng so với bản gốc, và requirement thời điểm hết hạn của phiên.

## Impact

- `apps/web`: route và trang mới, thành phần trình tạo, bộ điều khiển WebSocket cho phiên, `i18n/skill-builder.vi.ts` thêm chuỗi màn hình, sửa `pages/skills.tsx` (tab), `pages/skill-detail.tsx` (nút), `pages/skill-editor.tsx` (chỉ dấu thiếu).
- `apps/api`: `skill-builder/service.ts` thêm `base`, `diff` vào trạng thái phiên sửa và `expiresAt` vào mọi phiên (dùng lại `reviews/line-diff.ts`). Không thêm route, bảng hay migration.
- `apps/api/test/e2e-server.ts`: mô hình giả có kịch bản cho trình tạo (hỏi lại, bản nháp, dữ liệu giả, chạy thử).
- Không thêm thư viện.
