## Context

Xem proposal.md (Why). Hiện trạng liên quan:

- **API của change 15** (đã chạy): `GET /api/reviews/:id` có `script: ScriptSection | null` (`required`, `files[]` kèm `viewedByMe`, `trialRuns[]` kèm `status`, `errorCode`, `durationMs`, `chargeMicroVnd`, `logTail`, `countsNow`, `outputs[]`, `trialFiles[]`, `trialsLeft`). `GET /api/reviews/:id/scripts` (danh sách), `GET /api/reviews/:id/scripts/*` (nội dung + cờ theo dòng + diff; Owner / Admin gọi thì ghi `review_script_views`). `PUT|DELETE /api/reviews/:id/trial-files/:filename` (thân thô), `POST /api/reviews/:id/trial-runs` (202 + id), `POST …/trial-runs/:runId/stop`. Mã lỗi: 409 `review_changed` / `sandbox_unavailable` / `trial_limit` / `trial_running` / `not_pending` / `no_script_conditions` / `not_running`; 402 `insufficient_credit`; 422 `bad_trial_file` / `trial_files_too_large` / `script_not_found` / `trial_file_not_found` / `request_too_long`. Duyệt thiếu điều kiện trả `missing` có `scripts_viewed` / `trial_run` và `unviewedScripts`.
- `GET /api/skill-runs/:id/files/:fileId` + trang `/files/<run>/<file>` (change 15) đã tải được file ra, kể cả của chạy thử (người xem được `Review`).
- **Web** (change 11b `add-review-ui`): `pages/reviews.tsx`, `components/reviews/{detail,decide,queue,…}.tsx`, khối điều kiện duyệt đầy đủ ba điều, xử lý 409 `review_changed`. Chưa có gì về script.
- **Hồ sơ worker** có sẵn tab giữ chỗ `profile.tab.tasks` ("Việc đã làm", tag "sắp có"). #127: người quản lý xem log việc không nội dung ở tab này. #244: chưa có tab nên thẻ cảnh báo không có link "Xem việc".
- **Chưa có API nào về `Task`** cho web. `tasks` chỉ có số liệu (trạng thái, `stop_reason`, bước, `charge_vnd`, thời điểm, `source`, `requested_by_member_id`, `skill_id`); `skill_runs` có `task_id`.
- **e2e server** (`apps/api/test/e2e-server.ts`) chạy job `Task`, lịch, duyệt trong tiến trình với mô hình giả; chưa chạy job `skill-script.trial`, chưa có sandbox giả.
- Bản vẽ `review-script.html` chia chi tiết thành tab **Phát hiện · Script · Chạy thử · Nhật ký**; khối chạy thử gồm "Đầu vào chỉ file giả" và "Kết quả"; Trưởng phòng / người gửi thấy câu "Chỉ Owner / Admin chạy thử. Bạn xem được kết quả.".

## Goals / Non-Goals

**Goals:**
- Owner / Admin duyệt được kỹ năng có script hoàn toàn trên web, đúng #295 / #296; mọi điều kiện vẫn do API kiểm, web chỉ phản chiếu.
- Không thêm thư viện, không đổi schema, không thêm kênh realtime.
- Người quản lý thấy `SkillRun` của worker thật mà không thấy nội dung tin.

**Non-Goals:**
- Trang chi tiết việc riêng (`/tasks/$id`), lọc / tìm trong log việc, xuất log.
- Tải về / xem nội dung file giả (chỉ tên, cỡ).
- Bảng markdown trong web chat (D8).
- Link "Xem việc" trên thẻ cảnh báo (#244) — làm được sau khi có tab, nhưng không trong change này.

## Decisions

### D1. Theo dõi lần chạy thử: hỏi lại định kỳ, không WebSocket

Khi `script.trialRuns` có lần `running`, query chi tiết `Review` đặt `refetchInterval` 2 giây (TanStack Query); không có lần nào chạy thì tắt. `refetchIntervalInBackground: false` — tab ẩn thì ngừng hỏi, hiện lại thì hỏi ngay (`refetchOnWindowFocus`). Đồng hồ "0:42 / 2:00" tính ở trình duyệt từ `startedAt` (không cần hỏi máy chủ mỗi giây), dừng khi lần chạy kết thúc.

**Rời trang**: lần chạy chạy tiếp trên máy chủ (job runner), không dừng, không hỏi trước khi rời trang (không có gì mất). Mở lại trang thấy đúng trạng thái; Dừng vẫn dùng được từ bất kỳ Owner / Admin nào. Người khác cùng mở trang thấy cùng lần chạy qua cùng cách hỏi lại.

Đã cân nhắc:
- (a) Đẩy qua WebSocket (`@fastify/websocket` đã có cho web chat). Bỏ: cần kênh mới có xác thực + RLS theo `Review`, runner phải phát sự kiện qua `LISTEN/NOTIFY`; lần chạy tối đa 120 giây, chạy thử hiếm, hỏi 2 giây ≈ 60 yêu cầu nhẹ mỗi lần chạy. Không đáng.
- (b) Long-poll một route riêng. Bỏ: thêm route mà lợi không hơn (a) hay hỏi lại.

Hỏi lại `GET /api/reviews/:id` **không** ghi dấu đã xem script (chỉ route nội dung script ghi). Route này có ghi dấu "đã mở chi tiết" (`recordReviewView`), nhưng ghi lặp lại vô hại (`ON CONFLICT DO NOTHING`), nên hỏi liên tục vẫn an toàn và không đổi dữ liệu.

Chỉ hỏi lại khi trang đã biết có lần đang chạy: lần chạy do người khác bắt đầu thì trang thấy khi nạp lại / quay lại tab (`refetchOnWindowFocus`). Chấp nhận được vì mỗi `Review` một lần chạy một lúc và nút Chạy thử của mình gặp 409 `trial_running` thì nạp lại ngay (D3).

### D2. Bố cục trang chi tiết có script

Theo bản vẽ: chi tiết `Review` có `script` thì có hàng tab **Phát hiện · Script (n / m đã xem) · Chạy thử (tóm tắt) · Nhật ký**, giữ tab trong URL (`?tab=`), như cách hồ sơ worker giữ tab. `Review` không có script giữ nguyên bố cục cũ (không có hàng tab).

- **Script**: cột trái danh sách file `scripts/` (chấm xanh = chưa xem, ✓ = đã xem); cột phải trình xem. Ở ≤ 720 px danh sách thành hàng cuộn ngang trên trình xem. Mở file = `GET …/scripts/<path>` rồi `invalidate` chi tiết để dấu đã xem cập nhật. Dòng có cờ tô màu theo mức + câu phát hiện ngay dưới dòng (lấy câu từ `RULE_TEXTS` như phát hiện khác). Công tắc "Chỉ dòng đổi" khi có diff; đoạn không đổi gộp "… N dòng không đổi …". Mọi chữ vào DOM bằng text node (React mặc định), không `dangerouslySetInnerHTML`; tô màu cú pháp **không làm** (không thêm thư viện, ít giá trị cho việc duyệt).
- **Chạy thử**: hai khối như bản vẽ — "Đầu vào chỉ file giả" (yêu cầu — **không bắt buộc**, API nhận rỗng — file giả; tải lại cùng tên thì thay file cũ như API làm; cảnh báo nước ngoài, 3 ô giới hạn 120 giây / 10 MB / 20 MB, nút Chạy thử, số lần còn lại) và "Kết quả" (lần mới nhất mở sẵn, các lần trước gọn trong bảng "Các lần chạy thử", bấm để mở).
- **Khối điều kiện duyệt đầy đủ** (đã có ba điều) thêm hai dòng: "Đã mở mọi file script (còn k)" và "Có lần chạy thử Xong ở lần quét này". Mỗi dòng chưa đủ là nút nhảy tới tab tương ứng.

### D3. Hiện lỗi và giới hạn

Một bảng ánh xạ mã → khoá i18n (`reviews.trial.error.<code>`), dùng chung cho tải file giả, chạy thử, dừng. Mã lạ → câu chung "Chưa làm được, hãy thử lại." Không bao giờ hiện mã thô.

| Tình huống | Cách hiện |
|---|---|
| 409 `review_changed` (khi chạy thử hoặc duyệt) | câu "Kiểm duyệt đã được quét lại…" như hiện có, nạp lại chi tiết, bỏ ô đã đọc; file script hiện chưa xem và lần chạy cũ "Lần quét cũ — không tính" vì API tính theo `scanRevision` mới |
| `sandbox_unavailable` | biết trước nhờ cờ `trialAvailable` (D5): khối chạy thử tắt sẵn kèm câu "Chỉ mô hình của Anthropic chạy được script. Hãy nhờ quản trị platform đổi mô hình."; nếu vẫn gặp 409 (đổi cấu hình giữa chừng) thì hiện cùng câu |
| hết lượt (`trialsLeft = 0` / `trial_limit`) | nút tắt sẵn + "Đã chạy thử tối đa 10 lần cho kiểm duyệt này." |
| `trial_running` | nút tắt khi có lần `running`; gặp 409 (hai người bấm cùng lúc) thì báo "Đang có một lần chạy thử. Chờ xong hoặc bấm Dừng." và nạp lại |
| 402 `insufficient_credit` | "Công ty đã hết credit." + link Nạp credit (`/credit`) |
| `bad_trial_file` / `trial_files_too_large` | báo ngay ở khối file giả. Web chỉ kiểm trước `.py`, số file (5) và tổng cỡ (10 MB) từ hằng số của `@dw/core`; loại file khác để API quyết (luật loại file nằm ở `packages/skills` / bộ quét, chép sang web dễ lệch) |
| `request_too_long` | ô yêu cầu đếm ký tự, vượt 2.000 thì tắt nút |
| `script_not_found` / `trial_file_not_found` / `not_pending` / `no_script_conditions` | câu tương ứng + nạp lại chi tiết |
| Dừng gặp `not_running` | lần chạy vừa xong trước khi dừng: im lặng nạp lại |

Kết quả lần chạy (không phải lỗi API) dịch theo `status` + `errorCode`:
- `succeeded` → "Xong"; kèm `errorCode = 'execution_time_exceeded'` → "Xong · script chạy quá giới hạn của sandbox"; `tool_error` → "Xong · script báo lỗi (xem log)". Vẫn tính là Xong cho điều kiện duyệt (đúng `countsNow` của API); người duyệt đọc log mà quyết.
- `timed_out` → "Quá thời gian (120 giây)"; `stopped` → "Đã dừng"; `output_too_large` → "File ra quá 20 MB nên không lưu"; `failed` + `interrupted` → "Bị gián đoạn (máy chủ khởi động lại). Hãy chạy lại."; `failed` khác → "Lỗi khi chạy".
- Mọi trạng thái kết thúc hiện tiền đã dùng.
- File ra có `purged: true` (đã xoá khi `Review` được quyết, D11 change 15; hoặc quá 90 ngày) → hiện tên + "Đã xoá khi kiểm duyệt được quyết" (chạy thử) / "Đã xoá sau 90 ngày" (việc thật), không có link.
- **Một hàm dịch** `status` + `errorCode` → câu, dùng chung cho kết quả chạy thử và tab Việc đã làm (D6), để hai màn gọi trạng thái giống nhau.

Sau `POST …/trial-runs` (202) web **nạp lại chi tiết ngay** (`invalidate`): lần chạy mới hiện `running`, nên hỏi lại 2 giây (D1) bắt đầu luôn, không đợi lần nạp sau.

Tiền: `chargeMicroVnd` (chuỗi BigInt) đổi sang đồng bằng hàm mới `microVndToVnd` trong `lib/money.ts`: `BigInt(chuỗi) / 1_000_000n`, **làm tròn xuống** như `floorVnd` của `packages/billing` và bảng lương (`packages/db/src/payroll.ts`), rồi `formatVnd`. Không dùng số thực cho tiền.

### D4. Người chỉ xem: ẩn, không khoá

Trưởng phòng và người gửi: **ẩn** nút tải / xoá file giả, ô yêu cầu, chọn file, Chạy thử, Dừng, ô đã đọc, Duyệt / Từ chối / Quét lại (giữ cách của requirement "Người chỉ xem kiểm duyệt" hiện có — ẩn, không hiện nút tắt), thay bằng câu "Chỉ Owner / Admin chạy thử. Bạn xem được kết quả.". Họ vẫn thấy: script + cờ + diff, file giả (tên, cỡ, nhãn GIẢ), các lần chạy, log, link tải file ra (API cho phép người xem được `Review`).

Lý do ẩn thay vì khoá: nút khoá gợi ý "làm gì đó thì mở" — với họ không có cách nào mở; bản vẽ cũng chỉ có câu giải thích. Quyết định hiện / ẩn dựa trên vai trò trong phiên (như các nút quyết hiện có); API vẫn trả 403 + `AuditEvent` nếu gọi thẳng.

### D5. Thêm cờ `trialAvailable` vào `ScriptSection`

`trialAvailable = deps.workerModel.provider === 'anthropic'` (cùng điều kiện route chạy thử dùng). Không nêu tên mô hình hay nhà cung cấp ra web. Đã cân nhắc chỉ dựa vào 409: bỏ, vì người duyệt đã tải file giả, viết yêu cầu rồi mới biết không chạy được.

### D6. `SkillRun` của việc thật: tab "Việc đã làm" trong hồ sơ worker

Bản vẽ ghi "chi tiết việc (dòng thời gian của `Task`) … Không thêm màn mới", nhưng chưa có màn chi tiết việc nào. Chọn: **bật tab "Việc đã làm" có sẵn trong hồ sơ worker**, mỗi việc là một dòng mở / đóng được (disclosure), mở ra thấy các `SkillRun` của việc. Đây chính là log việc #127 hứa cho "change sau".

- **API** `GET /api/workers/:id/tasks?cursor=` (đi qua helper đặt `app.company_id`):
  - quyền: Owner / Admin mọi worker; Trưởng phòng worker phòng mình; còn lại 403 + `AuditEvent` (Nhân viên, Trưởng phòng phòng khác); worker công ty khác 404 (như các route hồ sơ worker);
  - mỗi trang 20 việc, sắp `created_at DESC, id DESC`, con trỏ là `(created_at, id)` mã hoá; chỉ việc đã ra khỏi `collecting`;
  - mỗi việc: `id`, `source`, `status`, `stopReason`, `createdAt`, `startedAt`, `finishedAt`, `steps`, `chargeVnd`, `requestedBy { id, name } | null`, `skill { id, name } | null`, `scriptRuns[]`;
  - mỗi lần chạy: `id`, `script`, `skillName`, `status`, `errorCode`, `durationMs`, `chargeMicroVnd`, `files[]` (`id`, `direction`, `filename`, `size`, `purged`). **Không** trả `log_tail` (có thể chứa dữ liệu khách mà script in ra — đây là log việc không nội dung) và không trả yêu cầu gửi vào script.
  - một truy vấn việc + một truy vấn `skill_runs` theo danh sách `task_id` + một truy vấn file, không N+1.
- **Web**: tab tải trang đầu khi mở, nút "Xem thêm" cho trang sau (không cuộn vô hạn, để bàn phím dùng được). Dòng việc: thời điểm, nguồn, người giao / "Theo lịch", trạng thái + lý do (dùng lại câu lý do dừng của web chat nếu có), thời gian chạy, tiền. Dòng có script có biểu tượng + số lần chạy. Link tải file ra trỏ tới `/files/<run>/<file>` (trang change 15, tự xử lý đăng nhập / hết hạn / không quyền).
- Nhân viên không thấy tab (tab không render). Tag "sắp có" của tab bị bỏ.

Đã cân nhắc:
- (a) Trang mới `/tasks/$id`. Bỏ: trái với "không thêm màn mới", cần thêm điều hướng mà chỉ để xem vài dòng.
- (b) Chỉ hiện lần chạy trong web chat (thẻ file dưới tin trả lời). Bỏ: việc từ Telegram / Zalo / lịch không có chỗ hiện, người quản lý không đọc được web chat của người khác (#127).
- (c) Tách tab sang một change riêng (số 15c đã dùng cho bảng markdown, #119). Không chọn vì phần API + tab nhỏ (không schema mới) và khép được #298; nếu apply thấy quá 2 buổi thì nửa 2 (D9) tách được nguyên khối.

**Vẽ thêm**: thêm trạng thái tab "Việc đã làm" vào `docs/design/screens/worker-profile.html` (một việc mở có 2 lần chạy script, một việc lỗi, trạng thái trống, 320 px) làm bước đầu của nửa 2, Harry xem trước khi code tab.

### D7. e2e với sandbox giả

`e2e-server.ts` đã cho mô hình giả mang `provider: 'anthropic'` (không gọi mạng), nên route chạy thử qua được kiểm `sandbox_unavailable`. Thêm: `fakeSandbox` từ `@dw/llm/testing` với kịch bản theo tên script: `scripts/tao_phieu.py` xong sau ~1 giây với `phieu-DH-1042.pdf`; `scripts/cham.py` chạy tới khi bị huỷ (để thử Dừng). Job `skill-script.trial` chạy trong tiến trình sau khi giao dịch đã commit (như job `Task`), hỏi `stop_requested` như runner. Một route test-only `POST /__e2e/tasks-with-script-run` ghi một `Task` + `SkillRun` + file ra như runner làm (như `/__e2e/worker-alerts`), để test tab Việc đã làm không phải dựng cả vòng lặp worker.

### D8. Bảng markdown trong web chat: để sau

Không làm trong change này: khác phạm vi (hiển thị tin chat, không phải script), cần chốt luật an toàn hiển thị markdown (spec `web-chat` "Hiển thị ba loại tin và an toàn nội dung") và có thể kéo theo Telegram / Zalo. Làm ở change 15c (issue #119), sau 15b (Harry chốt trên PR #118).

### D9. Hai nửa khi apply

- **Nửa 1** (PR 1): `trialAvailable`, phần script của màn kiểm duyệt, e2e chạy thử + sandbox giả, ảnh chụp, axe.
- **Nửa 2** (PR 2): vẽ tab, API log việc + test tích hợp, tab Việc đã làm, e2e tab.

## Risks / Trade-offs

- **[Hỏi lại 2 giây khi nhiều người cùng mở trang]** → chỉ hỏi khi có lần chạy và tab đang hiện; lần chạy ≤ 120 giây; mỗi `Review` một lần chạy một lúc. Tải không đáng kể.
- **[Web và API lệch về điều kiện duyệt]** → web tính năm điều từ chính dữ liệu API (`viewedByMe`, `countsNow`) và vẫn đọc `missing` từ 422 của duyệt; API là nơi quyết.
- **[Script dài làm trình xem chậm]** → file trong `scripts/` đã bị giới hạn cỡ bởi luật gói kỹ năng; trình xem không tô cú pháp, chỉ render dòng.
- **[Log việc lộ dữ liệu khách]** → không trả `log_tail`, yêu cầu hay nội dung file; tên file ra vẫn hiện (do script đặt, có thể chứa mã đơn). Chấp nhận: người xem được log việc cũng tải được file đó (#293).
- **[Tab Việc đã làm làm change quá 2 buổi]** → tách nửa 2 thành change riêng (D6c).

## Migration Plan

Không có migration DB. Deploy bình thường; rollback về bản trước chỉ mất màn mới (API change 15 vẫn chạy). Cờ `trialAvailable` chỉ thêm trường vào JSON.

## Open Questions

Không còn câu hỏi chặn. Các quyết định đã ghi ở 0.2 #299 – #303 (Harry chốt trên PR #118).
