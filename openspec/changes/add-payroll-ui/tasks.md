# Tasks: add-payroll-ui (change 13b)

> Phụ thuộc: change 13 (`add-payroll-and-morning-report` ✅) và `docs/design/screens/payroll.html` (✅ PR #97). Quyết định: 0.2 #261 – #272 và các số mới chốt trên PR propose.

## 1. API: dữ liệu hiển thị và xem trước

- [ ] 1.1 `packages/db/src/payroll.ts` (D7): `PayrollWorkerRow.avatarColor`; `PayrollDepartmentRow.head { id, name } | null` và `workerCount`; verify: test tích hợp phòng có trưởng phòng Lan và 3 worker có dòng → `head.name = 'Lan'`, `workerCount = 3`; phòng chưa có trưởng phòng → `head = null`; trưởng phòng công ty B tên Lan không lẫn sang công ty A; test cũ của bảng lương vẫn xanh
- [ ] 1.2 `apps/api/src/routes/morning-report.ts`: `GET /api/me/morning-report/preview` (D6) → `{ period, empty, text, approvals[{ code }] }`; verify: test tích hợp Owner có việc chờ duyệt → có `text` và mã việc, không có dòng mới trong `morning_report_sends`, không gọi Telegram giả, không có `CostEntry` mới; 5 lần xem trước rồi gửi thử → 200; Trưởng phòng chỉ có worker phòng mình, không có credit; kỳ trống → `empty = true`, `text = null`; Nhân viên → 403 + `AuditEvent`; công ty B không lẫn vào chữ của công ty A

## 2. Web: dữ liệu, câu chữ, hàm thuần

- [ ] 2.1 `apps/web/src/i18n/payroll.vi.ts` (nối `vi.ts`): chữ của màn, tab, thẻ số, bảng, băng cảnh báo, chú thích, hộp thoại định mức, tab báo cáo sáng, các câu lỗi; verify: `t.test.ts` xanh
- [ ] 2.2 `apps/web/src/lib/payroll.ts`: kiểu dữ liệu, query (`payrollQuery`, `payrollDepartmentsQuery`, `timeEstimatesQuery`), mutation `saveWorkerEstimates`; hàm thuần `payrollMonths(now)` (tháng hiện tại giờ VN + 11 tháng trước), `estimateLabel`, `approvalRate`, `hoursSaved`, `isEmptyMonth`, `parseEstimateMinutes`, `budgetBarTone`; verify: unit test dải tháng quanh 0h giờ VN ngày 1, nhãn định mức (chỉ mặc định, 2 kỹ năng, chưa nhập), tỉ lệ khi 0 việc, 0 / 481 / 1,5 / rỗng cho số phút, ngân sách 0
- [ ] 2.3 `apps/web/src/lib/morning-report.ts`: query / mutation của tab (D5), `REPORT_MINUTES` (06:00 – 10:00 bước 30), `recipientChannel`, đọc 429 / `bot_not_allowed`; verify: unit test các nhánh của `recipientChannel` và bảng giờ

## 3. Web: tab Bảng lương tháng

- [ ] 3.1 Route `/payroll` trong `router.tsx` (`requireCompany`, `validateSearch` D1); Nhân viên → "Không tìm thấy trang"; mục **Bảng lương** trong `app-shell.tsx` theo `payroll.view` (D8)
- [ ] 3.2 `pages/payroll.tsx` + `components/payroll/header.tsx`: tiêu đề, câu phạm vi theo vai trò, chọn tháng, nút Định mức giờ công, hai tab; `components/payroll/kpis.tsx` (bốn thẻ, so với tháng trước theo D2, nhãn Ước tính); `components/payroll/budget-banner.tsx` (link hồ sơ worker)
- [ ] 3.3 `components/payroll/workers-table.tsx`: dòng worker (ảnh màu, `<bdi>` tên, trạng thái, thanh ngân sách theo `budgetLevel`, việc, tỉ lệ, giờ + nhãn định mức, link Hồ sơ), dòng Chi phí chung khi API trả, dòng tổng; bộ lọc phòng (Owner / Admin) và mức ngân sách; nhãn "Phạm vi: Phòng …" cho Trưởng phòng
- [ ] 3.4 `components/payroll/departments-table.tsx` (Owner / Admin): trưởng phòng, số worker, chi phí + tỉ trọng, phần trăm ngân sách phòng, việc, tỉ lệ, giờ, cảnh báo; dòng Chi phí chung, dòng tổng; trạng thái tháng trống và chú thích chân bảng (hệ số giá, làm tròn, ước tính)

## 4. Web: định mức và báo cáo sáng

- [ ] 4.1 `components/payroll/estimates-dialog.tsx` (D4): worker trong phạm vi, ô theo kỹ năng + mặc định kèm số việc tháng, worker không sửa được chỉ đọc, kỹ năng đã gỡ chỉ đọc; kiểm 1–480 tại ô; Lưu lần lượt, lỗi theo worker (403, `skill_not_assigned`), invalidate khi xong
- [ ] 4.2 `components/payroll/report-settings.tsx` (D5): bật / tắt, giờ, ngày, bot hoặc email, đã ghép Telegram, câu nhắc /start, phạm vi theo vai trò; Lưu cài đặt; Gửi thử ngay (tắt khi chưa lưu; câu theo `delivery`, 429, 500)
- [ ] 4.3 `components/payroll/report-preview.tsx` (D6): chữ là text node `whitespace-pre-wrap`, hàng nút không tương tác, kỳ trống, ghi chú khi kênh là email; `components/payroll/report-recipients.tsx` (Owner / Admin, không nút); bố cục hai cột ≥ 1100px

## 5. E2E và hoàn tất

- [ ] 5.1 `apps/web/e2e/payroll.spec.ts` (seed qua API / SQL, mô hình giả, Telegram giả): Owner thấy Chi phí chung và dòng tổng khớp `GET /api/payroll`; đổi tháng đổi URL và số; Admin xem theo phòng ban có trưởng phòng; lọc phòng đổi thẻ số; lọc ≥ 80%; băng cảnh báo link hồ sơ; Trưởng phòng chỉ phòng mình, không nút theo phòng ban, `?view=departments` vẫn bảng worker; Nhân viên không có mục, `/payroll` → "Không tìm thấy trang"; định mức: Trưởng phòng lưu 12 phút → giờ tiết kiệm đổi, nhập 600 → lỗi tại ô; tháng trống; báo cáo sáng: Admin tự bật + lưu + tải lại giữ giá trị, gửi thử lần 4 → câu 3 lần / giờ, xem trước tên `<b>Huy</b>` hiện nguyên văn, Owner thấy người nhận không có nút bật hộ, Trưởng phòng không thấy danh sách; 320 / 768 / 1024 / 1440 không tràn ngang; axe không có `serious` / `critical` trên bảng theo worker, theo phòng ban, hộp thoại định mức, tab báo cáo sáng
- [ ] 5.2 Chạy `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm test:int`, `pnpm e2e`, `openspec validate --all --strict` — tất cả xanh

## Workflow follow-up

- Archive change 13b sau khi merge PR apply; ROADMAP hàng 13b → ✅.
