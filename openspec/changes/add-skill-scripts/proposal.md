## Why

Từ change 3, kỹ năng nhận được thư mục `scripts/` (#015) nhưng script **chưa chạy được**. Kỹ năng có script cũng **chưa giao được** cho worker Chính thức (#088, #238), vì màn kiểm duyệt chưa cho xem script và chưa cho chạy thử (FR-09-02b). Change 15 làm cho script chạy được trong sandbox code execution của nhà cung cấp mô hình (#024, FR-14): không có mạng, chỉ nhận file vào và trả file ra, có giới hạn thời gian và dung lượng, và tính tiền đúng. Bản vẽ `docs/design/screens/review-script.html` (PR #111) đã xong; Harry đã chốt 8 điểm trên bản vẽ đó.

## What Changes

- **Chạy script trong sandbox của nhà cung cấp** (mới). MVP chỉ dùng Anthropic: Skills API + code execution (Harry chốt 7). Mỗi lần chạy, `packages/llm` tải đúng version kỹ năng và file đầu vào lên, gọi mô hình có code execution, tải file kết quả về, rồi **xoá skill và file ở phía nhà cung cấp**. Không giữ container giữa các lần chạy. Không bao giờ chạy script trên máy chủ của platform.
- **`SkillRun`** (mới). Mỗi lần chạy ghi: thời gian, file vào và file ra (tên, cỡ), kết quả, chi phí, 4 KB cuối của log. Có một `CostEntry` loại **sandbox**, tính theo thời gian container với bảng giá `sandbox_prices` có ngày hiệu lực. Các lượt gọi mô hình trong lần chạy vẫn ghi `CostEntry` như mọi lần gọi khác.
- **Giới hạn mỗi lần chạy** (Harry chốt 2): tối đa 120 giây; file vào tối đa 5 file / 10 MB; file ra tối đa 10 file / 20 MB. **Quá thời gian** → dừng lần chạy, không có file ra, `Task` kết thúc Lỗi, và chỉ trừ credit phần đã dùng. **File ra quá cỡ** → bỏ file, mô hình nhận lỗi. Một `Task` chạy script tối đa 3 lần.
- **Tool `run_skill_script` cho worker**. Code chỉ đưa tool này khi: worker có kỹ năng có script đang hiệu lực, mô hình của worker là Anthropic, và version kỹ năng **đã qua kiểm duyệt script** (với worker Chính thức). Worker **Thử việc chỉ chạy với dữ liệu mẫu nằm sẵn trong gói kỹ năng** (FR-14-04). Worker Chính thức gửi được thêm file văn bản do chính worker viết từ dữ liệu đã đọc trong `Task` (FR-14-02). Tool không đọc connector.
- **Kết quả**: file ra được lưu 90 ngày (#019). Mô hình nhận danh sách file, kèm nội dung file văn bản (tối đa 32 KB, bọc `<data source="script:…">`). Người giao việc nhận link tải trên web; trong nhóm thì link được gửi riêng. Muốn ghi dữ liệu thật thì worker vẫn phải gọi connector, đúng quyền và đúng quy tắc duyệt (#191).
- **Kiểm duyệt script** (FR-09-02b). Duyệt đầy đủ `Review` có script cần thêm 2 điều: người duyệt **đã mở từng file trong `scripts/`**, và có **ít nhất 1 lần chạy thử xong** với đúng lần quét đang xem. Quét lại thì phải xem và chạy thử lại (Harry chốt 4). API mới: đọc nội dung từng file script (có số dòng và dòng bị gắn cờ, so với version trước) và chạy thử / dừng / xem kết quả chạy thử.
- **Chạy thử trong kiểm duyệt** (Harry chốt 1, 3). Chỉ Owner / Admin chạy. File giả do người duyệt tải lên, gắn nhãn GIẢ, không lưu cùng kỹ năng và bị xoá khi `Review` được quyết. Tối đa 10 lần mỗi `Review`. Tiền trừ vào "Chi phí chung" (#263). Lần chạy thử không đọc connector và không gửi gì ra ngoài.
- **Quét script bổ sung** (FR-09-02). Danh sách thư viện cho phép = thư viện chuẩn an toàn + thư viện có sẵn trong sandbox. Thư viện không có sẵn → mức **trung bình** ("không có sẵn trong sandbox"). Thêm cờ mức **cao**: `importlib` / `ctypes` / `pickle` / `marshal`, xoá hoặc đổi tên file theo đường dẫn tuyệt đối hoặc có `..`. Bộ quét tăng phiên bản.
- **Mở khoá giao kỹ năng có script cho worker Chính thức / Tạm nghỉ**: thay phần chặn 409 của #088 / #238. Giao vẫn luôn tạo `Review` mức cao. Version đã qua kiểm duyệt script thì không phải chạy thử lại (Harry chốt 5). Version có script được duyệt trước change này thì `Review` giao phải có đủ điều kiện script.
- **Chỉ có API + job** (như #261, #277). Màn theo `review-script.html` làm ở change **15b `add-skill-scripts-ui`** (đề xuất, chờ Harry chốt).
- **Không làm** trong change này: nhận file từ Telegram / Zalo / web chat; gửi file thẳng qua kênh chat; OpenAI; chạy script trong trình tạo kỹ năng (Harry chốt 8).

## Capabilities

### New Capabilities
- `skill-scripts`: chạy script của kỹ năng trong sandbox của nhà cung cấp. Gồm: nhà cung cấp và cách gọi, dữ liệu được gửi vào, giới hạn và hành vi khi vượt giới hạn, `SkillRun`, chi phí sandbox, xoá dữ liệu ở nhà cung cấp, tool `run_skill_script` của worker (Chính thức / Thử việc), file kết quả và quyền tải, chạy thử trong kiểm duyệt, tách công ty.

### Modified Capabilities
- `reviews`: duyệt đầy đủ `Review` có script cần thêm "đã mở hết script" và "đã chạy thử xong"; quét lại thì xoá cả dấu đã xem script; chi tiết `Review` có danh sách file script, các lần chạy thử, trạng thái kiểm duyệt script.
- `content-scanner`: luật script mới (thư viện không có sẵn trong sandbox ở mức trung bình, module nguy hiểm, xoá / đổi file ngoài thư mục).
- `worker-skills`: kỹ năng có script giao được cho worker Chính thức / Tạm nghỉ khi version đã qua kiểm duyệt script; chính thức hoá worker Thử việc chỉ Tạm khoá kỹ năng có script chưa qua kiểm duyệt script.
- `skill-package`: bỏ câu "script chưa chạy được".
- `worker-runtime`: tool `run_skill_script` do code quyết định.
- `data-retention`: file vào / ra của `SkillRun` bị xoá sau 90 ngày; file giả của chạy thử bị xoá khi `Review` được quyết.

## Impact

- `packages/llm`: thêm `createSandbox().run(…)`, cửa duy nhất tới Skills API / Files API / code execution. Phần Messages dùng AI SDK (`anthropic.tools.codeExecution_*`, `providerOptions.anthropic.container.skills`, `containerUpload`). Phần tải skill lên, tải file về và xoá thì gọi `fetch` trong `packages/llm`. Có sandbox giả cho test.
- `packages/billing`: `recordSandboxUsage` và bảng giá sandbox.
- `packages/db`: các bảng `skill_runs`, `skill_run_files`, `sandbox_prices`, `review_script_views`, `review_trial_files`. `cost_entries` thêm cột cho sandbox; `skill_versions` thêm `script_reviewed_at`. Migration chỉ thêm (nới `price_id` thành null được, kèm CHECK).
- `packages/scanner`: luật script mới và phiên bản mới.
- `apps/runner`: tool `run_skill_script` trong vòng lặp runtime; job `skill-script.trial`; dọn file 90 ngày và file giả.
- `apps/api`: route `/api/reviews/:id/scripts/*`, `/api/reviews/:id/trial-runs*`, `/api/skill-runs/:id/files/:fileId`. Luật duyệt đầy đủ và giao kỹ năng đổi theo các mục trên.
- Không thêm thư viện.
- `docs/requirements.md` 0.2 #286–#298; `docs/architecture.md` mục 6 và 12; `docs/ROADMAP.md` (thêm dòng 15b).
