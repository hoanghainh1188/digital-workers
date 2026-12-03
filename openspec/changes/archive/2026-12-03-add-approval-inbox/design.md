# Design: add-approval-inbox (change 7)

## Context

- Runtime (change 5, 6): `apps/runner/src/runtime/loop.ts` lặp mô hình ⇄ tool; tool hiện có chỉ đọc (`load_skill`, `read_skill_file`, `reply_privately` cho nhóm). `Task` có trạng thái `collecting → queued → running → succeeded | failed | stopped | cancelled`, chạy tuần tự trong một cuộc trò chuyện (`pg_advisory_xact_lock`, xong việc thì đẩy việc chờ cũ nhất).
- Kênh: `ChannelAdapter` (web, Telegram); Telegram dùng `grammY` `Api`, webhook có giao dịch + `channel_updates` chống trùng (#161). Web đẩy sự kiện qua `pg_notify('chat_events')` → WebSocket.
- Job: pg-boss; `reap` chạy mỗi phút; job dọn nội dung 90 ngày chạy 03:17 hằng ngày. Email: `packages/mail`.
- Quyền: ma trận trong `packages/core/src/access/permissions.ts` (một nguồn, khớp docs mục 1). Người quản lý worker (#053, #110) có thể là Nhân viên.
- Chưa có tool connector (Sheets change 9, email change 10). Bản vẽ đã duyệt: `approval-inbox.html`, `worker-profile.html?tab=rules` (PR #60).

## Goals / Non-Goals

**Goals:**
- Cơ chế duyệt đủ cho change 9 / 10 chỉ cần **khai báo** hành động mới trong danh mục (tham số, điều kiện, cách hiển thị, cách thực hiện), không sửa engine.
- Mọi kiểm tra (có cần duyệt, ai duyệt, ai được bấm) nằm trong code, test được bằng hàm thuần.
- Ba nơi duyệt (web, Telegram, thẻ web chat) đi qua **một** hàm quyết định.

**Non-Goals:**
- Zalo (#021, change 12) — chỉ giữ mã ngắn sẵn cho nó.
- Duyệt nhiều bước có thứ tự, uỷ quyền, duyệt hàng loạt.
- Người giao việc tự huỷ việc chờ (#181).
- Hạn duyệt chỉnh theo worker / công ty (#186).
- Báo cáo tỉ lệ phải duyệt (change 13).

## Decisions

### D1. Danh mục hành động trong code (`packages/core/src/approvals/actions.ts`)

Hành động = tool **ghi dữ liệu** hoặc **gửi ra ngoài**. Chạy script của kỹ năng **không** vào danh mục: script được quét + duyệt tay một lần khi giao kỹ năng (#015, #088), duyệt lại từng lần là thừa (#191).

Mỗi hành động khai báo:

```ts
interface ActionDefinition<P> {
  key: string;                          // 'demo.send', sau này 'sheets.write', 'email.send'
  label: string;                        // i18n: "gửi tin thử ra ngoài"
  risk: 'high' | 'normal';
  params: z.ZodType<P>;                 // kiểm tra tham số mô hình đưa
  conditions: ConditionKind[];          // điều kiện khai báo được
  mandatoryConditions: ConditionKind[]; // điều kiện quy tắc Bắt buộc được dùng (#184)
  editable: (keyof P)[];                // trường người duyệt sửa được
  summarize(p: P): ApprovalSummary;     // dòng tóm tắt + thẻ (không chứa bí mật)
  execute(p: P, { signal }): Promise<ActionResult>; // chỉ gọi sau khi duyệt hoặc không cần duyệt, ngoài mọi giao dịch; dừng khi signal huỷ
}
```

Điều kiện (`ConditionKind`): `always`, `external_recipient`, `table` (`{table}`), `amount_gt` (`{field, gtVnd}` — số nguyên VNĐ). Mỗi điều kiện là hàm thuần `(params, ctx) → boolean`; `ctx` có danh sách email thành viên đang hoạt động (cho `external_recipient`).

- *Vì sao không dùng biểu thức tự do (vd. JSONLogic)?* Trưởng phòng phải đọc được (yêu cầu 1 của prompt); danh sách đóng theo hành động thì giao diện chỉ cần ba ô chọn và API kiểm tra được bằng Zod. Biểu thức tự do thêm thư viện và khó cho người dùng.
- *"Ngoài công ty"*: địa chỉ không phải email của thành viên **đang hoạt động** (#184). Không thêm cài đặt "tên miền công ty" (nhiều SME dùng Gmail).

Change này có một hành động: **`demo.send`** "Gửi tin thử ra ngoài" (`{to: email, subject ≤ 200, body ≤ 4000, amountVnd?: int ≥ 0}`, rủi ro cao, điều kiện `always | external_recipient | amount_gt`, bắt buộc thu hẹp được sang `external_recipient`). `execute` chỉ trả `{ok: true, text: "đã gửi (thử)"}`. Bật bằng `DEMO_ACTIONS=1`; `NODE_ENV=production` + bật → lỗi cấu hình lúc khởi động (runtime-config). Tool có cho mọi worker khi bật (chưa có `WorkerGrant`). Change 9 / 10 thêm hành động thật và gắn với `WorkerGrant`.

### D2. Lưu quy tắc

Bảng `approval_rules(id, company_id, worker_id, action_key, condition jsonb, approver_kind, approver_member_id, mandatory, created_by, created_at, updated_at)`; `approver_kind ∈ {manager, department_head, owner_admin, member}`. Unique `(company_id, worker_id, action_key) WHERE mandatory`.

Quy tắc Bắt buộc **không tạo sẵn**: mỗi hành động rủi ro cao mà worker có, nếu chưa có dòng `mandatory`, code dùng quy tắc ảo "luôn luôn → người quản lý". Sửa quy tắc Bắt buộc lần đầu = chèn dòng `mandatory = true`. API không có đường xoá dòng `mandatory` (409). Như vậy không cần migration dữ liệu khi thêm hành động mới ở change 9 / 10, và không có cửa sổ nào hành động rủi ro cao thiếu quy tắc.

- *Phương án khác*: tạo dòng khi cấp `WorkerGrant` — phải nhớ ở mọi nơi cấp quyền, dễ sót. Bỏ.

Điều kiện kiểm bằng Zod theo `action_key` (điều kiện không thuộc hành động → 400). Tối đa 20 quy tắc / worker. Quyền sửa: hành động mới `approvalRule.manage` trong ma trận — Owner, Admin cả công ty; Trưởng phòng `own-department`; Nhân viên không (#185). Xem: như "Xem hồ sơ worker".

### D3. Đánh giá: hàm thuần `evaluate(action, params, worker, rules, ctx)`

```
if action.risk == none-effect            → không phải hành động (không gọi evaluate)
if worker.status in (draft, probation)   → [{group: manager, reason: 'probation'}]          (#183)
else matched = rules (kèm Bắt buộc ảo) có condition(params) == true
     groups = dedupe(matched.map(r => approverGroup(r)))   → [] thì chạy ngay
```

`approverGroup`: `{kind, memberId?}`; nhóm giống nhau gộp (vd. hai quy tắc cùng "người quản lý"). Kết quả lưu vào `approval_requirements(approval_id, group_kind, group_member_id, rule_ids[], decided_by, decided_at, decision, via)` — mỗi nhóm một dòng (#176).

### D4. Ai thuộc nhóm — tính **lúc bấm**, không lúc tạo

`isEligible(member, group, worker)` đọc dữ liệu hiện tại: `manager` = người quản lý hiện tại; `department_head` = trưởng phòng hiện tại của phòng worker; `owner_admin` = vai trò Owner / Admin; `member` = đúng người đó. Nhóm rỗng (chưa có quản lý, phòng chưa có trưởng phòng, người cụ thể bị khoá) → coi như `owner_admin` (#175). Thành viên bị khoá không bao giờ đủ quyền. Owner / Admin **không** duyệt thay nhóm khác (#177).

- *Vì sao lúc bấm?* Người quản lý đổi trong 72 giờ thì người mới duyệt được, người cũ bị chặn — khớp "kiểm tra quyền trong code" và không cần đồng bộ danh sách khi đổi người. Danh sách người được **báo** thì tính lúc tạo / lúc nhắc.

### D5. Runtime: dừng ở hành động cần duyệt đầu tiên, `Task` → `waiting_approval`

Trong `loop.ts`, tool hành động đi qua `runActionTool`:
1. `params` qua Zod; sai → kết quả lỗi cho mô hình (một bước, không `Approval`).
2. `evaluate` → `[]`: trong giao dịch của bước chỉ **quyết định** và ghi `AuditEvent` `action.started` (`task`, id `Task`, `action:<key>`; không nội dung); chạy xong ghi thêm `action.finished` hoặc `action.failed` (giao dịch nhỏ, cố gắng — thiếu dòng này nghĩa là "đã bắt đầu, không rõ kết quả", ví dụ runner chết giữa chừng). `execute` chạy **sau khi giao dịch commit** (`runAction`, giới hạn 240 giây, cùng `signal` với giới hạn thời gian của `Task`); kết quả (hoặc lỗi "không chắc việc đã được làm", không chạy lại) cho mô hình ở bước sau, vòng lặp tiếp. Giao dịch rollback (một tool sau lỗi) → không chạy, không `AuditEvent`. Nhờ vậy không có việc thật nào xảy ra mà mất dấu vết, và không giữ kết nối DB khi chờ mạng (review PR #65).
3. Có nhóm → trong một giao dịch `withCompany`: chèn `approvals` (payload, mã ngắn, `expires_at = now() + 72h`, `remind_at = now() + 24h` theo giờ PostgreSQL) + `approval_requirements`; `Task` `running → waiting_approval`; tin `notice` cho người giao việc; job `approval.notify`. Vòng lặp **kết thúc**; các lời gọi tool còn lại trong bước bị bỏ (không chạy, không ghi kết quả).

**Chống trùng (#194).** `runtime/messages.ts` bỏ mọi tin `notice`, nên nếu chỉ dựa vào câu báo, `Task` sau không biết có việc đang chờ và có thể gọi lại cùng hành động → hai `Approval` → duyệt cả hai = gửi trùng. Hai lớp:
1. **Trong code (lớp chính):** `approvals.dedupe_key = sha256(action_key + canonicalJSON(params))`; trước khi tạo, tìm `Approval` cùng `worker_id`, `assigner_member_id`, `dedupe_key` có `status ∈ pending | approved | executing` (chỉ mục một phần). Có → không tạo, không chạy; tool trả kết quả "việc này đã có yêu cầu duyệt <mã>" và vòng lặp **tiếp tục** (mô hình báo lại người dùng). Chống chạy đua: unique một phần `(company_id, worker_id, assigner_member_id, dedupe_key) WHERE status IN ('pending','approved','executing')` — chèn trùng → coi như đã có.
2. **Ngữ cảnh:** lúc nạp `Task`, thêm khối `<data source="approvals:pending">` liệt kê mã + tóm tắt (`summarize`) các `Approval` đang chờ của cùng cuộc trò chuyện (tối đa 5). Chỉ giúp mô hình trả lời đúng; không thay lớp 1.

Mỗi `Task` tối đa một `Approval` (#187). Sau khi duyệt, runner **không** gọi lại mô hình: `approval.execute` chạy `action.execute(approvedPayload)` rồi gửi câu cố định `{người duyệt} đã đồng ý. {action.doneText}`.

- *Phương án khác: lưu hội thoại và cho mô hình chạy tiếp sau khi duyệt.* Phải lưu toàn bộ tin + lời gọi tool tới 72 giờ, tốn credit lần nữa, và mô hình có thể làm khác điều đã được duyệt. Bỏ — điều được duyệt phải là điều được làm.
- *`waiting_approval` không giữ cuộc trò chuyện*: đổi điều kiện "việc trước đã kết thúc" thành "đã kết thúc **hoặc** `waiting_approval`" ở nơi đẩy việc kế tiếp; nếu không, một việc chờ duyệt chặn cả cuộc trò chuyện tới 72 giờ.
- Lý do dừng mới: `approval_rejected`, `approval_expired` (Task `cancelled`); worker ngừng làm việc dùng lại `worker_suspended` / `worker_offboarded`. `noticeKind`: từ chối / hết hạn / huỷ → `warn` (#166 mở rộng); lỗi thực hiện → `stop`.

### D6. Quyết định: một hàm `decide(approvalId, memberId, decision, via, edited?)`

Giao dịch: `SELECT … FOR UPDATE` dòng `approvals`; `status ≠ pending` → `AlreadyDecided` (409 / "Việc này đã được xử lý"). Tìm các dòng `approval_requirements` chưa quyết mà người bấm `isEligible`; không có → `Forbidden` (403 + `AuditEvent`). Ghi `decided_by / decision / via` cho **tất cả** các nhóm đó (#176). Từ chối → `approvals.status = rejected`, `Task` huỷ. Mọi nhóm đã đồng ý → `approved` + job `approval.execute` (cùng giao dịch, `fromDrizzle`). Sau commit: job `approval.sync` sửa tin Telegram / thẻ web.

Web, Telegram, thẻ web chat đều gọi `decide`. Lần bấm đầu thắng nhờ khoá dòng, không nhờ thời gian client.

**Sửa (#179, #193)**: chỉ trên web, và **chỉ khi chưa có dòng `approval_requirements` nào `decision = approved`** (kiểm trong cùng giao dịch đã khoá dòng). Đã có nhóm đồng ý → 409 "đã có người đồng ý bản hiện tại", giao diện ẩn nút Sửa. *Phương án khác:* cho sửa rồi xoá các lần đồng ý trước và báo lại nhóm đó — phức tạp (báo lại, nhắc lại, sửa tin Telegram cũ) mà ít dùng; người cần sửa có thể từ chối và giao lại. Bỏ. `edited` chỉ chứa trường trong `action.editable`, qua Zod của hành động; `evaluate` chạy lại trên bản sửa — nếu ra nhóm mà người sửa không `isEligible` (vd. số tiền vượt ngưỡng của "Owner hoặc Admin") → 409, không đổi gì. Lưu `proposed_payload` và `approved_payload`.

### D7. Thực hiện: `approval.execute` đúng một lần

`approved → executing` có điều kiện (`WHERE status = 'approved'`); runner nào đổi được mới chạy. Trước khi chạy: worker còn `probation | active`? Không → `cancelled`. `execute` chạy qua `runAction`: quá 240 giây (< ngưỡng kẹt 5 phút) thì `signal` huỷ và tính là lỗi. `execute` lỗi hoặc tiến trình chết giữa chừng (`executing` quá 5 phút, `reap` phát hiện) → `failed`, `Task` Lỗi, **không** chạy lại (giống #164: thà báo lỗi còn hơn gửi trùng). Không có `CostEntry` (không gọi mô hình).

### D8. Báo người duyệt (#182)

`approval.notify` với mỗi nhóm → danh sách người (manager / trưởng phòng / mọi Owner + Admin / người cụ thể, có thay thế như D4):
- **Telegram** nếu: worker `active` (#146), có `WorkerChannel` Telegram `active`, người nhận đã ghép Telegram trong công ty. Gửi riêng (`chat_id` = Telegram user id) bằng bot của worker; inline keyboard `✅ Đồng ý` (`ap:<uuid>:a`), `❌ Từ chối` (`ap:<uuid>:r`), `✏️ Xem đủ / sửa trên web` (URL). Tin có mã, tóm tắt từ `summarize` (≤ 600 ký tự), hạn. Telegram trả 403 (chưa từng nhắn bot / chặn bot) → email thay.
- **Email** trong các trường hợp còn lại: worker, loại hành động, mã, link `/approvals/:id`; **không** có nội dung (email có thể bị chuyển tiếp).
- **Thẻ web chat**: khi `Task` từ web chat và người giao việc thuộc một nhóm — chèn tin `role = 'approval'` (`approval_id`) vào cuộc trò chuyện đó (thay cho tin Telegram / email của chính người đó).
- Nhóm Telegram: chỉ câu báo chung (không nội dung), nút luôn đi riêng.

Mỗi lần gửi ghi `approval_notifications(approval_id, member_id, via, external_message_id, kind: notify|remind)` — dùng để nhắc đúng đường và sửa tin Telegram sau khi quyết. Dòng được ghi (giữ chỗ) **trước** khi gửi; job thử lại bỏ qua người đã có dòng. Gửi lỗi thì chỉ trả lại chỗ khi **chắc chắn chưa gửi** (lời gọi gửi thất bại); khi tin có thể đã đi (lời gọi đã trả về, lỗi xảy ra sau đó) thì giữ chỗ — thà thiếu một lần báo còn hơn báo hai lần (#164).

### D9. Nhắc 24 giờ / huỷ 72 giờ (#186)

Trong job `reap` (mỗi phút, giờ PostgreSQL):
- `pending AND remind_at <= now() AND reminded_at IS NULL` → đặt `reminded_at` (điều kiện, chống trùng) rồi gửi nhắc cho nhóm chưa quyết, đúng `via` của lần báo đầu (Telegram tin mới có nút; email; thẻ web: câu báo "đã chờ hơn 24 giờ").
- `pending AND expires_at <= now()` → `expired`, `Task` `cancelled/approval_expired`, câu báo cho người giao việc, báo người duyệt chưa quyết, sửa tin Telegram.

Quét mỗi phút thay vì hẹn job `startAfter` từng việc: không mất hẹn khi deploy / mất job, chậm tối đa 1 phút.

### D10. Worker ngừng làm việc

Trong cùng giao dịch chuyển trạng thái worker sang `suspended | offboarded`: mọi `approvals` `pending | approved` của worker → `cancelled`, `Task` `cancelled` (lý do theo trạng thái), câu báo cho người giao việc, job `approval.sync`. `executing` thì để chạy nốt (như "Tạm nghỉ khi đang làm"). Lên Chính thức không đổi `approval_requirements` đã có.

### D11. Telegram callback

Webhook có sẵn thêm nhánh `callback_query`: chỉ chấp nhận trong chat riêng; parse `ap:<uuid>:<a|c|x|r>` (≤ 41 byte); tra `ChannelIdentity` (Telegram user id) **trong công ty của bot**; `approvals` đọc bằng `withCompany(bot.companyId)` → id công ty khác = không tìm thấy = "Bạn không có quyền duyệt việc này." (không lộ tồn tại). Gọi `decide(…, via: 'telegram')`; `answerCallbackQuery` với câu kết quả. Chống trùng dùng `channel_updates` như tin thường. Từ chối trên Telegram không hỏi lý do (muốn ghi lý do thì mở web).

**Xác nhận Đồng ý (#192).** `a` (✅ Đồng ý) **không** gọi `decide`: kiểm quyền như `decide` (để người không có quyền nhận câu từ chối ngay) rồi `editMessageText` chính tin đó thành "Chắc chắn đồng ý? Việc này không lấy lại được." với `Gửi` (`c`) / `Thôi` (`x`). `c` → `decide(…, 'approve', via: 'telegram')` — quyền và lần bấm đầu thắng kiểm lúc này. `x` → sửa tin về nội dung + 3 nút như cũ (dựng lại từ `summarize`, không cần lưu bản gốc). Bước xác nhận không ghi DB; `approval.sync` sửa tin về kết quả dù đang ở bước xác nhận. `r` (❌ Từ chối) quyết ngay: bấm nhầm không gây hại, người khác vẫn còn web.

### D12. Web

- API: `GET /api/approvals?box=to_me|mine|done&cursor=` (50 / trang), `GET /api/approvals/count`, `GET /api/approvals/:id`, `POST /api/approvals/:id/approve {edited?}`, `POST /api/approvals/:id/reject {reason?}`; `GET|POST /api/workers/:id/approval-rules`, `PATCH|DELETE /api/workers/:id/approval-rules/:ruleId`, `GET /api/approval-actions?workerId=` (hành động + điều kiện + câu mẫu). Mọi route qua `withCompany`; giới hạn approve / reject 30 / phút / người bằng `perKeyLimit` có sẵn (`apps/api/src/plugins/request-guards.ts`, khoá = member id) — không thêm thư viện.
- Trang `/approvals` theo bản vẽ (danh sách trái, chi tiết phải; màn hẹp một khung). Cập nhật: TanStack Query `refetchInterval: 30s` + làm mới khi focus; thẻ web chat cập nhật qua sự kiện `approval` trên WebSocket có sẵn.
- Tab Quy tắc duyệt trên hồ sơ worker, hộp thoại "Thêm quy tắc" ba ô (hành động / điều kiện / người duyệt), câu xem trước. Worker chưa có hành động nào → trạng thái trống "chưa có hành động cần duyệt (có khi được cấp quyền dữ liệu — change 9, 10)".
- Chuỗi trong `i18n/approvals.vi.ts`; câu quy tắc dựng từ mảnh i18n, không ghép chuỗi tự do ở component.

### D13. Dữ liệu và giữ nội dung

`approvals(id, company_id, task_id, worker_id, assigner_member_id, action_key, code, dedupe_key, status, proposed_payload jsonb NULL, approved_payload jsonb NULL, reject_reason text NULL, result_text NULL, created_at, remind_at, reminded_at, expires_at, decided_at, executed_at)`; `status ∈ pending | approved | executing | done | failed | rejected | expired | cancelled`. Unique `(company_id, code) WHERE status = 'pending'`; mã sinh ngẫu nhiên từ `ABCDEFGHJKLMNPQRSTUVWXYZ23456789`, thử lại khi trùng. Job dọn 90 ngày (#019) đặt `proposed_payload`, `approved_payload`, `reject_reason`, `result_text` về NULL. Mọi bảng mới: `company_id NOT NULL`, khoá ngoại ghép `(company_id, id)`, RLS ENABLE + FORCE.

`AuditEvent` loại mới: `approval_rule.created|updated|deleted`, `approval.created|approved|edited|rejected|reminded|expired|cancelled`, kèm `via` — không ngưỡng, tên bảng, nội dung, lý do.

### Trả lời câu hỏi của PR #60 (ghi 0.2)

| Câu hỏi | Chốt | 0.2 |
|---|---|---|
| Người duyệt một người hay nhóm? | Nhóm; ai trong nhóm bấm trước thì tính. Bốn loại như bản vẽ. Nhóm rỗng → Owner hoặc Admin. | #175 |
| Nhiều quy tắc cùng khớp? | Cần đủ mỗi nhóm khác nhau; một người thuộc nhiều nhóm bấm một lần. Một nhóm từ chối = từ chối. | #176 |
| Owner / Admin xem, duyệt thay? | Không (trừ khi là người duyệt hoặc nhóm thay thế). | #177 |
| Người duyệt cũng là người giao việc? | Vẫn phải bấm. | #178 |
| Sửa trước khi duyệt? | Chỉ trên web, chỉ khi chưa nhóm nào đồng ý; gửi đúng bản sửa; lưu cả hai bản; đánh giá lại quy tắc trên bản sửa. | #179, #193 |
| Lý do từ chối bắt buộc? | Không (≤ 500 ký tự). | #180 |
| Người giao việc tự huỷ việc chờ? | Không ở MVP. | #181 |
| Nhắc 24 giờ qua đâu? | Đúng đường báo lần đầu: Telegram nếu được, không thì email. Một lần. | #182 |
| Thử việc: chỉ hành động cần duyệt? | Đúng: mọi tool hành động cần người quản lý; câu trả lời và tool đọc không cần. Thay phần "thực thi từ change 7" của #122. | #183 |
| Quy tắc Bắt buộc thu hẹp được? | Chỉ theo danh sách của hành động (gửi ra ngoài → "người nhận ngoài công ty"; ghi dữ liệu → chỉ "luôn luôn"). Không xoá được; đổi được người duyệt. | #184 |
| Người quản lý là Nhân viên sửa quy tắc? | Không; chỉ Owner, Admin, Trưởng phòng phòng mình. | #185 |
| Hạn 24 / 72 giờ chỉnh theo worker? | Không, cố định. | #186 |

Thêm: #174 (cách khai báo quy tắc), #187 (dừng ở hành động đầu tiên, không gọi lại mô hình, Chờ duyệt không giữ cuộc trò chuyện), #188 (worker ngừng làm việc huỷ việc chờ), #189 (`demo.send` + `DEMO_ACTIONS`), #190 (ai xem được `Approval`, giữ nội dung 90 ngày). Sau review PR #64: #191 (bỏ chạy script khỏi danh mục), #192 (xác nhận Đồng ý trên Telegram), #193 (khoá Sửa sau lần đồng ý đầu), #194 (chống `Approval` trùng).

## Risks / Trade-offs

- [Change lớn hơn 1–2 buổi] → tasks chia hai nửa: (1–6) dữ liệu, engine, runtime, API, Telegram, hạn; (7–9) giao diện. Nửa đầu test được bằng API + Telegram giả. Nếu muốn, tách nửa sau thành change 7b (câu hỏi trong PR).
- [Người duyệt chưa từng nhắn bot → Telegram không gửi được] → email thay (D8); hộp duyệt web luôn có.
- [Quy tắc "ngoài công ty" theo email thành viên: khách hàng dùng địa chỉ trùng email thành viên cũ đã khoá] → chỉ tính thành viên **đang hoạt động**, nên email người đã khoá là "ngoài công ty" (an toàn hơn).
- [Mô hình gọi hành động liên tục rồi bị chặn → người dùng phải giao lại sau khi duyệt] → chấp nhận; mỗi `Task` một hành động rủi ro là ranh giới rõ cho người duyệt. Việc nhiều bước rủi ro thì giao nhiều lần.
- [Thực hiện xong nhưng chết trước khi ghi `done`] → `failed`, không chạy lại; với `demo.send` vô hại; change 9 / 10 ghi rõ khả năng trùng theo từng connector.
- [Lộ nội dung qua Telegram] → tóm tắt ≤ 600 ký tự chỉ gửi riêng cho người duyệt; email không có nội dung.
- [`DEMO_ACTIONS` lỡ bật ở production] → kiểm tra cấu hình chặn khởi động; tool không có tác dụng ngoài.

## Migration Plan

- **Migrator Drizzle chạy mọi migration đang chờ trong một giao dịch**, và PostgreSQL không cho dùng giá trị enum vừa `ADD VALUE` trước khi giao dịch commit. Vì vậy migration A (`ALTER TYPE … ADD VALUE`) tách riêng, và migration B **không được nhắc tới** `waiting_approval` / `approval` (không DEFAULT, CHECK, chỉ mục một phần hay dữ liệu dùng hai giá trị đó); chỉ code dùng chúng. Kiểm bằng cách migrate A + B **một lần** từ schema của `main` (task 2.1).
- Migration chỉ thêm: `ALTER TYPE task_status ADD VALUE 'waiting_approval'`; `ALTER TYPE task_message_role ADD VALUE 'approval'`; bảng mới; cột `task_messages.approval_id` nullable. `stop_reason` là cột text có CHECK `tasks_stop_reason_known` → migration thay CHECK bằng danh sách rộng hơn (`approval_rejected`, `approval_expired`); bản cũ không ghi giá trị mới nên rollback an toàn.
- Rollback (`scripts/deploy.sh --rollback`): bản cũ không đọc bảng mới; `Task` `waiting_approval` không được bản cũ đẩy tiếp — chấp nhận (rollback hiếm, việc hết hạn khi bản mới chạy lại). Bản cũ ghi `waiting_approval` không xảy ra.
- `DEMO_ACTIONS=1` chỉ đặt ở staging (`.env.example` ghi rõ).
