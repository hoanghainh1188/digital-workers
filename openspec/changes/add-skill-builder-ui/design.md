# Design

## Context

Xem proposal.md (Why). Hiện trạng liên quan:

- **API của change 14** (`apps/api/src/routes/skill-builder.ts`, `apps/api/src/skill-builder/service.ts`): mở phiên tạo mới / sửa, file đi kèm (thân thô), `start`, `messages` (có `clientMessageId`), `write-now`, sửa tay `PUT …/draft {skillMd, revision}`, dữ liệu giả (thêm / sửa / xoá / `test-data/generate`), `trials {testDataId}`, `save {revision}`, `DELETE` bỏ phiên. `GET …/:id` trả `sessionView`: `skillMd`, `revision`, `started`, `busy`, `questionRound`, `writeNow`, `transcript`, `assistant {understood, questions, error}`, `testData`, `trials` (theo id bộ dữ liệu: `steps {tool, simulated, ms}`, `answer`, `stopReason`, `chargeVnd`, `notes`), `files`, `checks` (`checks`, `name {taken, takenTitle, suggestion}`, `missing {count, sections}`, `fileCount`, `totalBytes`, `suggestedRisk`), `cost {spentVnd, maxVnd, trialCount, maxTrials, todayLeftVnd}`.
- **WebSocket** (`apps/api/src/routes/chat-ws.ts`): client gửi `subscribe` với `conversationId = builder:<sessionId>`; hub chỉ nhận người của phiên, đáp `subscribed`, rồi đẩy frame `{type: 'builder', …}` sau mỗi việc runner làm xong (D4 của change 14). Frame chỉ mang id; nội dung đọc lại bằng `GET`.
- **Web**: `lib/chat-socket.ts` là bộ điều khiển WebSocket của web chat (kết nối lại có backoff, ping 30 s, đọc bù khi `subscribed`), gắn với một cuộc trò chuyện. `i18n/skill-builder.vi.ts` đã có mọi mã lỗi API (`error.*`) và lỗi / lý do dừng runner lưu trong phiên (`builder.error.*`, `builder.stop.*`). `lib/form-errors.ts` đã đọc `details` của 422 `missing_sections`, nhưng màn sửa kỹ năng (`pages/skill-editor.tsx`) mới hiện một câu chung. Thư viện (`pages/skills.tsx`) có tab "Kể quy trình" bị tắt với nhãn "CHANGE 14".
- **Khoảng trống so với bản vẽ:** `sessionView` không có version gốc hay thay đổi theo dòng của phiên sửa (bản vẽ có "Thay đổi so với v3 +3 −2"). API kiểm duyệt đã có `apps/api/src/reviews/line-diff.ts`.
- **e2e**: `apps/api/test/e2e-server.ts` dùng `createRecordingSkillBuilderQueue()`, tức job lượt / chạy thử chỉ được ghi lại, không chạy.

## Goals / Non-Goals

**Goals:**
- Làm đủ 8 trạng thái của bản vẽ (Bắt đầu, Hỏi lại, Bản nháp xong, Chạy thử, Đã lưu, Tên trùng, Chạm trần, Sửa kỹ năng có sẵn) bằng API có sẵn, chỉ thêm `base` + `diff` cho phiên sửa và `expiresAt` cho mọi phiên.
- Không mất bản nháp vì sơ ý: hỏi trước khi rời trang, giữ bản nháp cuối khi phiên hết hạn hoặc bị kết thúc ở tab khác.
- e2e đi hết luồng với mô hình giả, ảnh chụp 4 độ rộng, axe.

**Non-Goals:**
- Mở lại phiên dở sau khi tải lại trang (0.2 #281).
- Ghi chú thay đổi gợi ý, người tạo / ngày của kỹ năng trùng tên, đường dẫn file trong bước chạy thử: API không có (D8).
- Đổi API, bảng hay job của change 14 ngoài D2.

## Decisions

### D1. Route và đường vào

- `/skills/builder`: phiên tạo mới. `/skills/$id/builder`: phiên sửa kỹ năng `$id`.
- Tab "Kể quy trình bằng tiếng Việt" của thư viện thành link tới `/skills/builder`, bỏ nhãn "CHANGE 14" (`skills.tab.storySoon`).
- Chi tiết kỹ năng: nút "Sửa bằng trò chuyện" cạnh "Sửa", hiện khi kỹ năng chưa lưu trữ, cùng điều kiện với nút "Sửa" hiện nay (mọi vai trò được tạo / sửa bản nháp theo ma trận quyền).
- **Trang sửa không mở phiên khi vào** (review PR #123): trang đọc kỹ năng bằng `GET /api/skills/:id` (404 → "Không tìm thấy kỹ năng", công ty khác hoặc id sai), hiện tên, version gốc sẽ dùng và nút **Bắt đầu sửa**. Bấm nút mới gửi `POST …/sessions {skillId}`; 409 / 402 → câu lỗi tương ứng. Chưa bấm thì chưa có phiên và chưa chặn rời trang (D4).
- Cả màn Bắt đầu của luồng tạo mới và màn trước "Bắt đầu sửa" có câu "Nếu đang có phiên trình tạo dở, phiên đó sẽ bị bỏ.", vì mỗi người chỉ có một phiên (0.2 #281).

Phương án đã cân nhắc: một route chung với `?skillId=`. Bỏ vì breadcrumb, tiêu đề và đường quay lại của hai luồng khác nhau, và `$id` theo đúng mẫu `/skills/$id/edit`.

### D2. API: version gốc, thay đổi theo dòng, thời điểm hết hạn

`sessionView` của phiên sửa thêm:

```ts
base: { number: number; status: SkillVersionStatus } | null   // null với phiên tạo mới
diff: { added: number; removed: number; lines: { op: 'same' | 'add' | 'del'; text: string; line: number | null }[] } | null
```

Mọi phiên (tạo mới và sửa) thêm `expiresAt` (ISO) = `lastActiveAt` + 2 giờ (review PR #123). Máy chủ cập nhật `lastActiveAt` khi nhận lệnh, khi runner ghi kết quả và khi xong lượt, nên web nhắc theo mốc này thay vì tự tính (D5).

`diff = lineDiff(SKILL.md của base_version_id, session.skillMd)`, dùng lại `apps/api/src/reviews/line-diff.ts`. Diff tính ở máy chủ, nên web không cần hàm diff thứ hai và không phải tải `SKILL.md` của bản gốc riêng. `SKILL.md` ≤ 200 KB, dưới giới hạn ô của `lineDiff`; quá giới hạn thì `lineDiff` đã có cách xử lý của nó. Đọc qua cùng helper công ty và kiểm người của phiên như mọi phần khác, nên người khác vẫn nhận 404.

Phương án đã cân nhắc: web gọi `GET /api/skills/:id/versions/:n` rồi tự diff. Bỏ vì phải chép hàm LCS sang web và phải biết số version gốc (phiên chưa trả).

### D3. Cập nhật thời gian thực và mất kết nối

Bộ điều khiển mới `lib/builder-socket.ts`, cùng kiểu với `chat-socket.ts` (một controller thuần để test bằng socket giả và đồng hồ giả, một hook nối với React), dùng lại `SocketLike`, hằng số backoff và ping của `chat-socket.ts` (export các hằng số còn thiếu):

- Mở socket → `subscribe {conversationId: 'builder:<id>'}`. Nhận `subscribed` hoặc frame `builder` → `invalidate` query phiên (`['skill-builder', id]`). Hai lần đọc không chồng nhau, theo cách `chat-socket.ts` đang làm.
- Mất kết nối → trạng thái `reconnecting`, câu "Mất kết nối, đang kết nối lại…"; kết nối lại theo backoff 1 → 15 s. Kết nối lại được → `subscribed` → đọc lại phiên.
- **Đang mất kết nối mà `busy = true`** → hỏi lại phiên mỗi 5 s cho tới khi `busy = false` hoặc kết nối lại. Lý do: frame `builder` bắn ra đúng lúc socket rớt thì mất hẳn, và một lượt có thể kéo dài tới 240 s.
- Đóng mã 4401 (phiên đăng nhập hết) → như web chat, về trang đăng nhập.

Sau mỗi lệnh 202 (`start`, `messages`, `write-now`, `test-data/generate`, `trials`), web đặt cache `busy = true` ngay (không chờ frame), để tắt ô nhắn tức thì; lần đọc kế tiếp lấy trạng thái thật.

Phương án đã cân nhắc: tổng quát hoá `chat-socket.ts` cho cả hai. Bỏ vì web chat có đọc bù theo trang, "đang làm" theo `typing` và nhiều test đang chạy; trình tạo chỉ cần "có gì mới thì đọc lại". Dùng chung hằng số và kiểu là đủ.

### D4. Rời trang và bỏ phiên

- `useBlocker({ shouldBlockFn: () => dirty, withResolver: true, enableBeforeUnload: dirty })` của TanStack Router. `dirty` = có phiên đang mở và chưa lưu (màn Bắt đầu và màn trước "Bắt đầu sửa" không chặn). Khi bị chặn trong app, hiện hộp thoại của app: "Bỏ phiên này và rời trang? Bản nháp chưa lưu sẽ mất." với **Ở lại** (`reset`) và **Bỏ phiên và rời trang** (`DELETE` phiên rồi `proceed`; `DELETE` lỗi mạng vẫn `proceed`, phiên tự hết hạn sau 2 giờ). Đóng tab / tải lại dùng hộp thoại `beforeunload` của trình duyệt (không đổi được chữ).
- Nút **Bỏ phiên này** hỏi cùng câu rồi `DELETE` và về màn Bắt đầu.
- Tải lại trang luôn mở màn Bắt đầu: id phiên chỉ nằm trong bộ nhớ của trang, không ở URL hay `sessionStorage` (0.2 #281: không mở lại phiên dở). Phiên cũ trên máy chủ bị thay khi mở phiên mới, hoặc hết hạn sau 2 giờ.
- Lưu xong, bỏ phiên, phiên hết hạn → `dirty = false`.

### D5. Phiên hết hạn hoặc kết thúc ở nơi khác

- Web nhắc theo `expiresAt` của lần đọc phiên gần nhất (D2): còn 15 phút thì hiện "Phiên sẽ hết hạn sau 15 phút nếu không thao tác. Lưu bản nháp nếu muốn giữ."; mỗi lần đọc lại phiên thì mốc mới thay mốc cũ.
- Bất kỳ lệnh hay `GET` nào nhận 404 của phiên đang mở → trạng thái `ended`. 404 không chỉ do hết hạn: mỗi người chỉ có một phiên, nên mở trình tạo ở tab / máy khác cũng xoá phiên này (review PR #123). Web phân biệt bằng `expiresAt` đã biết:
  - `now ≥ expiresAt` → "Phiên đã hết hạn sau 2 giờ không thao tác."
  - còn lại → "Phiên đã kết thúc — có thể bạn đã mở trình tạo ở tab hoặc máy khác."
- Cả hai trường hợp: khung bản nháp chỉ đọc với `SKILL.md` cuối cùng trong cache, nút **Sao chép SKILL.md** (Clipboard API) và **Mở phiên mới** (về màn Bắt đầu, đoạn kể cũ điền sẵn nếu còn). Ô nhắn, chạy thử, lưu bị tắt; không còn chặn rời trang.
- Không thử mở lại phiên tự động: phiên mới sẽ mất lượt hỏi, dữ liệu giả và chi phí đã tính, và có thể lại bỏ phiên ở tab kia; để người dùng chọn.

### D6. Chi phí và trần trên màn

- Khối chi phí luôn hiện: "Chi phí phiên này · chạy thử n / 10 lần" và "x / 20.000đ" (tiền định dạng `formatVnd`), dòng "Còn lại hôm nay y". Trần lấy từ `cost.maxVnd`, `cost.maxTrials`, không viết cứng. Ghi chú theo vai trò: Owner / Admin "Trừ credit công ty, ghi vào "Chi phí chung" của bảng lương.", vai trò khác "Trừ credit của công ty.".
- Trạng thái "đã chạm trần" (`capped`) tính ở web: `spentVnd ≥ maxVnd`, `todayLeftVnd = 0`, hoặc lỗi gần nhất của trợ lý là `session_cap` / `daily_cap` / `credit_exhausted`; `trialCount ≥ maxTrials` chỉ tắt chạy thử. Khi `capped`: callout đỏ với câu `builder.error.*` tương ứng, tắt ô nhắn, "Viết luôn", tạo lại dữ liệu giả và chạy thử; sửa tay và **Lưu vào thư viện** vẫn bật.
- API vẫn là nơi kiểm thật: 409 `SESSION_CAP` / `DAILY_CAP` / `TRIAL_CAP`, 402 `CREDIT_EXHAUSTED` hiện bằng `error.*` đã có (có tham số `{maxVnd}`, `{maxVndPerDay}`, `{maxTrials}`), rồi đọc lại phiên.
- Màn Bắt đầu giữ câu ước lượng "Một phiên thường tốn 3.000 – 8.000đ credit công ty, tối đa {maxVnd}đ." trong i18n (Open Question của change 14: chỉnh số sau khi có số liệu staging).

### D7. Chỉ đúng chỗ `[CẦN BỔ SUNG`

Hàm thuần `findMarker(skillMd, section)` (trong `lib/skill-builder.ts`) trả vị trí `[start, end)` của dấu `[CẦN BỔ SUNG` đầu tiên nằm dưới tiêu đề `## <section>` (hoặc trước mọi tiêu đề khi `section = 'Đầu file'`, khớp cách API đặt tên mục), so sau chuẩn hoá NFC như API. Dùng ở hai nơi:

- **Trình tạo**: danh sách 5 mục ghi "· thiếu n chỗ" (đếm dấu trong mục); bấm mục thiếu → cuộn khung `SKILL.md` tới dòng đó và làm nổi bật dấu (`<mark>`). Ở chế độ sửa tay thì `setSelectionRange` trên ô soạn thảo.
- **Màn sửa kỹ năng**: khi gửi duyệt nhận 422 `missing_sections`, ngoài câu đã có, hiện một hàng nút theo `details.sections`; bấm nút → `focus()` ô `SKILL.md`, `setSelectionRange(start, end)` và cuộn tới. Ô `SKILL.md` được làm thành `ref`.

Danh sách 5 mục lấy từ khung cố định (Khi nào dùng, Cần có, Các bước, Không được làm, Kết quả trả về); mục người dùng thêm khi sửa tay không có trong danh sách nhưng dấu trong đó vẫn được đếm trong kiểm tra "Không có [CẦN BỔ SUNG]".

### D8. Những chỗ của bản vẽ làm khác hoặc không làm

| Bản vẽ | Làm thế nào ở 14b | Lý do |
|---|---|---|
| "Ghi chú thay đổi gợi ý" ở phiên sửa | Không làm | `BuilderReply` không có trường này; ghi chú vẫn nhập khi gửi duyệt |
| Tên trùng: "của Nguyễn Thị Lan (Nháp, 02/12)" và "mở kỹ năng kia" | Chỉ hiện tên hiển thị (`takenTitle`) | API chỉ trả tên hiển thị; không thêm vì đủ để người dùng đổi tên |
| Bước chạy thử "Đọc reference/bang-gia-2026.xlsx" | Hiện tên việc theo tool ("Nạp kỹ năng", "Đọc file của kỹ năng", "Đọc sheet — giả lập"…), không có đường dẫn | `TrialStep` chỉ có `tool`, `simulated`, `ms` |
| Huy hiệu "+2 dòng" trên tab SKILL.md sau chạy thử | Không làm | Không có mốc "bản nháp lúc chạy thử" |
| "Đúng ý bạn không? ✓ Đúng / Chưa đúng — nói trợ lý sửa" | Chỉ ở web: "Đúng" ẩn câu hỏi; "Chưa đúng" đưa con trỏ vào ô nhắn | Không có API ghi nhận phản hồi; không tính tiền |
| Gợi ý trả lời nhanh ở ô nhắn ("Viết luôn", …) | Chỉ "Viết luôn" là nút; không có gợi ý sinh tự động | API không trả gợi ý |

Nhãn tool của chạy thử: bảng `tool → khoá i18n` cho `load_skill`, `read_skill_file` và các tool connector / hành động có trong danh sách code; tool lạ hiện đúng tên tool.

### D9. Dữ liệu giả và chạy thử

- "Bản nháp đủ 5 mục" (hàm `hasFullFrame` trong `lib/skill-builder.ts`): có đủ 5 tiêu đề của khung và mỗi mục có ít nhất một dòng không phải dấu `[CẦN BỔ SUNG`. Chưa đủ thì tab **Chạy thử** bị tắt, kèm `title` "Có bản nháp đủ 5 mục mới chạy thử được". Đủ mà chưa có bộ dữ liệu nào thì tab có nút "Tạo dữ liệu giả" (`test-data/generate`) và "Tự viết ví dụ".
- Danh sách bộ dữ liệu là `radiogroup` (chọn bộ để chạy). Thêm / sửa trong hộp thoại có 3 ô (tên ≤ 80, tin đầu vào ≤ 2.000, dữ liệu cho tool ≤ 6.000, đếm ký tự). Lỗi 422 hiện bằng `error.TEST_DATA_*`.
- **Chạy thử** gửi `trials {testDataId}`; kết quả của bộ đang chọn lấy từ `trials[testDataId]`. Lần chạy hiện: bước (số thứ tự, nhãn, nhãn "giả lập", thời gian), câu trả lời (văn bản thuần, giữ xuống dòng, không render HTML), lý do dừng (`builder.stop.*`), ghi chú (`builder.note.*`), "n bước · s giây · tiền".

### D10. Bố cục và thành phần

- Trang chia hai cột từ 1024 px (trò chuyện | bản nháp), xếp chồng dưới 1024 px, theo bản vẽ. Thanh các bước (`ol.steps`) suy từ trạng thái: Kể → Hỏi lại → Bản nháp → Chạy thử → Lưu.
- Thành phần trong `components/skill-builder/`: `start-form.tsx`, `conversation.tsx`, `draft-pane.tsx` (tab SKILL.md / Chạy thử, kiểm tra, sửa tay, diff phiên sửa), `test-pane.tsx`, `cost-box.tsx`, `saved-panel.tsx`, `leave-dialog.tsx`. Trang `pages/skill-builder.tsx` giữ trạng thái và gọi API. Logic thuần (trạng thái màn, `capped`, `findMarker`, nhãn tool, đếm dấu theo mục) ở `lib/skill-builder.ts` để unit test.
- Trợ năng: tin mới của trợ lý và "Trợ lý đang làm…" trong vùng `aria-live="polite"`; tab theo mẫu `role="tab"` / `aria-selected` / `aria-controls` của màn kiểm duyệt; hộp thoại dùng `Dialog` của shadcn đã có.
- Mọi chuỗi mới vào `i18n/skill-builder.vi.ts` (khoá `builder.*`), không viết cứng.

### D11. e2e: chạy job của trình tạo trong tiến trình e2e

`e2e-server.ts` thay `createRecordingSkillBuilderQueue()` bằng một hàng đợi chạy ngay job `skill-builder.turn` / `skill-builder.trial` bằng chính handler của runner với mô hình giả, như cách server e2e đang chạy job việc của web chat. Mô hình giả có kịch bản cho trình tạo theo đoạn kể:

- Đoạn kể có `e2e:hoi-lai` → lượt 1 trả 2 câu hỏi + bản nháp còn thiếu; câu trả lời bất kỳ → bản nháp đủ 5 mục + 2 bộ dữ liệu giả.
- Chạy thử → worker giả gọi tool đọc sheet một lần rồi trả lời.
- Tiền mỗi lần gọi theo bảng giá giả, đủ để kiểm khối chi phí.

Không gọi mô hình thật. Trạng thái Chạm trần được kiểm ở unit test của `lib/skill-builder.ts` và bằng một route e2e test-only `POST /__e2e/skill-builder/spend {sessionId, vnd}` cộng chi phí vào phiên, để không phải chạy 20.000đ lượt giả.

### D12. Chia nửa

Change lớn hơn 2 buổi, chia như 15b:
1. **Nửa 1**: D2 (API diff), D3 (socket), trang tạo mới tới bản nháp (Bắt đầu, Hỏi lại, Bản nháp xong, Tên trùng, sửa tay, file), D4, D5, D6, D11 phần lượt hỏi, đường vào thư viện; e2e kể → hỏi lại → bản nháp → lưu.
2. **Nửa 2**: dữ liệu giả và chạy thử (D9), Đã lưu, phiên sửa (diff, nút ở chi tiết kỹ năng), D7 ở màn sửa kỹ năng, D11 phần chạy thử; e2e đủ luồng kể → hỏi lại → nháp → chạy thử → lưu → thư viện, sửa bằng trò chuyện, ảnh 4 độ rộng, axe.

## Risks / Trade-offs

- [Frame `builder` mất khi socket rớt] → hỏi lại 5 s khi `busy` và mất kết nối (D3); đọc lại khi `subscribed`.
- [Người dùng tải lại trang là mất phiên] → `beforeunload` hỏi trước; đây là hành vi đã chốt ở 0.2 #281, ghi rõ trong câu hỏi rời trang.
- [Hộp thoại `beforeunload` của trình duyệt không hiện chữ của app] → chấp nhận; trong app dùng hộp thoại riêng.
- [`DELETE` khi rời trang lỗi mạng] → vẫn cho rời; phiên tự hết hạn sau 2 giờ và ghi `skill_builder.session_ended` nếu đã tiêu tiền (change 14 D9b).
- [Đồng hồ trình duyệt lệch với máy chủ khi so với `expiresAt`] → chỉ ảnh hưởng lúc nhắc và câu chọn giữa "hết hạn" / "kết thúc"; máy chủ quyết định, web luôn xử lý 404 (D5).
- [Bỏ một số chi tiết của bản vẽ (D8)] → nêu trong mô tả PR để Harry chốt; không cần đổi API.
- [Server e2e chạy job thật của runner] → handler chạy với mô hình giả và sandbox không có; job chạy thử dùng tool giả lập nên không chạm hệ thống ngoài.

## Migration Plan

Không có migration. Thêm trường `base`, `diff`, `expiresAt` vào trạng thái phiên là thay đổi chỉ thêm; bản web cũ bỏ qua. Rollback bằng `deploy.sh --rollback` không ảnh hưởng dữ liệu.

## Open Questions

- Ước lượng "3.000 – 8.000đ / phiên" vẫn chờ số liệu staging (change 5a), như Open Question của change 14.
