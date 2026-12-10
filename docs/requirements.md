---
type: requirements
product: digital-workers (tên tạm)
version: 0.1-draft
last_updated: 2026-12-09
status: draft
source: docs/brief.md
---

# Yêu cầu — Nền tảng Quản lý Digital Workers cho SME

> Đây là **tầng cao nhất** trong 3 tầng nguồn sự thật (yêu cầu → spec → code).
> Mâu thuẫn với `docs/brief.md` → **file này thắng**. Brief chỉ giữ chiến lược (định vị, giá, đối thủ).
> Mọi quyết định nghiệp vụ mới ghi vào **mục 0.2**, đánh số tiếp, có ngày.

---

## 0. Tổng quan

### 0.1. Một câu

Nền tảng để SME Việt **tuyển, đào tạo, giao việc và quản lý digital workers** (nhân viên số) như quản lý nhân viên thật. Worker làm việc qua **app chat** (Telegram, Zalo, …); chủ DN quản lý qua **web**.

### 0.2. Sổ quyết định

| # | Ngày | Quyết định |
|---|---|---|
| 001 | 2026-11-27 | Khách hàng: **SME Việt Nam**, khoảng 10–200 người, chưa có đội AI riêng. |
| 002 | 2026-11-27 | Định vị: **nền tảng quản lý digital workers**, dùng ngôn ngữ nhân sự (tuyển, thử việc, kỹ năng, lương, KPI, nghỉ việc). |
| 003 | 2026-11-27 | Platform **có nơi chạy riêng**: worker chạy trên platform, gọi mô hình AI (Claude / OpenAI) qua API. Đồng bộ ra công cụ ngoài để sau MVP. |
| 004 | 2026-11-27 | Kho skill / worker **chỉ nội bộ từng công ty**. Nhân viên đề xuất, admin duyệt. Không làm chợ công khai trong MVP. |
| 005 | 2026-11-27 | Worker có mặt qua **app chat SME đang dùng**. MVP: **Telegram (1:1 + nhóm), Zalo (1:1), web chat**. Web dùng để quản lý. |
| 006 | 2026-11-27 | Worker mới **bắt buộc thử việc** trước khi chính thức. Admin có công cụ kiểm duyệt. |
| 007 | 2026-11-27 | Kỹ năng theo chuẩn mở **Agent Skills (`SKILL.md`)**. Connector theo chuẩn **MCP**. |
| 008 | 2026-11-27 | Chỉ dùng **API bot chính thức** của app chat. Không tự động hoá tài khoản cá nhân. |
| 009 | 2026-11-27 | Worker **chỉ nhận việc từ người đã ghép tài khoản** và có quyền giao việc. Nội dung khác trong chat là **dữ liệu, không phải lệnh**. |
| 010 | 2026-11-27 | Quyền mặc định của worker: **chỉ đọc / soạn nháp**. Ghi dữ liệu, gửi ra ngoài = **rủi ro cao**, bắt buộc có quy tắc duyệt. |
| 011 | 2026-11-27 | Máy chủ và dữ liệu lưu trữ đặt ở **cloud Việt Nam**. Gọi mô hình AI (Claude / OpenAI) vẫn là chuyển dữ liệu ra nước ngoài → ghi rõ trong điều khoản, và cần tư vấn pháp lý trước khi bán. |
| 012 | 2026-11-27 | Đăng nhập web MVP: **email + mật khẩu và Google**. Đăng nhập Zalo để sau MVP. |
| 013 | 2026-11-27 | **Mỗi worker một bot riêng** trên mỗi kênh chat (tên, ảnh riêng). Admin tạo bot và dán token cho từng worker. (Chốt từ P-03.) |
| 014 | 2026-11-27 | API: **Fastify**. Telegram: **grammY**. Zalo: client riêng, mỏng. Giao diện `ChannelAdapter` tự định nghĩa; **không dùng Chat SDK** trong MVP. |
| 015 | 2026-11-27 | **Skill được chạy script ngay trong MVP** (không chọn P-01). Script luôn là **rủi ro cao**: bắt buộc quét và duyệt tay. Cách chạy: xem P-11. |
| 016 | 2026-11-27 | **Bán credit ngay trong MVP** (không chọn P-02). Platform dùng API key của chính platform; khách trả bằng credit nạp trước. Không có BYOK trong MVP. |
| 017 | 2026-11-27 | Trong nhóm chat, dữ liệu không phải ai cũng được xem → **gửi riêng (DM)** cho người giao việc, trong nhóm chỉ báo "đã gửi riêng". (P-04) |
| 018 | 2026-11-27 | Hết ngân sách tháng → worker **ngừng nhận việc mới**, báo người quản lý; việc đang chạy làm nốt. (P-05) |
| 019 | 2026-11-27 | Lưu nội dung hội thoại **90 ngày**; log việc (không có nội dung) lưu **1 năm**. (P-06) |
| 020 | 2026-11-27 | Giao diện và skill mẫu **tiếng Việt**; code và tên kỹ thuật tiếng Anh. (P-07) |
| 021 | 2026-11-27 | Duyệt trên **Zalo**: trả lời **mã ngắn** (`1` đồng ý / `2` từ chối, kèm mã việc) hoặc **link mở hộp duyệt web**. (P-08) |
| 022 | 2026-11-27 | Cài bot: **hướng dẫn từng bước trong app**; 3–5 khách đầu **Harry làm hộ**. (P-09) |
| 023 | 2026-11-27 | Nạp credit trong MVP bằng **chuyển khoản VietQR** với nội dung chuyển khoản duy nhất; platform admin đối soát và **xác nhận tay** rồi cộng credit. Cổng thanh toán tự động (PayOS / VNPay / MoMo) để sau MVP. (P-10) |
| 024 | 2026-11-27 | Script trong skill chạy trong **sandbox code execution của nhà cung cấp mô hình** (Claude / OpenAI): không có mạng, chỉ nhận file đầu vào, trả file kết quả. Không tự dựng sandbox trong MVP. (P-11) |
| 025 | 2026-11-27 | Credit tính và hiển thị bằng **VNĐ** (1 credit = 1 đồng). Giá bán = chi phí thật × **hệ số giá** (vd. 1,3; cấu hình được), hiển thị rõ trong bảng lương. (P-12) |
| 026 | 2026-11-27 | Credit **không hết hạn** trong 12 tháng đầu; **không hoàn tiền** credit đã nạp, trừ khi platform ngừng dịch vụ. (P-13) |
| 027 | 2026-11-27 | Chạy trên **Node.js 24 LTS** (không dùng Node 22, vì Node 22 hết hỗ trợ tháng 4/2027). API và runner chạy thẳng file TypeScript bằng type stripping của Node, không có bước build. (`setup-monorepo`) |
| 028 | 2026-11-27 | Thêm vào danh sách thư viện được phép: **`pg`** (driver PostgreSQL), **`@biomejs/biome`** (lint + format) và **các phụ thuộc chuẩn của shadcn/ui** (Tailwind CSS, Radix, `lucide-react`, `clsx`, `tailwind-merge`, `class-variance-authority`). (`setup-monorepo`) |
| 029 | 2026-11-27 | Cloud Việt Nam: đề xuất **VNG Cloud**, Viettel Cloud làm dự phòng. **Chốt chính thức khi có báo giá** máy ảo + object storage (Harry kiểm tra); ghi thành quyết định mới lúc đó. (`setup-monorepo`) |
| 030 | 2026-11-27 | CI: **GitHub Actions** chạy kiểm tra nhẹ (lint, typecheck, unit, `openspec validate`) cho mỗi PR; test tích hợp + e2e chạy tay bằng `pnpm ci:runner` trên máy trước khi merge. Self-hosted runner để sau. (`setup-monorepo`) |
| 031 | 2026-11-27 | Thêm change **`deploy-staging`** (thuê máy, tên miền, HTTPS, sao lưu thật) vào lộ trình, làm **trước** `add-channel-telegram` vì webhook cần HTTPS công khai. (`setup-monorepo`) |
| 032 | 2026-11-27 | Mật khẩu đăng nhập web: **tối thiểu 10 ký tự**, không bắt buộc ký tự đặc biệt; chặn các mật khẩu quá phổ biến. (`add-tenancy-and-users`) |
| 033 | 2026-11-27 | Đăng ký xong **dùng được ngay**; phải **xác minh email trước khi nạp credit hoặc mời người khác**. Người vào bằng lời mời coi như đã xác minh email. (`add-tenancy-and-users`) |
| 034 | 2026-11-27 | Lời mời tham gia công ty **hết hạn sau 7 ngày**; Owner / Admin gửi lại được. (`add-tenancy-and-users`) |
| 035 | 2026-11-27 | MVP: **mỗi email thuộc đúng một công ty**. Một tài khoản nhiều công ty để sau. (`add-tenancy-and-users`) |
| 036 | 2026-11-27 | Mỗi phòng ban có **tối đa một trưởng phòng**; mỗi người thuộc **tối đa một phòng**. Trưởng phòng và Nhân viên **bắt buộc** có phòng; Owner / Admin không bắt buộc. Chọn một Nhân viên làm trưởng phòng thì **tự đổi vai trò** sang Trưởng phòng (báo rõ trước khi lưu). (`add-tenancy-and-users`) |
| 037 | 2026-11-27 | Xoá phòng ban = **lưu trữ** (ẩn khỏi danh sách, giữ lịch sử), chỉ làm được khi phòng **không còn người**. (`add-tenancy-and-users`) |
| 038 | 2026-11-27 | Trưởng phòng **xem được** (không sửa) danh sách người trong phòng mình. Nhân viên không vào trang Người dùng. (`add-tenancy-and-users`) |
| 039 | 2026-11-27 | Một công ty có **nhiều Owner** được. **Chỉ Owner** gán vai trò Owner hoặc Admin; Admin không sửa / khoá được Owner. Công ty luôn có **ít nhất một Owner đang hoạt động** (không hạ vai trò, không khoá Owner cuối cùng). (`add-tenancy-and-users`) |
| 040 | 2026-11-27 | Người nghỉ việc bị **khoá**, không xoá: không đăng nhập, không giao việc được; tên vẫn hiện trong lịch sử; mở khoá được. (`add-tenancy-and-users`) |
| 041 | 2026-11-27 | Số điện thoại khi đăng ký công ty: **không bắt buộc**. (`add-tenancy-and-users`) |
| 042 | 2026-11-27 | Gửi email ở prod qua SMTP; **nhà cung cấp chọn ở change `deploy-staging`** (ưu tiên SMTP của nhà cung cấp cloud Việt Nam). Dev dùng Mailpit. (`add-tenancy-and-auth`) |
| 043 | 2026-11-27 | Phiên đăng nhập web **30 ngày, tự gia hạn** khi người dùng còn dùng (gia hạn tối đa mỗi ngày một lần). (`add-tenancy-and-auth`) |
| 044 | 2026-11-27 | Đăng nhập sai **10 lần trong 15 phút** (theo email) → tạm chặn tới hết 15 phút; ngoài ra có giới hạn theo IP. (`add-tenancy-and-auth`) |
| 045 | 2026-11-27 | Font giao diện **Be Vietnam Pro, tự host** qua `@fontsource/be-vietnam-pro` (OFL); không gọi Google Fonts. (`add-tenancy-and-auth`) |
| 046 | 2026-11-27 | `AuditEvent` giữ **1 năm**, như log việc (#019). Việc xoá bản quá hạn chạy nền, làm khi runner có lịch (change `add-schedules`). (`add-tenancy-and-auth`) |
| 047 | 2026-11-27 | Trưởng phòng chỉ thấy **số lượng** nhân viên số của phòng khác; không mở được hồ sơ của phòng khác. (`add-worker-profile`) |
| 048 | 2026-11-27 | Thử việc mặc định **14 ngày**; hết hạn thì **nhắc người quản lý** đề nghị chính thức hoặc gia hạn; worker vẫn ở thử việc tới khi có người quyết. (`add-worker-profile`) |
| 049 | 2026-11-27 | Tên nhân viên số **duy nhất trong công ty** (không tính worker đã nghỉ việc). (`add-worker-profile`) |
| 050 | 2026-11-27 | Ngân sách tháng mặc định **300.000đ** khi thử việc, **800.000đ** khi chính thức. Trưởng phòng đặt được tới **2.000.000đ**; cao hơn do Owner / Admin đặt. Trần này chỉnh được trong cài đặt công ty sau. (`add-worker-profile`) |
| 051 | 2026-11-27 | Owner / Admin cho chính thức được **mà không cần đề nghị**; lịch sử ghi người duyệt. Trưởng phòng chỉ đề nghị. (`add-worker-profile`) |
| 052 | 2026-11-27 | Đổi phòng ban của worker (kể cả đang chính thức): **chỉ Owner / Admin**; giữ nguyên trạng thái, chọn lại người quản lý theo phòng mới, có `AuditEvent`. (`add-worker-profile`) |
| 053 | 2026-11-27 | Người quản lý worker: **bất kỳ ai trong phòng** hoặc Owner / Admin; mặc định là trưởng phòng. Người quản lý nhận cảnh báo và duyệt việc; chỉ trưởng phòng / Owner / Admin đổi trạng thái. (`add-worker-profile`) |
| 054 | 2026-11-27 | **Bắt buộc lý do** khi cho nghỉ việc và khi trả lại đề nghị chính thức; tạm nghỉ không bắt buộc. (`add-worker-profile`) |
| 055 | 2026-11-27 | Thêm **`@types/nodemailer`** (devDependency, MIT, chỉ khai báo kiểu cho `nodemailer`) vào danh sách thư viện được phép. Ma trận quyền mục 1 có thêm hàng **"Đổi thông tin công ty (tên, số điện thoại)"**: Owner và Admin được, Trưởng phòng và Nhân viên không. (`add-tenancy-and-auth`) |
| 056 | 2026-11-27 | Mức rủi ro của kỹ năng (trước khi có quét tự động ở change 11): **hệ thống gợi ý**, người tạo chọn, **Owner / Admin chốt** khi duyệt. Kỹ năng có `scripts/` luôn rủi ro **cao**, không hạ được. (`add-skill-library`) |
| 057 | 2026-11-27 | Giao kỹ năng cho nhân viên số từ **cả hai nơi**: màn kỹ năng ("Giao thêm") và tab Kỹ năng trong hồ sơ nhân viên số, cùng một luật quyền. (`add-skill-library`) |
| 058 | 2026-11-27 | Giao kỹ năng cho worker **chính thức**: Owner / Admin giao thẳng; Trưởng phòng giao thì **chờ Owner / Admin duyệt**. Worker Nháp / Thử việc không cần duyệt. Kỹ năng có script luôn cần duyệt. (`add-skill-library`) |
| 059 | 2026-11-27 | Nhập kỹ năng từ `.zip`: tối đa **25 MB**; chỉ nhận text / markdown / csv / xlsx / docx / pdf / ảnh; script chỉ `.py`. File khác bị từ chối kèm lý do. (`add-skill-library`) |
| 060 | 2026-11-27 | **Không lưu trữ** kỹ năng còn nhân viên số đang dùng: phải gỡ khỏi các worker trước; nút Lưu trữ báo số worker còn dùng và dẫn tới danh sách. (`add-skill-library`) |
| 061 | 2026-11-27 | Trưởng phòng là người có **vai trò Trưởng phòng** trong phòng đó; Owner / Admin **không làm trưởng phòng** trong MVP. Chọn trưởng phòng mới cho phòng đã có trưởng phòng → người cũ thành **Nhân viên của cùng phòng**; bỏ trưởng phòng cũng vậy (báo trước khi lưu). (`add-departments-and-invites`) |
| 062 | 2026-11-27 | Chuyển một Trưởng phòng sang phòng khác → người đó thành **Nhân viên của phòng mới**, phòng cũ không còn trưởng phòng (báo trước khi lưu). (`add-departments-and-invites`) |
| 063 | 2026-11-27 | **Chỉ Owner** đổi vai trò, chuyển phòng, khoá / mở khoá **Owner và Admin** (kể cả gửi lại / huỷ lời mời Owner / Admin); Admin không quản lý Admin khác. (`add-departments-and-invites`) |
| 064 | 2026-11-27 | Lưu trữ phòng ban chỉ khi phòng **không còn ai, kể cả người đã khoá**, và không còn lời mời còn hạn vào phòng đó. Phòng đã lưu trữ không khôi phục trong MVP. (`add-departments-and-invites`) |
| 065 | 2026-11-27 | Mời email đã có tài khoản ở công ty khác: lúc mời **không báo** (không lộ email giữa các công ty); người được mời thấy lỗi khi nhận lời mời. (`add-departments-and-invites`) |
| 066 | 2026-11-27 | Người đã có tài khoản nhưng **chưa có công ty** (Google, đăng ký dở) **nhận được lời mời** khi đăng nhập bằng đúng email trong lời mời. (`add-departments-and-invites`) |
| 067 | 2026-11-27 | Đặt lại mật khẩu xong: **coi như đã xác minh email** và **huỷ mọi phiên cũ** (đường lấy lại email bị người khác đăng ký trước). Link đặt lại có hạn **1 giờ**; giới hạn 3 lần / 15 phút / email và 5 lần / phút / IP. (`add-departments-and-invites`) |
| 068 | 2026-11-27 | Ma trận quyền mục 1 thêm hàng **"Xem danh sách người dùng"** (ghi vào bảng cùng code khi apply, task 1.1): Owner, Admin cả công ty; Trưởng phòng phòng mình; Nhân viên không (khớp #038). Mọi thành viên xem được danh sách phòng ban. (`add-departments-and-invites`) |
| 069 | 2026-11-27 | Trang **Quên mật khẩu / Đặt lại mật khẩu** dựng theo phong cách trang đăng nhập, **không vẽ màn riêng**. (`add-departments-and-invites`) |
| 070 | 2026-11-27 | Khoá tài khoản **không ghi lý do** trong MVP: chỉ lưu ngày khoá, hiện "Đã khoá · dd/mm". (`add-departments-and-invites`) |
| 071 | 2026-11-28 | Báo Owner "credit sắp hết" khi số dư xuống dưới **20% của lần cộng credit gần nhất** (nạp tiền, cộng tay "đã nhận chuyển khoản", hoặc credit dùng thử); báo một lần mỗi lần xuống dưới ngưỡng. Owner chưa đổi được tỉ lệ trong MVP. (`add-llm-gateway-and-credit`) |
| 072 | 2026-11-28 | Sổ credit ghi **từng lần** gọi mô hình; trang Credit **gộp mỗi worker mỗi ngày một dòng**, mở ra xem từng lần. (`add-llm-gateway-and-credit`) |
| 073 | 2026-11-28 | Công ty mới nhận **200.000đ credit dùng thử**, cộng tự động **một lần** khi Owner xác minh email (#033). (`add-llm-gateway-and-credit`) |
| 074 | 2026-11-28 | Trang Credit chỉ hiện **số đã nhân hệ số giá**; không hiện chi phí thật hay hệ số (hệ số ghi trong điều khoản và bảng lương, #025). (`add-llm-gateway-and-credit`) |
| 075 | 2026-11-28 | Tỉ giá USD → VNĐ **chung cho mọi công ty**. Hệ số giá mặc định chung (1,3); platform admin **đặt hệ số riêng cho từng công ty** được. Đổi tỉ giá / hệ số không tính lại giao dịch cũ. (Thay câu "tỉ giá theo công ty" ở architecture.md mục 6.) (`add-llm-gateway-and-credit`) |
| 076 | 2026-11-28 | Platform admin là các email đặt trong **biến môi trường**, đăng nhập **bắt buộc xác thực 2 bước TOTP** (plugin `twoFactor` có sẵn trong Better Auth, không thêm thư viện). Không phải vai trò trong công ty nào. (`add-llm-gateway-and-credit`) |
| 077 | 2026-11-28 | Platform admin chỉ xem **tổng theo công ty** (số dư, đã trừ, số worker, email Owner); không xem tên worker, nội dung việc hay dữ liệu nghiệp vụ. (`add-llm-gateway-and-credit`) |
| 080 | 2026-11-28 | Trang Phòng ban giữ số **"N người chưa có phòng ban"** như spec. Theo ràng buộc mới, chỉ Owner / Admin có thể không có phòng nên con số thực chất đếm Owner / Admin chưa gán phòng. (`add-departments-and-invites`) |
| 081 | 2026-11-28 | Owner / Admin **được gán vào phòng ban** (không bắt buộc, #036). Khi đã gán, họ **tính là người trong phòng** và chặn lưu trữ phòng như mọi thành viên khác (#064). (`add-departments-and-invites`) |
| 082 | 2026-11-28 | **Hạn mức gửi lời mời** theo công ty (chống dùng lời mời để gửi email lừa đảo / rác: số người nhận mỗi ngày cho công ty mới, giới hạn gửi lại) **làm ở change `deploy-staging`**, trước khi mở cho khách thật. 1b chỉ có giới hạn 50 email mỗi lần mời. (`add-departments-and-invites`) |
| 083 | 2026-11-28 | Giới hạn "Quên mật khẩu" **giữ như #067**: quá 3 lần / 15 phút cho một email thì **trả 429**. Chấp nhận rủi ro người lạ làm chậm việc lấy lại mật khẩu tối đa 15 phút. (`add-departments-and-invites`) |
| 084 | 2026-11-28 | **Admin không tự đổi vai trò của mình** (theo #063: Admin không quản lý Admin). Owner tự hạ vai trò được khi còn Owner khác đang hoạt động. (`add-departments-and-invites`) |
| 085 | 2026-11-28 | Change 3 **apply sau change 2** (`add-worker-profile`): `worker_skills` cần bảng worker. ROADMAP: change 3 phụ thuộc `1a, 2`. (`add-skill-library`) |
| 086 | 2026-11-28 | Thêm **`fflate`** (MIT, không phụ thuộc) vào danh sách thư viện được phép, để đọc / ghi `.zip` của kỹ năng (Node và trình duyệt, inflate theo luồng để chặn zip bomb). (`add-skill-library`) |
| 087 | 2026-11-28 | Ma trận quyền mục 1 thêm hàng **"Giao / gỡ skill cho worker"**: Owner, Admin cả công ty; Trưởng phòng phòng mình; Nhân viên không. Hàng "Duyệt skill" gồm cả từ chối version, quay lại version cũ, lưu trữ kỹ năng, duyệt yêu cầu giao. Mọi thành viên xem được thư viện và xuất `.zip`. (Ghi vào bảng cùng code khi apply, task 1.1.) (`add-skill-library`) |
| 088 | 2026-11-28 | Trước khi có kiểm duyệt (change 11), kỹ năng có script **không giao được** cho worker Chính thức / Tạm nghỉ; giao cho worker Nháp / Thử việc thì **luôn chờ Owner / Admin duyệt**. Worker Thử việc lên Chính thức → kỹ năng có script của nó **Tạm khoá** tới khi có kiểm duyệt. (`add-skill-library`) |
| 089 | 2026-11-28 | Giới hạn gói kỹ năng (bổ sung #059): sau giải nén tối đa **50 MB, 200 file**, đường dẫn 200 ký tự, sâu 5 cấp; `SKILL.md` tối đa 200 KB. "Text" = `.md .txt .csv .tsv .json .yaml .yml .xml`; "ảnh" = `.png .jpg .jpeg .webp .gif` (**không nhận SVG**); `.py` chỉ trong `scripts/`. (`add-skill-library`) |
| 090 | 2026-11-28 | Quay lại version cũ = **trỏ lại một version đã từng được duyệt**, không tạo bản sao, không duyệt lại; chỉ Owner / Admin; mọi worker chuyển ngay. (`add-skill-library`) |
| 091 | 2026-11-28 | Từ chối version kỹ năng **bắt buộc lý do** (như #054). (`add-skill-library`) |
| 092 | 2026-11-28 | MVP **chỉ nhập kỹ năng từ `.zip`**; nhập từ thư mục để sau. (`add-skill-library`) |
| 093 | 2026-11-28 | `name` của kỹ năng **cố định sau khi tạo** (đổi = tạo kỹ năng mới), duy nhất trong các kỹ năng chưa lưu trữ của công ty; tên hiển thị lấy từ dòng `#` đầu tiên của `SKILL.md`. (`add-skill-library`) |
| 094 | 2026-11-28 | Gói `.zip` nhận `SKILL.md` ở gốc, **hoặc** đúng một thư mục ở gốc trùng `name` chứa `SKILL.md` (quy ước agentskills); trường hợp khác bị từ chối kèm hướng dẫn. (`add-skill-library`) |
| 095 | 2026-11-28 | Chi phí chỉ biết sau khi gọi xong → lần gọi cuối **trừ đủ**, số dư **được âm** (vd. −150đ); lần cộng credit sau bù vào. Số dư ≤ 0 thì mọi lần gọi mới bị từ chối. (`add-llm-gateway-and-credit`) |
| 096 | 2026-11-28 | Hết credit giữa chừng: việc đang chạy **dừng ở lần gọi mô hình tiếp theo** (không làm nốt), người nhắn nhận "công ty đã hết credit". Lỗ tối đa là một lần gọi. (`add-llm-gateway-and-credit`) |
| 097 | 2026-11-28 | Số trừ credit mỗi lần là số nguyên đồng: **làm tròn xuống, phần lẻ dưới 1 đồng cộng dồn** cho lần sau của công ty; tổng đã trừ = phần nguyên của tổng số tiền bán. (`add-llm-gateway-and-credit`) |
| 098 | 2026-11-28 | Email platform admin **không là thành viên công ty nào** và **không tạo công ty được**; email trong danh sách mà thuộc một công ty thì không vào được màn quản trị. (`add-llm-gateway-and-credit`) |
| 099 | 2026-11-28 | Bật TOTP cho platform admin: **không thêm thư viện mã QR**; hiện khoá bí mật dạng chữ + link `otpauth://` để nhập tay. (`add-llm-gateway-and-credit`) |
| 100 | 2026-11-28 | Quyền quản trị platform **hết sau 12 giờ** kể từ lúc đăng nhập; **không ghi nhớ thiết bị**, nhập mã TOTP mỗi lần đăng nhập. (`add-llm-gateway-and-credit`) |
| 101 | 2026-11-28 | Change 4 chỉ báo **qua email**: "credit sắp hết" gửi Owner; "hết credit" gửi **Owner, Admin và Trưởng phòng** đang hoạt động (rộng hơn FR-13-04). Báo qua app chat để sau. (`add-llm-gateway-and-credit`) |
| 102 | 2026-11-28 | Giá trị ban đầu: tỉ giá **25.400đ / USD**, hệ số giá mặc định **1,30**. Không nạp sẵn giá mô hình; platform admin nhập giá thật. (`add-llm-gateway-and-credit`) |
| 103 | 2026-11-28 | Điều chỉnh credit tay: tối đa **100.000.000đ mỗi lần**, bắt buộc lý do và ghi chú (≤ 200 ký tự), từ chối ghi chú có **từ 9 chữ số liền nhau** trở lên, chặn gửi trùng bằng `Idempotency-Key`. (`add-llm-gateway-and-credit`) |
| 104 | 2026-11-28 | Công ty có từ trước change 4: migration tạo tài khoản credit 0đ và **cấp credit dùng thử** cho công ty đã có Owner xác minh email. (`add-llm-gateway-and-credit`) |
| 105 | 2026-11-28 | **Nhân viên xem (chỉ xem)** hồ sơ worker của phòng mình; phòng khác chỉ thấy **số lượng** như Trưởng phòng (#047). Owner / Admin xem cả công ty. (`add-worker-profile`) |
| 106 | 2026-11-28 | Đường chuyển trạng thái worker: Nháp → Thử việc → Chính thức ⇄ Tạm nghỉ; mọi trạng thái → Nghỉ việc. Trưởng phòng làm được **mọi đường với worker phòng mình trừ lên Chính thức** (chỉ đề nghị). **Không xoá worker**: bỏ bản nháp = Nghỉ việc (vẫn bắt buộc lý do, #054). Cho thử việc cần **mô tả công việc không trống**. (`add-worker-profile`) |
| 107 | 2026-11-28 | **Gia hạn thử việc** thêm **7 hoặc 14 ngày** mỗi lần, không giới hạn số lần; người làm được là người đổi được trạng thái worker (Owner / Admin, Trưởng phòng phòng mình). (`add-worker-profile`) |
| 108 | 2026-11-28 | Lên Chính thức mà ngân sách **vẫn là 300.000đ** (mặc định thử việc) thì **tự lên 800.000đ** (#050); đã chỉnh khác thì giữ nguyên. (`add-worker-profile`) |
| 109 | 2026-11-28 | Ngân sách tháng: số nguyên **0 – 100.000.000đ**. Trưởng phòng **không sửa** ngân sách của worker đang **trên 2.000.000đ** (do Owner / Admin đặt), các trường khác vẫn sửa được. (`add-worker-profile`) |
| 110 | 2026-11-28 | Người quản lý mặc định là trưởng phòng; phòng chưa có trưởng phòng thì là **người tạo**. Người quản lý **bị khoá hoặc chuyển phòng** → worker tự về trưởng phòng hiện tại, không có thì **để trống** ("Chưa có người quản lý"). **Người được giao thử**: tối đa **10**, người đang hoạt động trong phòng hoặc Owner / Admin, mặc định là người quản lý; người đổi được trạng thái thì sửa được danh sách. (`add-worker-profile`) |
| 111 | 2026-11-28 | Ảnh đại diện worker MVP: **chữ cái đầu + một trong 8 màu**; tải ảnh lên để sau. (`add-worker-profile`) |
| 112 | 2026-11-28 | **Không lưu trữ phòng ban còn worker chưa nghỉ việc** (bổ sung #064); worker đã nghỉ việc không chặn và vẫn hiện tên phòng cũ. (`add-worker-profile`) |
| 113 | 2026-11-28 | Ma trận quyền mục 1 thêm hàng **"Xem hồ sơ worker"** (Owner, Admin cả công ty; Trưởng phòng, Nhân viên phòng mình), **"Sửa hồ sơ worker"** (Owner, Admin; Trưởng phòng phòng mình) và **"Đề nghị worker lên chính thức"** (Trưởng phòng phòng mình). "Tạm nghỉ / nghỉ việc" phủ cả đi làm lại và gia hạn thử việc; "Duyệt worker lên chính thức" phủ cả trả lại đề nghị. (Ghi vào bảng cùng code khi apply, task 1.1.) (`add-worker-profile`) |
| 114 | 2026-11-28 | Hết hạn thử việc: change 2 **chỉ báo trên web** (hồ sơ, sơ đồ); email / tin nhắn nhắc người quản lý làm ở change 8 (`add-schedules`). Trưởng phòng **không rút lại** đề nghị chính thức trong MVP; Owner / Admin trả lại. (`add-worker-profile`) |
| 115 | 2026-11-28 | Duyệt (hoặc quay lại) một version **có script** làm phần giao kỹ năng đó của worker Chính thức / Tạm nghỉ chuyển sang **Tạm khoá** trong cùng giao dịch, kèm `AuditEvent worker_skill.suspended` (giữ #088 khi kỹ năng không script được thêm `scripts/`). (`add-skill-library`) |
| 116 | 2026-11-28 | Chi tiết kỹ năng chỉ liệt kê worker mà người xem **được xem hồ sơ** (luật #047); số worker đang giữ kỹ năng (`holderCount`) vẫn đếm đủ để nút Lưu trữ báo đúng. (`add-skill-library`) |
| 117 | 2026-11-28 | `AuditEvent` của phần giao kỹ năng dùng `target_type = worker_skill`, `target_id = "<id worker>:<id kỹ năng>"` để một sự kiện nêu đủ cả hai id kể cả sau khi dòng bị xoá; sự kiện version dùng `target_type = skill_version`. (`add-skill-library`) |
| 118 | 2026-11-28 | Nhập `.zip`: tối đa **30 lần / phút / IP**; `dryRun` có lỗi cũng trả **422** cùng danh sách kiểm tra như lần nhập thật. (`add-skill-library`) |
| 119 | 2026-11-28 | **"Nếu được gán"** (Nhân viên giao việc cho worker Chính thức) = có tên trong **danh sách người được giao thử** của hồ sơ worker (#110); khi worker Chính thức, nhãn đổi thành **"Người được giao việc"**. Không thêm danh sách riêng. (`add-worker-runtime-webchat`) |
| 120 | 2026-11-28 | Trưởng phòng **chỉ giao việc cho worker phòng mình** (`task.assign` của Trưởng phòng đổi sang `own-department`, khớp #047). Ma trận quyền mục 1, hàng "Giao việc cho worker": Trưởng phòng **✓ (phòng mình)**. (Ghi vào bảng cùng code khi apply, task 3.1.) (`add-worker-runtime-webchat`) |
| 121 | 2026-11-28 | Worker **Thử việc** chỉ nhận việc (web chat) từ người có tên trong **danh sách người được giao thử**, **kể cả Owner / Admin** (FR-02-03). Owner / Admin muốn thử thì tự thêm mình vào danh sách; màn hình có gợi ý. (`add-worker-runtime-webchat`) |
| 122 | 2026-11-28 | Change 5 chưa có tool hành động: câu trả lời trong web chat cho chính người được giao thử **không cần duyệt**. Luật "mọi hành động cần duyệt khi Thử việc" (FR-02-03) **thực thi từ change 7** (duyệt việc). (`add-worker-runtime-webchat`) |
| 123 | 2026-11-28 | Giới hạn mỗi `Task` (FR-04-06): **12 bước** (lần gọi mô hình), **180 giây**, **8.000đ**; chung cho mọi worker, đổi bằng biến môi trường của runner. Chi phí kiểm tra **trước mỗi lần gọi**, nên một `Task` vượt tối đa một lần gọi (≤ 2.048 token ra). Chỉnh theo từng worker để sau. (`add-worker-runtime-webchat`) |
| 124 | 2026-11-28 | Gom tin nhắn ngắn liên tiếp (FR-04-07): tin của cùng người trong **5 giây** sau tin trước vào cùng `Task`; cửa sổ đóng sau **30 giây** kể từ tin đầu hoặc khi đủ **20 tin**. (`add-worker-runtime-webchat`) |
| 125 | 2026-11-28 | Tin tới khi worker đang chạy `Task` của cuộc trò chuyện → **tạo `Task` mới, chạy sau** `Task` hiện tại; không chen vào `Task` đang chạy. (`add-worker-runtime-webchat`) |
| 126 | 2026-11-28 | Lịch sử đưa cho mô hình: **30 tin gần nhất** của cuộc trò chuyện đang mở. Có nút **"Cuộc trò chuyện mới"** để bắt đầu lại không mang lịch sử cũ. (`add-worker-runtime-webchat`) |
| 127 | 2026-11-28 | Nội dung web chat **chỉ người trò chuyện đọc được**; Owner / Admin cũng không đọc nội dung (nhận 404). Người quản lý xem log việc (không có nội dung) ở tab "Việc đã làm" của change sau. (`add-worker-runtime-webchat`) |
| 128 | 2026-11-28 | Màn hình web chat làm **bước 0 riêng**: một PR vẽ `docs/design/screens/web-chat.html` trước khi apply nhóm 8 (web) của change 5; nhóm 1–7 apply được ngay. (`add-worker-runtime-webchat`) |
| 129 | 2026-11-28 | Hết ngân sách tháng của worker (#018): người nhắn nhận **câu cố định** (không tốn credit); người quản lý worker nhận **email một lần mỗi worker mỗi tháng** (tháng theo giờ Việt Nam). Báo qua app chat để sau. (`add-worker-runtime-webchat`) |
| 130 | 2026-11-28 | Worker bị cho tạm nghỉ khi `Task` đang chạy → **làm nốt `Task` đó** (giống #018); tin tới sau đó nhận câu "đang tạm nghỉ". Hết credit giữa chừng vẫn theo #096. (`add-worker-runtime-webchat`) |
| 131 | 2026-11-28 | Mô hình của worker: **một mô hình chung** đặt bằng `WORKER_MODEL`, mặc định **`anthropic:claude-sonnet-5-5`**. Mô hình chưa có giá trong bảng giá → `Task` báo lỗi. Chọn mô hình theo từng worker để sau. (`add-worker-runtime-webchat`) |
| 132 | 2026-11-28 | Runner chết giữa chừng: `Task` **không tự chạy lại**; runner ngừng báo còn sống **quá 60 giây** → `Task` sang Lỗi, người nhắn nhận "Việc bị gián đoạn, vui lòng gửi lại." Không bao giờ trừ credit hai lần. (`add-worker-runtime-webchat`) |
| 133 | 2026-11-28 | Web chat: tin văn bản **1–4.000 ký tự**, **20 tin / phút / người**, tối đa **5 kết nối WebSocket mỗi người**. Chưa gửi file. (`add-worker-runtime-webchat`) |
| 134 | 2026-11-28 | `task_messages.task_id` **cho phép NULL**: khi worker không nhận việc, tin của người dùng và câu báo cố định được lưu mà không có `Task`. Mọi tin luôn có `conversation_id`. (`add-worker-runtime-webchat`) |
| 135 | 2026-11-28 | Gửi tin web chat mang **`clientMessageId`** (uuid do web sinh, bắt buộc), duy nhất trong một cuộc trò chuyện. Gửi lại cùng id → trả lại tin đã lưu (**200**), không lưu thêm tin, không tạo `Task` / job mới, không trừ credit. (`add-worker-runtime-webchat`) |
| 136 | 2026-11-28 | Runner tắt (deploy): ngừng nhận việc mới, chờ `Task` đang chạy tới **`TASK_MAX_SECONDS` + 10 giây** rồi thoát; `compose.prod.yaml` đặt **`stop_grace_period: 200s`** cho `runner`. Deploy không làm `Task` đang chạy bị Lỗi. (`add-worker-runtime-webchat`) |
| 137 | 2026-11-28 | `Task` Đang gom quá hạn / Chờ chạy không có việc nào đứng trước mà **quá 2 phút** không đổi trạng thái → đưa lại vào hàng đợi (thay cho 10 phút). Không chạy trùng nhờ chuyển trạng thái có điều kiện. (`add-worker-runtime-webchat`) |
| 138 | 2026-11-28 | `read_skill_file` đọc tối đa **32 KB** mỗi lần; dài hơn thì cắt, kèm dòng "File đã bị cắt, còn N KB chưa đọc." (100 KB gửi lại ở mỗi bước sẽ chạm trần 8.000đ, #123). Prompt caching để sau, khi gateway hỗ trợ. (`add-worker-runtime-webchat`) |
| 139 | 2026-11-28 | Ma trận quyền mục 1, hàng "Giao việc cho worker", **sửa ngay trong PR propose** (không chờ apply): Trưởng phòng ✓ (phòng mình) theo #120; Nhân viên ✓ nếu có tên trong danh sách người được giao việc theo #119. (`add-worker-runtime-webchat`) |
| 140 | 2026-11-28 | MVP **chưa giới hạn số `Task` chạy cùng lúc theo công ty**; `RUNNER_CONCURRENCY` (4) chung toàn hệ thống — rủi ro một công ty chiếm runner được chấp nhận khi còn ít khách. Thêm giới hạn theo công ty (mặc định 2) trước khi tăng `RUNNER_CONCURRENCY` hoặc mở cho nhiều khách. (`add-worker-runtime-webchat`) |
| 141 | 2026-11-28 | Chủ sản phẩm xác nhận **giữ #127**: Owner / Admin không đọc được nội dung web chat của người khác, kể cả khi worker trả lời sai. Xem lại nội dung khi có lý do (kèm `AuditEvent`) để sau nếu khách cần. (`add-worker-runtime-webchat`) |
| 142 | 2026-11-28 | **Tách change 5**: `add-worker-runtime-webchat` gồm nền, runner, runtime, kênh, API và WebSocket (chạy được bằng API + test); màn hình web chat và nút "Trò chuyện" thành change **5b `add-webchat-ui`**, propose sau khi có `docs/design/screens/web-chat.html` (#128). Thay cho câu hỏi tách giữa chừng (Q16). (`add-worker-runtime-webchat`) |
| 143 | 2026-11-28 | **Hạn mức gửi lời mời** (chốt #082): mỗi công ty tối đa **20 người nhận / 24 giờ** khi công ty tạo chưa đủ 7 ngày, **200** sau đó (tính cả gửi lại, theo công ty, không theo người mời); một lời mời **gửi lại tối đa 3 lần**, hai lần gửi cách nhau **ít nhất 10 phút**. Vượt → HTTP 429, không gửi email. Con số là hằng số trong code, đổi số là đổi spec. (`deploy-staging`) |
| 144 | 2026-11-28 | **`/health/ready` vẫn chặn từ ngoài** (Caddy trả 404). Staging kiểm từ ngoài bằng `https://<staging>/health` + chứng chỉ hợp lệ; `/health/ready` kiểm trong mạng nội bộ ở script deploy. Thay cho test "`https://<staging>/health/ready` trả 200" trong ROADMAP. (`deploy-staging`) |
| 145 | 2026-11-28 | **Ảnh Docker build ở GitHub Actions, lưu ở GHCR riêng tư**, tag theo git sha; máy chủ chỉ kéo ảnh (token `read:packages`). Ảnh chỉ chứa code, không dữ liệu / bí mật nên đặt ngoài Việt Nam không trái #011. `compose.prod.yaml` giữ `build:` làm đường lùi. (`deploy-staging`) |
| 146 | 2026-11-29 | Trên Telegram (kênh thật) chỉ worker **Chính thức** nhận việc. Worker Nháp / Thử việc trả câu cố định (Thử việc: "chỉ nhận việc qua web chat"), **kể cả với người được giao thử** (FR-02-03). Gắn bot được cho mọi worker chưa Nghỉ việc. (`add-channel-telegram`) |
| 147 | 2026-11-29 | Gắn / gỡ / kiểm tra lại bot và đăng ký / từ chối nhóm: **chỉ Owner, Admin** (permission `channel.manage`). Trưởng phòng chưa làm được. (`add-channel-telegram`) |
| 148 | 2026-11-29 | **Mã ghép tài khoản**: 8 ký tự (không 0/O/1/I), hết hạn **10 phút**, dùng một lần; tối đa **5 mã / giờ** mỗi tài khoản chat; nhập sai **10 lần / giờ** mỗi thành viên → 429. Web **hiện tên + username Telegram để xác nhận** trước khi ghép; ghép xong bot nhắn xác nhận về Telegram. Mã không bao giờ gửi trong nhóm. (`add-channel-telegram`) |
| 149 | 2026-11-29 | Ghép tài khoản **theo công ty**: một lần ghép dùng cho mọi bot worker của công ty; mỗi thành viên tối đa một tài khoản mỗi kênh; tài khoản chat đã thuộc người khác → 409. Thành viên tự gỡ; Owner / Admin gỡ được của người khác. (`add-channel-telegram`) |
| 150 | 2026-11-29 | Bot vào **nhóm chưa đăng ký** → nhóm vào danh sách chờ, **email Owner + Admin một lần mỗi nhóm**, bot nói **một câu** trong nhóm, không xử lý tin nào (kể cả mention). Owner / Admin đăng ký hoặc từ chối; từ chối / huỷ đăng ký → bot rời nhóm. Đăng ký nhóm **không** cấp quyền giao việc: người trong nhóm vẫn phải đã ghép và có quyền như web chat. (`add-channel-telegram`) |
| 151 | 2026-11-29 | Mention bằng chữ chỉ tới bot khi **tắt privacy mode** → hướng dẫn Admin tắt trước khi thêm bot vào nhóm; hệ thống **cảnh báo, không chặn**. Tin nhóm không gửi cho worker bị **bỏ ngay, không lưu nội dung**. (`add-channel-telegram`) |
| 152 | 2026-11-29 | "Dữ liệu không dành cho cả nhóm" (#017) do **code quyết định theo nhãn nguồn dữ liệu** (`group` / `private`) của tool đã dùng trong `Task`; mô hình chỉ được chọn gửi riêng thêm, không hạ được. Change 6: kỹ năng nhãn `group`; connector (change 9) **mặc định `private`**. Gửi riêng không được (người giao việc chưa Start bot) → nhóm nhận hướng dẫn nhắn riêng, nội dung không vào nhóm. (`add-channel-telegram`) |
| 153 | 2026-11-29 | Giới hạn số bot: BotFather cho **20 bot mỗi tài khoản Telegram** → bot tạo trên **tài khoản Telegram của khách**; khi làm hộ (#022) thì tạo rồi **chuyển quyền sở hữu bot** cho khách. Platform **không giới hạn số bot mỗi công ty** ở MVP; giới hạn tốc độ Telegram tính theo bot. (Đóng mục còn mở ở architecture §12 cho Telegram.) (`add-channel-telegram`) |
| 154 | 2026-11-29 | Worker **Nghỉ việc**: bot **rời mọi nhóm**; chat 1:1 trả "… đã nghỉ việc." tới khi Owner / Admin gỡ bot. Gỡ bot xoá webhook và **xoá token**. (`add-channel-telegram`) |
| 155 | 2026-11-29 | Change 6 chỉ nhận **tin văn bản**; ảnh / file / thoại → câu "chưa đọc được file"; tin đã sửa bỏ qua. Nút duyệt trên Telegram ở change 7. (`add-channel-telegram`) |
| 156 | 2026-11-29 | **Tách change 6**: `add-channel-telegram` gồm DB, adapter, webhook, API, runner, test (demo trên staging bằng API); màn hình "Kênh chat" của worker và "Tài khoản chat" của tôi thành change **6b `add-channel-telegram-ui`**, propose sau khi vẽ `docs/design/screens/channel-connect.html` (chưa có). (`add-channel-telegram`) |
| 157 | 2026-11-29 | **Chống spam thêm bot vào nhóm lạ** (bổ sung #150): mỗi bot tối đa **10 nhóm chờ đăng ký**; quá → bot **rời ngay**, không email, không nói gì; email báo nhóm mới **gom tối đa 1 lần / giờ / công ty**; nhóm chờ quá **7 ngày** → bot tự rời; nhóm đã từ chối bị thêm lại → rời ngay, không báo. (`add-channel-telegram`, review PR #57) |
| 158 | 2026-11-29 | Webhook Telegram **chỉ giới hạn yêu cầu sai secret** (30 / phút theo IP + kênh → 429). Yêu cầu đúng secret **không giới hạn**, vì privacy mode tắt (#151) làm nhóm đông gửi nhiều update và tin không gọi worker bị bỏ ngay. (`add-channel-telegram`, review PR #57) |
| 159 | 2026-11-29 | Mỗi tin worker gửi lên kênh chat có **trạng thái gửi** (`pending` / `delivered` / `failed`) + log lỗi (không nội dung). Lỗi tạm (429, 5xx, mạng) thử lại tối đa 3 lần; lỗi hẳn (bị chặn, chat không còn, token chết, bot đã gỡ) → `failed` ngay, không thử lại, không chạy lại `Task`, không trừ credit thêm. Tin `pending` quá 10 phút → `failed`, **không gửi lại** (thà mất một tin hơn gửi trùng). Màn hình hiện trạng thái ở change 6b. (`add-channel-telegram`, review PR #57) |
| 160 | 2026-11-29 | **File đính kèm của kỹ năng** (`read_skill_file`) nhãn **`private`**: `Task` trong nhóm đọc file đính kèm → câu trả lời gửi riêng. Hướng dẫn chính của kỹ năng (`load_skill`) vẫn `group`. Thay phần "kỹ năng nhãn `group`" của #152 với file đính kèm. Cờ cho file đính kèm dùng trong nhóm theo từng kỹ năng để sau. (`add-channel-telegram`, review PR #57) |
| 161 | 2026-11-29 | Webhook: ghi dấu đã nhận (`channel_updates`) và xử lý update **trong cùng một giao dịch**; lỗi → rollback → trả **5xx** để Telegram gửi lại, lần sau không bị coi là trùng. (`add-channel-telegram`, review PR #57) |
| 162 | 2026-11-29 | Gửi tin Telegram: **mỗi lần gửi kiểm lại kênh còn `active`** (không chỉ dựa vào cache token 5 phút); bot vừa gỡ → không gửi, tin `failed`. (`add-channel-telegram`, review PR #57) |
| 163 | 2026-11-29 | Bot trả lời **người chưa ghép** (hướng dẫn ghép 1:1, câu "nhắn riêng" trong nhóm) **tối đa 1 lần / 30 giây** mỗi bot mỗi người; tin trong khoảng đó không được trả lời. Chống người lạ nhắn dồn dập làm đầy hàng đợi. Bổ sung #148. (`add-channel-telegram`, security review khi apply) |
| 164 | 2026-11-29 | Sửa #159: chỉ **429** và lỗi mạng **chắc chắn chưa gửi** (không kết nối được) được gửi lại. **Hết giờ chờ, 5xx, lỗi lạ → `failed`, không gửi lại**, vì Telegram có thể đã nhận tin (thà mất một tin hơn gửi trùng). (`add-channel-telegram`, security review khi apply) |
| 165 | 2026-11-29 | **Update Telegram lỗi mãi không chặn bot**: lỗi đếm theo `(worker_channel_id, update_id)` ngoài giao dịch xử lý; **sau 5 lần lỗi** update bị bỏ (trả 200, log `telegram update dead_letter`, không nội dung). Ký tự **U+0000** bị bỏ khỏi văn bản và tên khi nhận. Câu trả lời riêng chỉ tới **một phần** → nhóm nhận "đã gửi riêng nhưng chưa gửi được hết", không phải "không gửi riêng được". (`add-channel-telegram`, review PR #58) |
| 166 | 2026-12-01 | Mọi tin web chat (API đọc, API gửi, WebSocket) có **`noticeKind`: `stop` / `warn` / rỗng** do server điền; giao diện tô màu câu báo **chỉ theo trường này**, không đoán từ câu chữ. Mã câu báo chưa được lưu nên suy từ dữ liệu có sẵn, **không migration**: câu báo gắn `Task` `stopped` / `failed` → `stop`; không gắn `Task` (intake từ chối) hoặc `Task` `cancelled` → `warn`; còn lại → rỗng. (`add-webchat-ui`, review PR #61) |
| 167 | 2026-12-01 | **Runner lặp "đang làm…" cho web mỗi 10 giây** tới khi `Task` kết thúc (Telegram giữ 4 giây). Giao diện giữ "đang làm…" tới khi có tin worker / câu báo, chỉ tự ẩn khi **20 giây** không có `typing` mới. (`add-webchat-ui`, review PR #61) |
| 168 | 2026-12-01 | Web chat **đồng bộ `after=` sau mọi lần `subscribed`**, kể cả lần mở đầu tiên, và **đọc lặp từng trang** tới khi trang trả về ít hơn giới hạn — không mất tin tới giữa lúc tải ban đầu và lúc đăng ký, không bị cắt ở 100 tin. (`add-webchat-ui`, review PR #61) |
| 169 | 2026-12-01 | Gửi tin web chat đi qua HTTP, **không chờ WebSocket**: chỉ giữ tin ở "Đang chờ mạng…" khi `navigator.onLine` báo mất mạng; lỗi của chính lệnh gửi → "Gửi lại" (#135). (`add-webchat-ui`, review PR #61) |
| 170 | 2026-12-01 | **Không xem lại cuộc trò chuyện web đã đóng** trong MVP. (`add-webchat-ui`, review PR #61) |
| 171 | 2026-12-01 | Cuộc trò chuyện web trống chỉ hiện **lời chào + hướng dẫn ngắn**, không có nút câu gợi ý. (`add-webchat-ui`, review PR #61) |
| 172 | 2026-12-01 | **Không đếm tin chưa đọc** trong danh sách web chat ở MVP. (`add-webchat-ui`, review PR #61) |
| 173 | 2026-12-01 | Cho phép **`@axe-core/playwright` chỉ làm devDependency** (MPL-2.0, ngoài danh sách MIT / BSD / Apache / ISC): công cụ test, không phát hành cùng sản phẩm, dùng nguyên bản không sửa. Ngoại lệ chỉ cho gói này; ghi vào dòng license trong `CLAUDE.md`. (`add-webchat-ui`, review PR #61) |
| 174 | 2026-12-02 | Quy tắc duyệt là **một câu** "Khi [worker] [hành động] [điều kiện] thì cần [người duyệt] duyệt." Hành động lấy từ **danh mục trong code**; điều kiện chọn trong danh sách của hành động đó (luôn luôn / người nhận ngoài công ty / chỉ với bảng / số lớn hơn ngưỡng), code kiểm tra trên tham số của tool, không hỏi mô hình. Không có biểu thức tự do. Tối đa 20 quy tắc / worker. (`add-approval-inbox`) |
| 175 | 2026-12-02 | Người duyệt là **một nhóm**, ai trong nhóm bấm trước thì tính: người quản lý / trưởng phòng của phòng worker / Owner hoặc Admin / một thành viên cụ thể. Ai thuộc nhóm tính **lúc bấm** theo dữ liệu hiện tại. Nhóm rỗng (chưa có người quản lý, phòng chưa có trưởng phòng, người cụ thể bị khoá) → **Owner hoặc Admin**. (`add-approval-inbox`) |
| 176 | 2026-12-02 | Nhiều quy tắc cùng khớp một hành động → cần **đủ một lần đồng ý của mỗi nhóm** người duyệt khác nhau; một người thuộc nhiều nhóm bấm một lần là đủ các nhóm đó. Một nhóm từ chối = từ chối. (`add-approval-inbox`) |
| 177 | 2026-12-02 | Owner / Admin **không xem, không duyệt thay** việc chờ của nhóm người duyệt khác, trừ khi chính họ thuộc nhóm (kể cả nhóm thay thế #175). (`add-approval-inbox`) |
| 178 | 2026-12-02 | Người duyệt đồng thời là người giao việc **vẫn phải bấm duyệt**. (`add-approval-inbox`) |
| 179 | 2026-12-02 | **Sửa trước khi duyệt** chỉ trên web, chỉ các trường hành động cho phép; gửi / ghi **đúng bản đã sửa**, lưu cả bản của worker và bản đã sửa. Bản sửa được đánh giá lại quy tắc; cần nhóm người duyệt mà người sửa không thuộc → không cho đồng ý (409). Chỉ sửa khi chưa nhóm nào đồng ý (#193). (`add-approval-inbox`) |
| 180 | 2026-12-02 | Lý do từ chối **không bắt buộc** (tối đa 500 ký tự); Telegram từ chối không hỏi lý do. (`add-approval-inbox`) |
| 181 | 2026-12-02 | Người giao việc **không tự huỷ** việc đang chờ duyệt trong MVP. (`add-approval-inbox`) |
| 182 | 2026-12-02 | Báo người duyệt: **Telegram** (nhắn riêng với bot của worker, có nút) khi người đó đã ghép Telegram, worker Chính thức có bot đang hoạt động và gửi được; **không thì email** (chỉ worker, loại hành động, mã, link — không có nội dung). Người duyệt chính là người giao việc qua web chat → **thẻ duyệt** trong cuộc trò chuyện. Nhắc 24 giờ **một lần**, qua đúng đường đã báo. Nút duyệt không bao giờ vào nhóm. (`add-approval-inbox`) |
| 183 | 2026-12-02 | Worker **Nháp / Thử việc**: **mọi tool hành động** (ghi dữ liệu, gửi ra ngoài) cần **người quản lý** duyệt, bất kể quy tắc; quy tắc của worker chỉ có hiệu lực từ Chính thức. Câu trả lời trong chat và tool chỉ đọc **không cần duyệt**. Thay phần "thực thi từ change 7" của #122. (`add-approval-inbox`) |
| 184 | 2026-12-02 | Mỗi hành động rủi ro cao luôn có một quy tắc **Bắt buộc** (mặc định "luôn luôn → người quản lý", có hiệu lực kể cả khi chưa ai lưu). Không xoá được; đổi được người duyệt; điều kiện chỉ thu hẹp theo danh sách của hành động: gửi ra ngoài → "người nhận ngoài công ty"; ghi dữ liệu → chỉ "luôn luôn". **"Ngoài công ty"** = địa chỉ không phải email của thành viên **đang hoạt động** (không thêm cài đặt tên miền). (`add-approval-inbox`) |
| 185 | 2026-12-02 | Sửa quy tắc duyệt: **Owner, Admin** cả công ty; **Trưởng phòng** phòng mình. Người quản lý là Nhân viên **chỉ xem**. Ma trận quyền mục 1 thêm hàng "Sửa quy tắc duyệt của worker" (Owner ✓, Admin ✓, Trưởng phòng ✓ phòng mình, Nhân viên —). (Ghi vào bảng cùng code khi apply, task 1.1 — test ma trận đọc bảng này.) Mỗi lần sửa có `AuditEvent` không chứa ngưỡng / tên bảng. (`add-approval-inbox`) |
| 186 | 2026-12-02 | Hạn duyệt **cố định** cho mọi worker: 24 giờ nhắc một lần, 72 giờ hết hạn → `Task` Đã huỷ, báo người giao việc và người duyệt. Giờ tính theo PostgreSQL, quét mỗi phút. (`add-approval-inbox`) |
| 187 | 2026-12-02 | Hành động cần duyệt **dừng vòng lặp** ở lời gọi đó (mỗi `Task` tối đa một `Approval`, lời gọi sau trong cùng bước không chạy), `Task` sang **Chờ duyệt**. Sau khi duyệt runner **thực hiện đúng nội dung đã duyệt, không gọi lại mô hình**, báo bằng câu cố định; thực hiện lỗi → Lỗi, không chạy lại. `Task` Chờ duyệt **không giữ chỗ** trong cuộc trò chuyện. (`add-approval-inbox`) |
| 188 | 2026-12-02 | Worker sang **Tạm nghỉ / Nghỉ việc** khi có việc chờ duyệt → `Approval` bị huỷ, `Task` Đã huỷ, báo người giao việc. Lên Chính thức khi đang chờ **không đổi** người duyệt đã định. (`add-approval-inbox`) |
| 189 | 2026-12-02 | Change 7 chưa có connector: thêm hành động thử **`demo.send` "Gửi tin thử ra ngoài"** (rủi ro cao, không gửi gì thật) chỉ khi `DEMO_ACTIONS=1`; bật ở production → **không khởi động**. Dùng cho test và kiểm tra tay trên staging. (`add-approval-inbox`) |
| 190 | 2026-12-02 | Chi tiết `Approval` chỉ hiện cho **người thuộc nhóm người duyệt, người giao việc và người đã quyết**; người khác (kể cả Owner / Admin) nhận 404. Nội dung hành động và lý do từ chối **xoá sau 90 ngày** (#019); trạng thái, mã, người quyết, nơi bấm, thời điểm được giữ. Mã việc 4 ký tự, không có `0 O 1 I`, duy nhất trong việc đang chờ của công ty. (`add-approval-inbox`) |
| 191 | 2026-12-02 | **Chạy script của kỹ năng không phải hành động cần duyệt từng lần**: script đã được quét + duyệt tay một lần khi giao kỹ năng (#015, #088). Danh mục hành động của change 7 chỉ có **ghi dữ liệu** và **gửi ra ngoài**. (`add-approval-inbox`, review PR #64) |
| 192 | 2026-12-02 | Telegram: bấm `✅ Đồng ý` **sửa chính tin đó** thành "Chắc chắn đồng ý? Việc này không lấy lại được." với nút `Gửi` / `Thôi` (không gửi tin mới). Chỉ `Gửi` mới quyết Đồng ý (quyền + lần bấm đầu thắng kiểm lúc đó); `Thôi` trả tin về 3 nút. Bước xác nhận không lưu DB. Dữ liệu nút `ap:<uuid>:a|c|x|r`, không chứa nội dung. `❌ Từ chối` vẫn một chạm. (`add-approval-inbox`, review PR #64) |
| 193 | 2026-12-02 | **Sửa trước khi duyệt chỉ khi chưa nhóm người duyệt nào đồng ý**; đã có nhóm đồng ý → 409, ẩn nút Sửa — không bao giờ thực hiện bản mà một nhóm đã đồng ý chưa thấy. Muốn đổi sau đó thì từ chối và giao lại. (`add-approval-inbox`, review PR #64) |
| 194 | 2026-12-02 | **Không tạo `Approval` trùng**: cùng worker, cùng người giao việc, cùng hành động, cùng tham số (sau chuẩn hoá) với `Approval` còn chờ / đã duyệt / đang thực hiện → không tạo, không chạy, mô hình nhận "đã có yêu cầu duyệt <mã>". Kiểm trong code + unique một phần trong DB. Mỗi `Task` đưa cho mô hình danh sách việc đang chờ của cuộc trò chuyện (mã + tóm tắt, dạng dữ liệu). (`add-approval-inbox`, review PR #64) |
| 195 | 2026-12-03 | Lịch chạy là **form**: Hằng ngày / Theo thứ (chọn các thứ) / Hằng tháng (ngày 1–28 hoặc **ngày cuối tháng**) + giờ **bước 15 phút**; luôn **giờ Việt Nam UTC+7**. Không cron, không "mỗi N giờ", không ngày 29–31. Tối đa **10 lịch / worker**, chỉ dẫn 1–2.000 ký tự. (`add-schedules`) |
| 196 | 2026-12-03 | Đặt / sửa / xoá / bật / tắt lịch: **Owner, Admin** cả công ty; **Trưởng phòng** phòng mình; Nhân viên (kể cả người quản lý worker) **chỉ xem** — như #185. Ma trận quyền mục 1 thêm hàng "Đặt lịch chạy của worker" (ghi cùng code khi apply). Mỗi lần đổi có `AuditEvent` không chứa chỉ dẫn. (`add-schedules`) |
| 197 | 2026-12-03 | Việc theo lịch là của **người đặt lịch** (người sửa nội dung lịch gần nhất; bật / tắt không đổi — #204): là người giao việc của `Task` — quyền dữ liệu, duyệt, gửi riêng (#017) như khi người đó nhắn đúng câu chỉ dẫn. Người đó bị khoá / mất quyền giao việc → lần chạy lỗi, lịch tắt ngay (#204). (`add-schedules`) |
| 198 | 2026-12-03 | Nơi nhận kết quả: **web chat của người đặt lịch**, **nhắn riêng người đó trên Telegram** (đã ghép), hoặc **một nhóm đã đăng ký** có bot của worker. Nháp / Thử việc chỉ web chat (FR-02-03, #146). Không có "nhắn riêng người quản lý" (khác bản vẽ PR #68): việc thuộc người đặt lịch. (`add-schedules`) |
| 199 | 2026-12-03 | **Không chạy bù**: Tạm nghỉ, hết credit / hết ngân sách, runner trễ **quá 60 phút**, `Task` trước của cùng lịch còn gom / chờ / chạy (Chờ duyệt không tính) → lần chạy ghi **Bỏ qua** kèm lý do, không tạo `Task`. Nháp: chưa chạy, không ghi. Nghỉ việc: lịch dừng hẳn. Bật lại lịch → lần tới tính từ lúc bật. (`add-schedules`) |
| 200 | 2026-12-03 | Lỗi lịch (Task Lỗi / Đã dừng, hoặc không tạo được Task vì mất quyền / nơi nhận hỏng) → **báo người quản lý mỗi lần**: Telegram riêng khi được, không thì email; không kèm chỉ dẫn / nội dung. **3 lần lỗi liền → tự tắt lịch** và báo (mất quyền: tắt ngay — #204). Bỏ qua, bị từ chối / hết hạn duyệt không tính lỗi. (`add-schedules`) |
| 201 | 2026-12-03 | Mỗi lần chạy là một `Task` như tin nhắn: tính credit, ngân sách, giới hạn bước / chi phí / thời gian, duyệt. **Không có nút "Chạy thử ngay"** trong MVP. (`add-schedules`) |
| 202 | 2026-12-03 | Nhắc hết hạn thử việc (#114): **08:00 giờ Việt Nam** ngày sau ngày hết hạn, **email** người quản lý worker (không Telegram, #146), **một lần mỗi ngày hết hạn**; gia hạn → nhắc lại khi hết hạn mới. (`add-schedules`) |
| 203 | 2026-12-03 | Hạn lưu chạy **hằng đêm 03:30 giờ Việt Nam**: xoá nội dung tin nhắn quá **90 ngày** (#019), `AuditEvent` quá **1 năm** (#046), lần chạy lịch quá 1 năm. Xoá qua **hàm riêng của cơ sở dữ liệu**; kết nối ứng dụng vẫn không sửa / xoá được nhật ký. `Task` / `CostEntry` chưa xoá (sổ credit — quyết ở change 13 / 16). (`add-schedules`) |
| 204 | 2026-12-03 | Người đặt lịch bị khoá / mất quyền giao việc → lần chạy Lỗi và **tắt lịch ngay lần đầu** (không chờ 3 lần, #200), báo người quản lý **một lần** "đã tắt lịch — hãy đặt lại". Người đặt lịch = người sửa giờ / kiểu lặp / chỉ dẫn / nơi nhận gần nhất; **bật / tắt không đổi người đặt lịch** (#197). Bật lại lịch mà người đặt lịch đã mất quyền → từ chối, phải Sửa trước. Lỗi không tạo được `Task` (nơi nhận hỏng) tính vào 3 lần lỗi ngay lúc đến hạn; hết credit / ngân sách kiểm trước, là Bỏ qua. (`add-schedules`, review PR #69) |
| 205 | 2026-12-05 | Đăng xuất **chỉ xong khi máy chủ xác nhận** huỷ phiên, ở mọi nút (khung công ty, quản trị platform kể cả "Đăng nhập lại", trang nhận lời mời); lỗi → **ở lại trang** và báo, kể cả khu quản trị platform (không về /login như trước). Ba loại lỗi báo khác nhau: lỗi mạng (không có phản hồi, hoặc `error` không có mã) / máy chủ từ chối (4xx) / máy chủ lỗi (5xx, dùng "Có lỗi xảy ra. Thử lại sau ít phút."). Câu khi máy chủ từ chối (4xx) đăng xuất: "Máy chủ chưa cho đăng xuất. Tải lại trang bằng địa chỉ chính thức của ứng dụng rồi thử lại; vẫn lỗi thì báo quản trị." Không hiện mã lỗi cho người dùng. Xác minh email: thử lại sau lỗi mạng mà nhận "link đã dùng" thì báo **đã xác minh** (phản hồi lần đầu có thể bị cắt sau khi máy chủ đã xác minh). (`fix-auth-error-messages`, issue #73, PR #74) |
| 206 | 2026-12-05 | **Khung connector** (#007, FR-07-05): mỗi connector là một gói trong `packages/connectors`, khai báo tool **kiểu MCP** (tên, mô tả, tham số JSON Schema, kết quả văn bản) + mức quyền cần (`read` / `draft` / `write`) + nhãn dữ liệu (mặc định `private`, #152). Đăng ký bằng **một dòng** trong danh sách connector của code; runtime, danh mục duyệt, API, giao diện đọc danh sách đó. Chạy trong tiến trình runner; **không** dựng MCP server, không thêm MCP SDK trong MVP. (`add-connector-google-sheets`) |
| 207 | 2026-12-05 | Xác thực Google Sheets: **service account của chính công ty** — Owner / Admin dán khoá JSON (mã hoá, `token_uri` cố định là của Google), chia sẻ từng file cho email service account. **Không** dùng service account chung của platform (công ty khác đăng ký được id file → rò dữ liệu), **không** OAuth trong MVP (scope `spreadsheets` cần Google xác minh app; token theo một người). API chỉ trả "đã cấu hình" + email service account (FR-07-04). Một service account (theo `client_email`) **gắn mãi với công ty đầu tiên** kết nối nó trên toàn platform (bảng `connector_identities` không xoá, kể cả khi gỡ kết nối — file của công ty đó vẫn chia sẻ cho email này trên Google); cùng công ty kết nối lại được; công ty khác dán khoá đó, kể cả khi Thay khoá → 409 "Service account này đã được dùng ở nơi khác — hãy tạo service account riêng cho công ty" (không nêu công ty kia). (`add-connector-google-sheets`) |
| 208 | 2026-12-05 | Mỗi công ty **tối đa một kết nối** mỗi loại connector. Owner / Admin đăng ký **file** bằng link; hệ thống mở thử bằng khoá của công ty, mở được mới lưu (kèm tên file). Thay khoá giữ file và quyền; gỡ kết nối / gỡ file xoá quyền liên quan. (`add-connector-google-sheets`) |
| 209 | 2026-12-05 | `WorkerGrant` = worker × file × mức `read` / `draft` / `write` (mức sau gồm mức trước), mặc định không có. Cấp / đổi / thu hồi: **chỉ Owner, Admin** (Trưởng phòng chưa, xem lại khi có kiểm duyệt ở change 11); ai xem được hồ sơ worker thì xem được quyền. Ma trận quyền mục 1 thêm hàng "Cấp quyền connector cho worker" (Owner ✓, Admin ✓, Trưởng phòng —, Nhân viên —) — ghi vào bảng cùng code khi apply. `AuditEvent` ghi mức cũ / mới, không tên file. (`add-connector-google-sheets`) |
| 210 | 2026-12-05 | **"Soạn nháp" với Sheets** = chỉ ghi vào **trang "Nháp – <tên worker> (<4 ký tự đầu id worker>)"** trong chính file đó (phần id để hai worker trùng tên sau khi cắt / bỏ ký tự không ghi chung trang) (tạo khi ghi lần đầu), không đụng trang khác. Ghi nháp là hành động **rủi ro thường**: không có quy tắc Bắt buộc; worker Nháp / Thử việc vẫn cần người quản lý duyệt (#183). `write` ghi mọi trang, **rủi ro cao**, quy tắc Bắt buộc "luôn luôn" (#184). (`add-connector-google-sheets`) |
| 211 | 2026-12-05 | Quyền connector **kiểm trong code từ cơ sở dữ liệu trước mỗi lần gọi** (không dựa vào danh sách tool đã đưa mô hình). Gọi tool connector **vượt quyền** (file không được cấp, mức thấp hơn, file công ty khác) → không gọi Google, **mọi** lời gọi khác của bước không chạy (kiểm cả bước trước khi quyết; hành động không cần duyệt đứng trước cũng không chạy), `Task` **Lỗi `permission_denied`**, không gọi mô hình thêm, người giao việc nhận câu cố định, **người quản lý worker được báo một lần** (Telegram riêng khi được, không thì email; không tên file, không giá trị), `AuditEvent grant.denied`. `Task` theo lịch bị chặn tính vào chuỗi lỗi liền của lịch (3 lần tự tắt, change 8); người quản lý nhận tin báo lỗi lịch, không thêm tin báo quyền riêng. Tool lạ không thuộc connector nào vẫn chỉ là lỗi cho mô hình (FR-04-03). (`add-connector-google-sheets`) |
| 212 | 2026-12-05 | Sheets: giá trị ô, tên file, tên trang bọc `<data source="sheets:<id file>">`; đọc tối đa **2.000 ô / 32 KB** mỗi lần (giá trị như người dùng thấy, không lộ công thức); ghi luôn **giữ nguyên chữ** (không chạy công thức, không đoán ngày / số), tối đa **200 dòng / 2.000 ô / 5.000 ký tự mỗi ô** mỗi lần. Lỗi Google trả mô hình bằng câu tiếng Việt cố định theo loại, không kèm lỗi thô. (`add-connector-google-sheets`) |
| 213 | 2026-12-05 | Hành động connector **đã duyệt** kiểm lại quyền + kết nối ngay trước khi ghi; mất quyền / kết nối bị gỡ → không ghi, `Approval` Lỗi, `Task` Lỗi `permission_denied`, báo người giao việc (không báo thêm người quản lý). Worker **Nghỉ việc → thu hồi mọi `WorkerGrant`** trong cùng lần chuyển (FR-02-06). (`add-connector-google-sheets`) |
| 214 | 2026-12-05 | Client Google Sheets **viết mỏng bằng `fetch`** + ký JWT service account bằng `node:crypto`; **không** dùng `googleapis` (gói lớn cho 5 lời gọi, khó thay bằng client giả). Không thêm thư viện. (`add-connector-google-sheets`, Harry chốt trên PR #76) |
| 215 | 2026-12-05 | Ghi nháp Sheets khi worker **Nháp / Thử việc vẫn cần người quản lý duyệt** (#183); worker Chính thức chạy ngay trừ khi có quy tắc. (`add-connector-google-sheets`, Harry chốt trên PR #76) |
| 216 | 2026-12-05 | **Trưởng phòng chưa cấp được quyền connector** (kể cả `read`); chỉ Owner / Admin. Xem lại ở change 11 khi có kiểm duyệt mở rộng quyền (FR-09-01). (`add-connector-google-sheets`, Harry chốt trên PR #76) |
| 217 | 2026-12-05 | Connector email MVP dùng **IMAP / SMTP + mật khẩu ứng dụng** (`imapflow`, `nodemailer` — đã trong danh sách thư viện), mẫu máy chủ Gmail / Google Workspace, Zoho và "Khác" (mail hosting VN). **Chưa hỗ trợ hộp thư Microsoft** (Outlook.com, M365): Microsoft đã tắt đăng nhập IMAP / SMTP bằng mật khẩu (Outlook.com từ 16/9/2024) → cần Graph + OAuth, sau MVP. **Không** Gmail API / OAuth trong MVP (scope Gmail bị hạn chế, cần Google thẩm định bảo mật; token theo một người), không domain-wide delegation (quá rộng). Khuyến nghị **hộp thư riêng cho worker**. Một công ty một kết nối email (#208); một địa chỉ email **gắn mãi với công ty đầu tiên** kết nối nó (như #207) → công ty khác: 409 "Hộp thư này đã được dùng ở nơi khác". (`add-connector-email`) |
| 218 | 2026-12-05 | Máy chủ thư do khách nhập chỉ được nối qua **TLS**: IMAP 993, SMTP 465 hoặc 587 + STARTTLS bắt buộc, chứng chỉ hợp lệ. Tên máy chủ phân giải ra địa chỉ nội bộ / loopback / link-local / riêng / dành riêng (kể cả NAT64 `64:ff9b::/96`, 6to4 `2002::/16`, `::/128`) → từ chối (**chống SSRF**), nối đúng IP đã kiểm. Mật khẩu mã hoá; API chỉ trả "đã cấu hình" + địa chỉ + tên máy chủ (FR-07-04). (`add-connector-email`) |
| 219 | 2026-12-05 | "File" của email = **bộ lọc thư** do Owner / Admin tạo: tên + **một thư mục IMAP** (nhãn Gmail là thư mục) + **danh sách người gửi** tuỳ chọn (địa chỉ hoặc `@tênmiền`, ≤ 50; rỗng = mọi người gửi). `WorkerGrant` cấp theo bộ lọc. Thư ngoài bộ lọc → "Không tìm thấy thư này" (như không tồn tại). Bộ lọc người gửi **không** chống giả mạo `From` — chặn thật là quyền + duyệt. Không lọc theo tiêu đề / từ khoá. Thư mục `\All` ("[Gmail]/Tất cả thư") + người gửi trống = cả hộp thư → cảnh báo + xác nhận khi thêm. (`add-connector-email`) |
| 220 | 2026-12-05 | Mức quyền email: `read` = tìm / đọc thư trong bộ lọc (≤ 20 thư mỗi lần, ≤ 90 ngày); `draft` = thêm **tạo thư nháp** trong thư mục Nháp của hộp thư — rủi ro thường, không quy tắc Bắt buộc, worker Nháp / Thử việc vẫn cần người quản lý duyệt (như #215); `write` = thêm **gửi thư**. Đọc **không** đánh dấu đã đọc, không xoá / chuyển / gắn cờ thư. (`add-connector-email`) |
| 221 | 2026-12-05 | "Gửi email" rủi ro cao, quy tắc Bắt buộc **chỉ "luôn luôn"**, **không thu hẹp được** sang "người nhận ngoài công ty" (khác "Gửi tin thử ra ngoài" #184): **mọi lần gửi đều có `Approval`**, mọi trạng thái worker, mọi người nhận. Thẻ duyệt hiện đủ To / Cc, tiêu đề, toàn bộ nội dung (web), đánh dấu người nhận khác tên miền của hộp thư; người duyệt sửa được To / Cc / tiêu đề / nội dung (#179). `From` luôn là hộp thư của công ty. Gửi lỗi sau duyệt → không tự gửi lại. Thư đã gửi chép vào "Đã gửi" khi máy chủ không tự lưu. Header `Auto-Submitted: auto-replied` chỉ khi trả lời thư tự động. Mã thư = `<UIDVALIDITY>-<UID>`; `UIDVALIDITY` đổi → "Không tìm thấy thư" (kể cả khi thực hiện `Approval` trả lời). (`add-connector-email`, review PR #81) |
| 222 | 2026-12-05 | Người gửi, người nhận, tiêu đề, nội dung, tên tệp của thư bọc `<data source="email:<id bộ lọc>">`; HTML chuyển thành chữ (bỏ script / style / ảnh); cắt **32 KB** mỗi thư; dữ liệu email nhãn **riêng tư** (#152). Lỗi máy chủ thư trả mô hình bằng câu tiếng Việt cố định theo loại. (`add-connector-email`) |
| 223 | 2026-12-05 | Tệp đính kèm: khi đọc chỉ đưa **tên, loại, cỡ** — không tải, không đọc nội dung. Thư worker soạn / gửi: **không tệp đính kèm, không BCC**, chữ thuần, 1–20 người nhận To + Cc, tiêu đề ≤ 255 ký tự không xuống dòng, nội dung ≤ 20.000 ký tự; sai → lỗi tham số, không `Approval`. (`add-connector-email`) |
| 224 | 2026-12-05 | Chốt: connector email MVP **IMAP / SMTP + mật khẩu ứng dụng**; Gmail API / OAuth và Microsoft Graph để sau MVP; không có mẫu Outlook.com (#217). (`add-connector-email`, Harry chốt trên PR #81) |
| 225 | 2026-12-05 | Chốt: **thư gửi cho người trong công ty cũng cần duyệt** — quy tắc Bắt buộc của "Gửi email" chỉ "luôn luôn", không thu hẹp được (#221). (`add-connector-email`, Harry chốt trên PR #81) |
| 226 | 2026-12-05 | Chốt: MVP **không đọc nội dung, không gửi kèm tệp đính kèm** — chỉ đưa tên / loại / cỡ (#223). (`add-connector-email`, Harry chốt trên PR #81) |
| 227 | 2026-12-05 | Chốt: **bộ lọc email = thư mục + người gửi**, không lọc theo tiêu đề / từ khoá (#219). (`add-connector-email`, Harry chốt trên PR #81) |
| 228 | 2026-12-05 | Change 11 **chỉ làm API** (dữ liệu, bộ quét, `Review`, theo dõi, email). Màn Kiểm duyệt và hiển thị cảnh báo là **change 11b `add-review-ui`**, làm sau khi vẽ `docs/design/screens/review.html` (như 5 / 5b, 6 / 6b). Tới 11b, web hiện có chạy bình thường với rủi ro thấp / trung bình; rủi ro cao hiện lỗi chung. (`add-review-and-scanner`) |
| 229 | 2026-12-05 | **Bộ quét** `packages/scanner`: quy tắc thuần (không gọi mạng, không gọi mô hình) trong một mảng `RULES`. Quy tắc ban đầu: câu lệnh lừa AI (VI có dấu / không dấu, EN, thẻ giả `</data>`), ký tự ẩn (zero-width, bidi, tag), nơi gửi dữ liệu ra ngoài (IP, rút gọn link, webhook / tunnel / pastebin: cao; link và email ngoài tên miền công ty: trung bình), bí mật lộ (cao, chỉ giữ 4 ký tự đầu), dữ liệu cá nhân CCCD / điện thoại / thẻ (trung bình, che), file chạy được và lệnh nguy hiểm trong script (cao), file nhị phân không quét được (thấp). Thêm quy tắc = file + một dòng `RULES` + câu i18n + test + tăng phiên bản bộ quét; không cho Admin tự sửa quy tắc. (`add-review-and-scanner`) |
| 230 | 2026-12-05 | **Quyền thừa** (FR-09-03) kiểm bằng **quy tắc từ khoá** (danh từ + động từ theo mức, khai báo trong từng connector) trên mô tả công việc + mô tả các kỹ năng của worker; **không hỏi mô hình** (tốn credit, không lặp lại được, mô tả công việc có thể chứa câu lừa). Quyền cao hơn mức cần → phát hiện (cao nếu `write`). (`add-review-and-scanner`) |
| 231 | 2026-12-05 | **Mức rủi ro** của `Review` = mức cao nhất của: phát hiện; quyền `write` (cao), `read` / `draft` (trung bình); script (cao); mức của kỹ năng. Đây là **mức sàn**: người gửi / người duyệt nâng được, không hạ được. Thay phần "hệ thống gợi ý" của #056. (`add-review-and-scanner`) |
| 232 | 2026-12-05 | **Duyệt nhanh** = duyệt một bước, chỉ cho rủi ro thấp / trung bình. **Rủi ro cao** phải: chính người duyệt đã mở chi tiết, xác nhận đã xem từng phát hiện trung bình / cao, ghi chú ≥ 10 ký tự — kiểm trong API (400 nếu thiếu), không chỉ ẩn nút. (`add-review-and-scanner`) |
| 233 | 2026-12-05 | Owner / Admin thao tác trực tiếp (duyệt chính thức, giao kỹ năng, duyệt version, nâng quyền) **vẫn một bước khi rủi ro không cao** — ghi là `Review` duyệt nhanh. Rủi ro cao: hành động xin → **202** kèm id `Review` chờ; hành động quyết → **409 `review_required`**. (`add-review-and-scanner`) |
| 234 | 2026-12-05 | **Tạo `Review`** khi: đề nghị / cho lên Chính thức; giao kỹ năng cho worker Chính thức / Tạm nghỉ (**kể cả Owner / Admin giao**); gửi duyệt version kỹ năng; **nâng** quyền connector cho worker Chính thức / Tạm nghỉ. Hạ / thu hồi quyền và mọi thao tác trên worker Nháp / Thử việc có hiệu lực ngay (được xét khi lên chính thức). Mỗi đối tượng tối đa một `Review` đang chờ; đối tượng đổi → "Đã thay". (`add-review-and-scanner`) |
| 235 | 2026-12-05 | **Thêm bot / đăng ký nhóm chat không tạo `Review`** (bổ sung FR-09-01): đã chỉ Owner / Admin làm (#150, #156), worker Nháp / Thử việc không làm việc trên kênh thật (#146), không có nội dung để quét. Xem lại khi có kênh nói chuyện với khách bên ngoài. (`add-review-and-scanner`) |
| 236 | 2026-12-05 | **Ngưỡng theo dõi sau chính thức** (FR-09-06), đánh giá mỗi giờ, chỉ worker Chính thức, ngày giờ VN: chi phí hôm nay ≥ 50.000đ **và** ≥ 3 × trung bình 7 ngày trước (chưa đủ 3 ngày chính thức: ≥ 30% ngân sách tháng); ≥ 5 `Task` Lỗi / Dừng trong 60 phút (Đã huỷ không tính); ≥ 3 lần bị chặn vượt quyền trong ngày, hoặc gọi tool connector ≥ 50 lần **và** ≥ 3 × trung bình 7 ngày; ≥ 20 tin từ người chưa ghép trong ngày. Hằng số một chỗ, chỉnh khi có số liệu khách đầu. (`add-review-and-scanner`) |
| 237 | 2026-12-05 | Cảnh báo: tối đa **một mỗi loại mỗi worker mỗi ngày**; email người quản lý worker + Owner / Admin (mỗi người một thư; chỉ tên worker, loại, con số, link); gửi lỗi không gửi lại; **không tự cho worker tạm nghỉ**. Owner / Admin / Trưởng phòng (phòng mình) đánh dấu "đã xử lý". (`add-review-and-scanner`) |
| 238 | 2026-12-05 | Giữ nguyên tới change sau: kỹ năng có script **vẫn không giao được** cho worker Chính thức / Tạm nghỉ tới change 15 `add-skill-scripts` (xem script + chạy thử, FR-09-02b; #088); **Trưởng phòng vẫn chưa cấp / xin được quyền connector** (#216). (`add-review-and-scanner`) |
| 239 | 2026-12-05 | Bỏ / thu hẹp quy tắc duyệt việc không Bắt buộc (change 7) của worker Chính thức **không tạo `Review`**: ai sửa được vẫn theo change 7 (gồm Trưởng phòng ở phòng mình), có `AuditEvent`; xem lại sau MVP. Quy tắc Bắt buộc của gửi email (#221) và ghi Sheets vẫn không bỏ được. (`add-review-and-scanner`, Harry chốt trên PR #85) |
| 240 | 2026-12-05 | Mục **Kiểm duyệt** trên thanh bên hiện cho **mọi vai trò** (Trưởng phòng / Nhân viên theo dõi `Review` của mình); **số đang chờ chỉ hiện với Owner / Admin**. (`add-review-ui`, đề xuất trên PR propose — Harry chốt) |
| 241 | 2026-12-05 | Hồ sơ worker có **một tab chung "Kiểm duyệt & cảnh báo"** (cảnh báo + `Review` của worker), chấm đếm cảnh báo chưa xử lý trên tab. (`add-review-ui`, đề xuất trên PR propose — Harry chốt) |
| 242 | 2026-12-05 | **Không có thông báo trong app** cho `Review` / cảnh báo ở 11b: chỉ email (change 11), số chờ ở thanh bên và chấm đếm trên tab. Chuông thông báo xem lại sau MVP. (`add-review-ui`, đề xuất trên PR propose — Harry chốt) |
| 243 | 2026-12-05 | Chi tiết `Review` lên chính thức **không có chỉ số thử việc** (số ngày, số việc, số lần sửa): API chưa có, người duyệt mở hồ sơ worker để xem. (`add-review-ui`, đề xuất trên PR propose — Harry chốt) |
| 244 | 2026-12-05 | Thẻ cảnh báo **không có link "Xem chi phí" / "Xem việc"** và không ghi "đã email ai" (chưa có màn chi phí theo worker; tab Việc đã làm chưa làm). (`add-review-ui`, đề xuất trên PR propose — Harry chốt) |
| 245 | 2026-12-05 | **Nút cũ giữ nguyên** (Lên chính thức, duyệt version, giao / duyệt yêu cầu giao kỹ năng, đổi quyền connector): gặp 202 → "Đã gửi kiểm duyệt", gặp 409 `review_required` → "Việc này cần kiểm duyệt đầy đủ vì rủi ro cao.", cả hai kèm link **Mở kiểm duyệt**. Rủi ro cao chỉ quyết ở màn Kiểm duyệt. (`add-review-ui`, đề xuất trên PR propose — Harry chốt) |
| 246 | 2026-12-06 | **Duyệt trên Zalo** (chốt #021, giữ #192): bot nhắn riêng mã việc, tóm tắt, hạn, link hộp duyệt; trả lời `2 <mã>` = từ chối ngay, một lần gõ, không xác nhận; `1 <mã>` = bot hỏi lại kèm **mã xác nhận 3 số** (HMAC theo khung 5 phút, không lưu gì), `1 <mã> <xác nhận>` mới đồng ý. Mã chỉ tìm trong việc chờ của worker sở hữu bot; quyền kiểm trong code; lệnh không tới mô hình. Câu kết quả **nêu mã + tóm tắt việc** ("Đã từ chối · K7Q2 — <worker> muốn <loại hành động>: <tóm tắt>", "Đã đồng ý" cũng vậy) để thấy ngay nếu gõ nhầm việc. Sai mã xác nhận tối đa 10 lần / giờ / thành viên / bot, **đếm trong DB**. Zalo không sửa được tin cũ → trả lời mã sau khi đã quyết nhận "Việc này đã được xử lý". (`add-channel-zalo-dm`, đề xuất trên PR propose — Harry chốt) |
| 247 | 2026-12-06 | Báo người duyệt theo thứ tự **Telegram (có nút) → Zalo (mã ngắn) → email**; mỗi người một nơi. (`add-channel-zalo-dm`, đề xuất trên PR propose — Harry chốt) |
| 248 | 2026-12-06 | Zalo MVP **chỉ 1:1, chỉ văn bản**: tin nhóm (`chat_type` khác `PRIVATE`) trả 200, không lưu, không trả lời; ảnh / sticker / thoại / file → "chưa đọc được file"; tin "không hỗ trợ" bỏ im; tin link dùng `text` (không có thì `link_url`) như văn bản. (`add-channel-zalo-dm`, đề xuất trên PR propose — Harry chốt) |
| 249 | 2026-12-06 | Tin Zalo **chia ở 2.000 đơn vị UTF-16** bằng `splitText` sẵn có (an toàn dù Zalo đếm theo đơn vị nào), gửi **văn bản thường** (không `parse_mode`). (`add-channel-zalo-dm`, đề xuất trên PR propose — Harry chốt) |
| 250 | 2026-12-06 | Webhook `/webhooks/zalo/{workerChannelId}`: secret 48 ký tự chữ + số, chỉ lưu SHA-256, so `X-Bot-Api-Secret-Token` bằng `timingSafeEqual` trên hai hash; dùng chung giới hạn sai secret, giao dịch một khối, dead-letter với Telegram. Zalo không có `update_id` → khoá chống trùng = 8 byte đầu SHA-256 của `message_id` trong `channel_updates` (không đổi schema). (`add-channel-zalo-dm`, đề xuất trên PR propose — Harry chốt) |
| 251 | 2026-12-06 | Zalo **429 = hết hạn mức tin của tháng**: tin `failed`, **không thử lại**, email Owner / Admin **một lần mỗi tháng mỗi bot**, kênh vẫn hoạt động. 401 → kênh lỗi + email như Telegram. Chỉ lỗi chưa kết nối được mới gửi lại. (`add-channel-zalo-dm`, đề xuất trên PR propose — Harry chốt) |
| 252 | 2026-12-06 | Ghép tài khoản Zalo **theo công ty như Telegram** (một lần dùng cho mọi bot Zalo của công ty), độc lập với bản ghép Telegram — **giả định `from.id` giống nhau giữa các bot**, thử thật ở task 0.2 trước khi code; nếu khác → ghép theo từng bot, sửa spec trước. (`add-channel-zalo-dm`, đề xuất trên PR propose — Harry chốt) |
| 253 | 2026-12-06 | Change 12 **chỉ có API** (như change 6); màn "Kênh chat" / "Tài khoản chat" của change 6b `add-channel-telegram-ui` phải gồm cả Zalo. (`add-channel-zalo-dm`, đề xuất trên PR propose — Harry chốt) |
| 254 | 2026-12-06 | Change 12 **không** cho lịch chạy gửi kết quả lên Zalo và không báo lỗi lịch qua Zalo (vẫn web chat / Telegram / email); thêm sau nếu khách cần. (`add-channel-zalo-dm`, đề xuất trên PR propose — Harry chốt) |
| 255 | 2026-12-06 | Sửa #252: Zalo cấp **id người dùng khác nhau cho mỗi bot** (đã thử) → ghép tài khoản Zalo **theo từng bot**: mã do bot sinh, bản ghép gắn **bot** (`bot_external_id`), **không** gắn lần gắn bot (`worker_channel_id` đổi mỗi lần gắn lại); mỗi thành viên tối đa một bản ghép mỗi bot; bản ghép với bot này không dùng cho bot khác; **gỡ bot giữ bản ghép**, gắn lại cùng bot không phải ghép lại; bot chuyển sang worker khác cùng công ty thì bản ghép đi theo bot (quyền vẫn kiểm theo worker mới). Người duyệt nhận yêu cầu qua Zalo chỉ khi đã ghép với bot của worker tạo việc. (`add-channel-zalo-dm`, thử thật nhóm 0 — `zalo-probe.md`, đề xuất trên PR update — Harry chốt) |
| 256 | 2026-12-06 | Sửa #250: Zalo **không gửi lại** tin khi webhook lỗi (đã thử) → không dùng dead-letter cho Zalo; lỗi xử lý thì rollback và bot nhắn người gửi 1:1 "Có lỗi khi nhận tin, vui lòng gửi lại." (không nội dung, tối đa một lần / phút / chat), **chỉ khi đúng secret** của kênh đang hoạt động — gửi cả cho người chưa ghép vì câu không lộ worker / công ty. Chống trùng theo `message_id` vẫn giữ. (`add-channel-zalo-dm`, thử thật nhóm 0 — `zalo-probe.md`, đề xuất trên PR update — Harry chốt) |
| 257 | 2026-12-06 | Sửa #248: tin link của Zalo **không có chữ đi kèm** (đã thử) → trả câu cố định "Zalo không gửi kèm lời nhắn khi tin có link. Vui lòng gõ yêu cầu không kèm link, hoặc gửi qua web chat.", không `Task`, không lưu link. Worker trên Zalo không nhận được link nào ở change 12. (`add-channel-zalo-dm`, thử thật nhóm 0 — `zalo-probe.md`, đề xuất trên PR update — Harry chốt) |
| 258 | 2026-12-06 | Client Zalo đọc lỗi từ **`error_code` trong phong bì** (Zalo trả HTTP 200 cả khi lỗi). Code tự kiểm URL webhook là `https://` trước `setWebhook` (Zalo nhận cả `http://` và ghi đè webhook đang chạy). Sự kiện `webhook.test` của Zalo: trả 200, bỏ qua. (`add-channel-zalo-dm`, thử thật nhóm 0 — `zalo-probe.md`, đề xuất trên PR update — Harry chốt) |
| 259 | 2026-12-06 | Bot Zalo: tên = `display_name`, username = `account_name` (dạng `bot.XXXXXXXX`). Đã thử: Zalo đếm 2.000 ký tự theo UTF-16 (khớp #249), `typing` hiện ~5 giây. (`add-channel-zalo-dm`, thử thật nhóm 0 — `zalo-probe.md`, đề xuất trên PR update — Harry chốt) |
| 260 | 2026-12-06 | Hạn mức tin / tháng của Zalo Bot Platform **chưa rõ** (tài liệu không nêu); một tài khoản Zalo tạo được ít nhất 2 bot. Hỏi Zalo trước khi viết hướng dẫn cài bot (#022). Tin nhóm Zalo chưa thử (để v0.2). (`add-channel-zalo-dm`, thử thật nhóm 0 — `zalo-probe.md`, đề xuất trên PR update — Harry chốt) |
| 261 | 2026-12-07 | Change 13 **chỉ có API + job** (như change 6, 11); màn Bảng lương / Báo cáo sáng / Định mức theo `payroll.html` là change **13b `add-payroll-ui`**. (`add-payroll-and-morning-report`, đề xuất trên PR propose — Harry chốt) |
| 262 | 2026-12-07 | Bảng lương **truy vấn trực tiếp** `cost_entries` + `tasks` + `approvals` theo tháng giờ VN, **không bảng tổng hợp**. Chi phí worker = Σ tiền bán `CostEntry` làm tròn xuống tới đồng (như ngân sách); tổng phạm vi làm tròn **một lần** trên tổng (lệch < 1đ / dòng so với cộng các dòng). Nêu các hệ số giá đã dùng trong tháng (#025). Xem tối đa **11 tháng trước** (log việc chỉ giữ 1 năm, #019). (`add-payroll-and-morning-report`, đề xuất trên PR propose — Harry chốt) |
| 263 | 2026-12-07 | `CostEntry` không gắn worker → dòng **"Chi phí chung"**, chỉ Owner / Admin thấy và cộng vào tổng công ty; Trưởng phòng không thấy. (`add-payroll-and-morning-report`, đề xuất trên PR propose — Harry chốt) |
| 264 | 2026-12-07 | Số liệu bảng lương: việc theo **thời điểm kết thúc**; Xong; Lỗi + Đã dừng; Đã huỷ không tính; **tỉ lệ phải duyệt = việc Xong có `Approval` / việc Xong**. Phòng ban = **phòng hiện tại** của worker (đổi phòng giữa tháng → cả tháng sang phòng mới); ngân sách = ngân sách hiện tại cả với tháng cũ. Có dòng: worker có phát sinh + mọi worker Thử việc / Chính thức / Tạm nghỉ. (`add-payroll-and-morning-report`, đề xuất trên PR propose — Harry chốt) |
| 265 | 2026-12-07 | **Loại việc = kỹ năng đầu tiên worker nạp bằng `load_skill`** trong `Task` (ghi `tasks.skill_id`); không nạp → "việc khác". Định mức **phút / việc theo từng kỹ năng của worker + một mức mặc định**, số nguyên 1–480; thiếu cả hai → việc tính 0 phút và báo "chưa nhập định mức". Đổi định mức áp dụng lại cho mọi tháng (là ước tính); chi phí không đổi. `Task` trước change 13 tính theo mặc định. (`add-payroll-and-morning-report`, đề xuất trên PR propose — Harry chốt) |
| 266 | 2026-12-07 | Định mức nhập **trên màn Bảng lương** (nút "Định mức giờ công" → hộp thoại); Owner / Admin sửa mọi worker, Trưởng phòng sửa worker phòng mình; có `AuditEvent`. Ma trận quyền thêm hàng "Sửa định mức giờ công" và "Nhận báo cáo sáng" (Owner ✓, Admin ✓, Trưởng phòng ✓ phòng mình, Nhân viên —). (`add-payroll-and-morning-report`, đề xuất trên PR propose — Harry chốt) |
| 267 | 2026-12-07 | **Cảnh báo 80% ngân sách**: sau mỗi `Task` kết thúc có chi phí, chi phí tháng ≥ 80% ngân sách → **email người quản lý worker một lần mỗi worker mỗi tháng** (giờ VN); tăng ngân sách không làm gửi lại; độc lập với email hết ngân sách (#129). Mức ≥ 80% / hết hiện trong bảng lương và báo cáo sáng. (`add-payroll-and-morning-report`, đề xuất trên PR propose — Harry chốt) |
| 268 | 2026-12-07 | **Người nhận báo cáo sáng**: Owner **bật sẵn**; **Admin** và Trưởng phòng **tự bật** (tắt sẵn); mỗi người tự cài cho mình, **Owner / Admin không bật hộ** (kênh là bot Telegram riêng của từng người, bật hộ cũng không chọn được bot thay; Owner / Admin xem được danh sách người nhận để nhắc); Owner / Admin xem danh sách người nhận. Owner / Admin nhận cả công ty, Trưởng phòng **chỉ phòng mình** (không "Chi phí chung", không credit). (`add-payroll-and-morning-report`, đề xuất trên PR propose — Harry chốt) |
| 269 | 2026-12-07 | **Giờ báo cáo sáng**: 06:00 – 10:00 bước 30 phút, **mặc định 08:00** giờ VN; ngày **T2–T6 (mặc định)** / T2–T7 / hằng ngày. Kỳ = các ngày từ sau ngày gửi theo lịch trước tới hết hôm qua (T2 của lịch T2–T6 gồm T6–CN). Đúng một lần mỗi người mỗi ngày; trễ quá 60 phút → bỏ, không gửi bù. (`add-payroll-and-morning-report`, đề xuất trên PR propose — Harry chốt) |
| 270 | 2026-12-07 | **Nội dung báo cáo sáng**: tổng việc Xong, chi phí, giờ tiết kiệm (ước tính) của kỳ; từng worker (tối đa 10, xếp theo chi phí); cảnh báo (ngân sách ≥ 80% / hết, cảnh báo theo dõi chưa xử lý tạo trong kỳ, credit sắp hết / hết — chỉ Owner / Admin); **tối đa 5 việc chờ người nhận duyệt** (hết hạn sớm nhất) có nút; link web. Không có gì → không gửi. Không gọi mô hình, **không tốn credit**. (`add-payroll-and-morning-report`, đề xuất trên PR propose — Harry chốt) |
| 271 | 2026-12-07 | **Kênh báo cáo sáng**: tin riêng từ **bot Telegram người nhận tự chọn** (bot của worker Chính thức trong phạm vi); chưa chọn / Telegram từ chối / bot không dùng được → **email** ngay lần đó (việc chờ duyệt chỉ worker · loại · mã). **Không qua Zalo** (không nút, hạn mức tin #260), không vào nhóm. Gửi thử: dữ liệu thật, không nút, 3 lần / giờ / người. (`add-payroll-and-morning-report`, đề xuất trên PR propose — Harry chốt) |
| 272 | 2026-12-07 | **Nút duyệt trên báo cáo sáng**: bot gửi báo cáo nhận lần bấm cho `Approval` của **worker khác cùng công ty chỉ khi** khớp bản ghi gửi (bot, chat, tin, id việc); quyền vẫn kiểm trong code, Đồng ý vẫn có bước xác nhận (#192); chỉ sửa hàng nút của việc đó, giữ chữ báo cáo. (`add-payroll-and-morning-report`, đề xuất trên PR propose — Harry chốt) |
| 273 | 2026-12-08 | **Xem trước báo cáo sáng** trên tab Báo cáo sáng: route chỉ đọc dựng báo cáo kỳ hiện tại của chính người xem đúng như bản Telegram (kèm mã việc có nút); không gửi, không ghi lần gửi, không tính vào 3 lần gửi thử / giờ, không tốn credit. (`add-payroll-ui`, đề xuất trên PR propose — Harry chốt) |
| 274 | 2026-12-08 | Thẻ tổng chi phí trên bảng lương **so với tháng trước** (phần trăm) khi tháng trước còn trong dải xem được (#262) và có chi phí > 0đ; không thì không hiện. (`add-payroll-ui`, đề xuất trên PR propose — Harry chốt) |
| 275 | 2026-12-08 | **Gửi thử dùng cài đặt đã lưu**: form báo cáo sáng có thay đổi chưa lưu thì nút "Gửi thử ngay" tắt kèm câu "Lưu cài đặt trước khi gửi thử"; không tự lưu. (`add-payroll-ui`, đề xuất trên PR propose — Harry chốt) |
| 276 | 2026-12-08 | Màn báo cáo sáng chỉ ghi **"Đã ghép Telegram"**, không hiện tên Telegram (`@username`) của người nhận. Bỏ so với bản vẽ: ghi chú "Chỉ đọc / tổng hợp" dưới tỉ lệ 0%; dòng "Còn …đ" chỉ khi ngân sách > 0; màn hẹp giữ bảng trong khung cuộn ngang, trang không tràn ngang. (`add-payroll-ui`, đề xuất trên PR propose — Harry chốt) |
| 277 | 2026-12-08 | Change 14 **chỉ có API + job** (như #261) và ô chọn mô hình trợ lý trên màn Giá của platform; màn Trình tạo kỹ năng theo `skill-builder.html` là change **14b `add-skill-builder-ui`**. (`add-skill-builder-vi`, đề xuất trên PR propose #106 — Harry chốt) |
| 278 | 2026-12-08 | **Hỏi lại tối đa 3 lượt, mỗi lượt ≤ 3 câu**, "viết luôn" bất cứ lúc nào; hết lượt thì chỗ thiếu thành `[CẦN BỔ SUNG: <câu hỏi>]`. Khung `SKILL.md` cố định: frontmatter `name` + `description`, `# tiêu đề`, 5 mục **Khi nào dùng · Cần có · Các bước · Không được làm · Kết quả trả về**. Mô hình trả dữ liệu theo khung, **code ghép `SKILL.md`** và kiểm bằng `skill-package`; trả sai thì giữ bản nháp trước. Còn `[CẦN BỔ SUNG` thì lưu được nhưng **không gửi duyệt được (422 kèm số chỗ và tên các mục chứa dấu), áp cho mọi kỹ năng**. (`add-skill-builder-vi`, Harry chốt trên PR #105) |
| 279 | 2026-12-08 | **Dữ liệu giả**: trợ lý tự tạo 2 bộ từ mục "Cần có"; người dùng sửa / xoá / viết thêm, tối đa **5 bộ**, mỗi bộ = tên + tin đầu vào + dữ liệu cho tool, tổng ≤ 8 KB; không lưu cùng kỹ năng. Chạy thử dùng **vòng lặp runtime thật** với kỹ năng nháp; mọi tool connector / hành động / kênh **giả lập** (không `Task`, không `Approval`, không gọi hệ thống ngoài); file đi kèm là file thật; giới hạn mỗi lần như `Task` (#123); mô hình = `WORKER_MODEL`. Kỹ năng có `scripts/` chạy thử không chạy script tới change 15. (`add-skill-builder-vi`, Harry chốt trên PR #105) |
| 280 | 2026-12-08 | **Chi phí trình tạo**: trừ credit công ty, `CostEntry` không gắn worker / `Task` → "Chi phí chung" (#263); không tính là việc của worker nào. Trần mỗi phiên **20.000đ** và **10 lần chạy thử**, kiểm trước mỗi lần gọi (vượt tối đa một lần gọi, như #123); chạm trần / hết credit thì dừng hỏi và chạy thử, vẫn sửa tay và lưu được. Mở phiên cần số dư > 0. (`add-skill-builder-vi`, Harry chốt trên PR #105) |
| 281 | 2026-12-08 | **Không lưu phiên dở** hiểu là: người dùng không mở lại được phiên dở và không giữ gì lâu dài ngoài thứ đã bấm Lưu. Máy chủ **vẫn giữ phiên tạm** (bản nháp, lượt, dữ liệu giả, chi phí, file) để kiểm trần trong code; phiên **xoá khi lưu / bỏ, hoặc sau 2 giờ không thao tác**; mỗi người **tối đa 1 phiên**, mở phiên mới bỏ phiên cũ; chỉ người mở phiên thấy phiên (Owner cũng không). Rời trang khi chưa lưu thì hỏi trước (14b). (`add-skill-builder-vi`, đề xuất trên PR propose #106 — Harry chốt) |
| 282 | 2026-12-08 | **Mô hình của trợ lý** gọi qua `packages/llm`, **platform admin chọn** trên màn Giá trong các mô hình có giá (bảng `platform_settings`, ghi nhật ký platform); chưa chọn thì dùng `WORKER_MODEL` (#131). Chạy thử luôn dùng `WORKER_MODEL`. (`add-skill-builder-vi`, Harry chốt trên PR #105); phần dự phòng và mô hình chạy thử đề xuất trên PR propose #106 — Harry chốt |
| 283 | 2026-12-08 | **Sửa kỹ năng có sẵn bằng trò chuyện** làm luôn ở change 14: bắt đầu từ bản nháp đang mở hoặc version mới nhất → lưu thành bản nháp / version nháp kế tiếp; `name` không đổi (#093); chỉ sửa `SKILL.md`, file đi kèm và `scripts/` giữ nguyên; cùng giới hạn hỏi, chạy thử, trần chi phí. Có người lưu bản mới hơn từ lúc mở phiên → 409. (`add-skill-builder-vi`, Harry chốt trên PR #105) |
| 284 | 2026-12-08 | Trình tạo dùng được cho **mọi vai trò** (như hàng "Tạo / sửa skill (bản nháp)" của ma trận quyền), tối đa **30 lệnh tạo lượt / phút / người**, đếm bằng `perKeyLimit` theo người như web chat (#133); không thêm `@fastify/rate-limit` / `@fastify/multipart` (file đi kèm tải từng file, thân thô). Lưu ghi `AuditEvent` `skill.created_from_builder` / `skill.draft_edited_from_builder` kèm số lần chạy thử và tiền; phiên **kết thúc không lưu** (bỏ, bị thay, hết hạn) mà **đã tiêu > 0đ** ghi `skill_builder.session_ended` (người, tiền, số lần chạy thử); mở phiên và phiên chưa tiêu gì không ghi. (`add-skill-builder-vi`, đề xuất trên PR propose #106 — Harry chốt; nhật ký phiên bỏ theo review PR #106, đếm 30 lệnh / phút trong bộ nhớ như web chat — Harry chốt trên PR #106) |
| 285 | 2026-12-08 | **Hạn mức trình tạo kỹ năng: 100.000đ / người / ngày** (giờ VN), `SKILL_BUILDER_MAX_VND_PER_DAY`, cộng mọi phiên kể cả phiên đã xoá, đếm bền trong `skill_builder_usage` (không xoá theo phiên). Kiểm khi mở phiên và trước mỗi lần gọi cùng trần phiên (#280); vượt tối đa một lần gọi; chạm hạn mức → 409 "Hôm nay bạn đã dùng hết 100.000đ cho trình tạo kỹ năng", vẫn sửa tay và lưu được; không ảnh hưởng người khác. Lý do: trần phiên không chặn mở phiên mới liên tục, `cost_entries` không ghi người. (`add-skill-builder-vi`, Harry chốt trong review PR #106) |
| 286 | 2026-12-09 | Change 15 `add-skill-scripts` chỉ làm **API + job**; màn theo `review-script.html` (xem script, file giả, chạy thử, dừng) và phần `SkillRun` trong chi tiết việc tách sang **15b `add-skill-scripts-ui`** (như #261, #277). (`add-skill-scripts`, đề xuất trên PR propose — Harry chốt) |
| 287 | 2026-12-09 | **Chỉ Anthropic** chạy script ở MVP (code execution + Skills API). Worker có mô hình OpenAI không được khai báo tool chạy script; chạy thử dùng `WORKER_MODEL`, không phải Anthropic → 409 `sandbox_unavailable`. OpenAI để sau. (`add-skill-scripts`, Harry chốt 09/12) |
| 288 | 2026-12-09 | Mỗi lần chạy **tải skill và file vào lên nhà cung cấp, chạy xong xoá** skill + mọi file (kể cả file ra); không dùng lại container giữa các lần. Xoá lỗi → đánh dấu `cleanup_pending`, job hằng đêm thử lại. Bản tải lên đặt tên duy nhất `dw-<runId>` (workspace dùng chung mọi công ty) và chỉ bản đó được viết lại frontmatter cho đúng luật Skills API (không từ `anthropic` / `claude`, không thẻ XML); script và file khác giữ nguyên từng byte. (`add-skill-scripts`, đề xuất trên PR propose — Harry chốt; tên tải lên theo review PR #112) |
| 289 | 2026-12-09 | **Giới hạn mỗi lần chạy**: 120 giây; vào ≤ 5 file / 10 MB; ra ≤ 10 file / 20 MB; log trả mô hình ≤ 4 KB; ≤ 3 lần chạy mỗi `Task`. Hạn của lần chạy = min(120 giây, thời gian còn lại của `Task`). Hằng số trong `packages/core/src/skills/script-limits.ts`. (`add-skill-scripts`, Harry chốt 09/12; số file ra, log, 3 lần / `Task` đề xuất trên PR propose — Harry chốt) |
| 290 | 2026-12-09 | **Quá thời gian** → huỷ lượt đang chạy, không lấy file ra, `SkillRun` `timed_out`, `Task` Lỗi `script_timeout`; **chỉ trừ phần đã dùng**: token của lượt đã xong + thời gian sandbox (Anthropic tối thiểu 5 phút). **Quá dung lượng ra** → không tải file, `output_too_large`, vẫn tính tiền. Giờ miễn phí hằng tháng của Anthropic không trừ vào giá bán. (`add-skill-scripts`, Harry chốt 09/12) |
| 291 | 2026-12-09 | Giá sandbox ở bảng **`sandbox_prices`** (gieo Anthropic $0,05 / giờ, tối thiểu 300 giây; platform admin sửa như `model_prices`). `cost_entries` thêm `kind` (`model` / `sandbox`), `sandbox_price_id`, `sandbox_seconds`; `price_id` nới thành null được kèm CHECK theo `kind`. Tiền bán = giây × giá × tỉ giá × hệ số (#097). (`add-skill-scripts`, đề xuất trên PR propose — Harry chốt) |
| 292 | 2026-12-09 | **Dữ liệu vào sandbox**: worker Chính thức chỉ gửi file văn bản do mô hình viết trong `Task` (từ dữ liệu worker đã đọc được qua tool có kiểm quyền) + file trong gói kỹ năng; worker **Thử việc chỉ dùng file mẫu trong gói kỹ năng, không có `request`** (câu lệnh cố định, để mô hình không chép tin của khách vào sandbox — review PR #112). Chưa nhận file từ kênh chat (để sau). (`add-skill-scripts`, đề xuất trên PR propose — Harry chốt) |
| 293 | 2026-12-09 | **File kết quả** lưu **90 ngày**, trả bằng **link tải trên web**; người tải được: người giao việc, Owner, Admin, Trưởng phòng của phòng worker. Trong nhóm, link gửi riêng như tin riêng tư. (`add-skill-scripts`, đề xuất trên PR propose — Harry chốt) |
| 294 | 2026-12-09 | **Bộ quét script**: danh sách thư viện có sẵn theo sandbox Anthropic; import thư viện ngoài danh sách thành mức **trung bình** "không có sẵn trong sandbox"; thêm mức cao cho `importlib`, `ctypes`, `pickle` / `marshal`, xoá / đổi tên theo đường dẫn tuyệt đối hoặc `..`. `scripts/requirements.txt` **vẫn bị từ chối** (#089; bản vẽ có file này — bỏ). (`add-skill-scripts`, đề xuất trên PR propose — Harry chốt) |
| 295 | 2026-12-09 | **Duyệt đầy đủ version có script** cần thêm: người duyệt đã mở **mọi file `scripts/`** ở lần quét hiện tại và có **≥ 1 lần chạy thử Xong** ở lần quét hiện tại. Dấu đã xem và lần chạy thử gắn `scanRevision`; quét lại (409 `review_changed`) phải xem và chạy lại. Trưởng phòng và người gửi chỉ xem. (`add-skill-scripts`, Harry chốt 09/12) |
| 296 | 2026-12-09 | **Chạy thử**: chỉ Owner / Admin; chỉ file giả tải lên màn kiểm duyệt (không phải `.py`), xoá khi `Review` được quyết hoặc sau 30 ngày chờ; tối đa **10 lần mỗi `Review`**, một lần chạy một lúc; tiền vào **"Chi phí chung"**; có nút dừng (chỉ tính phần đã dùng). Chạy thử không tạo `Task`, `Approval`, tin nhắn hay gọi connector. (`add-skill-scripts`, Harry chốt 09/12) |
| 297 | 2026-12-09 | **Mở giao kỹ năng có script cho worker Chính thức** (thay chặn 409 của #088 / #238 / #115 khi version đã kiểm duyệt script): giao luôn tạo `Review` mức cao; version **đã kiểm duyệt script** thì không chạy thử lại; version có script duyệt trước change 15 tính là chưa kiểm duyệt script. Chính thức hoá chỉ Tạm khoá kỹ năng chưa kiểm duyệt script. (`add-skill-scripts`, Harry chốt 09/12; phần version cũ đề xuất trên PR propose — Harry chốt) |
| 298 | 2026-12-09 | **Skill builder không chạy script** (giữ #283: `scripts/` giữ nguyên khi sửa bằng trò chuyện). `SkillRun` hiện trong chi tiết việc ở 15b vì chưa có màn chi tiết việc; change 15 chỉ trả qua API. (`add-skill-scripts`, Harry chốt 09/12) |
| 299 | 2026-12-09 | **Theo dõi chạy thử trên web: hỏi lại `GET /api/reviews/:id` mỗi 2 giây** khi có lần chạy đang chạy (tắt khi không có, ngừng khi tab ẩn); không thêm WebSocket. **Rời trang không dừng** lần chạy, không hỏi trước khi rời; mở lại thấy đúng trạng thái, Dừng vẫn dùng được. (`add-skill-scripts-ui`, đề xuất trên PR propose #118 — Harry chốt) |
| 300 | 2026-12-09 | **Lỗi và giới hạn chạy thử** hiện câu tiếng Việt, không mã thô: `review_changed` nạp lại như khi duyệt (dấu đã xem / lần chạy cũ thành "Lần quét cũ — không tính"); hết lượt, đang có lần chạy, quá dài, mô hình không chạy được sandbox → **tắt sẵn nút kèm câu**; hết credit → câu + link Nạp credit; file giả sai loại / quá cỡ báo ngay ở khối file. API chi tiết thêm cờ `trialAvailable` để biết trước `sandbox_unavailable`. Lần chạy Xong mà script lỗi (`tool_error`, `execution_time_exceeded`) vẫn tính Xong, ghi rõ "script báo lỗi". (`add-skill-scripts-ui`, đề xuất trên PR propose #118 — Harry chốt) |
| 301 | 2026-12-09 | **Trưởng phòng / người gửi chỉ xem phần script**: **ẩn** (không khoá) nút tải / xoá file giả, Chạy thử, Dừng, Duyệt; thay bằng câu "Chỉ Owner / Admin chạy thử. Bạn xem được kết quả."; vẫn xem script, cờ, diff, file giả (tên, cỡ), kết quả, log và tải file ra của chạy thử. (`add-skill-scripts-ui`, đề xuất trên PR propose #118 — Harry chốt) |
| 302 | 2026-12-09 | **`SkillRun` của việc thật hiện ở tab "Việc đã làm" của hồ sơ worker** (log việc không nội dung, #127): mỗi việc mở ra thấy các lần chạy script (script, trạng thái, thời gian, tiền, file vào / ra, link tải file ra); không có trang chi tiết việc riêng. API mới `GET /api/workers/:id/tasks` (20 việc / trang, không `log_tail`, không nội dung). Xem được: Owner, Admin, Trưởng phòng của phòng worker; Nhân viên không có tab. Vẽ thêm trạng thái tab vào `worker-profile.html` trước khi code tab. (`add-skill-scripts-ui`, đề xuất trên PR propose #118 — Harry chốt) |
| 303 | 2026-12-09 | **Bảng markdown trong web chat** (đang hiện chữ thô) **không làm trong 15b**: khác phạm vi, cần chốt luật an toàn hiển thị markdown; làm ở change 15c (issue #119) sau 15b. (`add-skill-scripts-ui`, đề xuất trên PR propose #118 — Harry chốt) |
| 304 | 2026-12-09 | **Trưởng phòng xem kiểm duyệt version kỹ năng**: giữ luật xem `Review` hiện có — Trưởng phòng chỉ xem `Review` version **do mình gửi** (và `Review` của worker phòng mình); `Review` version do Nhân viên trong phòng gửi trả 404 với Trưởng phòng. Phần script / chạy thử theo cùng luật. Scenario "Trưởng phòng mở Review có script" của 15b sửa câu chữ cho khớp. (`add-skill-scripts-ui`, review PR #120 — Harry chốt) |
| 305 | 2026-12-10 | **Câu lý do dừng trong tab "Việc đã làm"**: không đặt bộ câu mới; dùng chung `STOP_REASON_LABELS` của `@dw/core` (đang dùng cho thẻ cảnh báo, export ra), viết hoa chữ đầu khi hiện ở log việc, để hai nơi không lệch; mã chưa có câu thì thêm vào chính bảng đó. Lý do luôn có trong phần mở của việc (màn hẹp không mất). File vào chỉ hiện tên + cỡ, không link; quá 90 ngày file vào và ra đều ghi "Đã xoá sau 90 ngày". Ngày năm khác ghi kèm năm. (`add-skill-scripts-ui`, review bản vẽ PR #121 — Harry chốt) |
| 306 | 2026-12-10 | **Màn trình tạo kỹ năng (14b)**: trang `/skills/builder` (tạo mới) và `/skills/$id/builder` (sửa), vào từ tab "Kể quy trình bằng tiếng Việt" của thư viện và nút "Sửa bằng trò chuyện" ở chi tiết kỹ năng. Vào trang **không tự mở phiên**: phiên mở khi bấm Bắt đầu / **Bắt đầu sửa**, hai màn này ghi "Nếu đang có phiên trình tạo dở, phiên đó sẽ bị bỏ."; chưa bấm thì không chặn rời trang. Rời trang khi chưa lưu thì hỏi; đồng ý rời trong app thì **bỏ phiên**; tải lại trang luôn về màn Bắt đầu (id phiên không nằm ở URL hay `sessionStorage`, theo #281). Phiên hết hạn 2 giờ: API trả `expiresAt`, web nhắc trước 15 phút; phiên không còn (404) thì báo "hết hạn" nếu đã quá `expiresAt`, còn không thì "đã kết thúc — có thể bạn đã mở trình tạo ở tab hoặc máy khác"; cả hai giữ bản nháp cuối chỉ đọc kèm nút sao chép `SKILL.md`, không tự mở phiên mới. (`add-skill-builder-ui`, đề xuất trên PR propose #123; nút Bắt đầu sửa và câu "kết thúc" theo review PR #123 — Harry chốt trên PR #123) |
| 307 | 2026-12-10 | **Thay đổi so với bản gốc ở phiên sửa**: API trạng thái phiên sửa trả thêm số / trạng thái version gốc và thay đổi theo dòng (dùng lại hàm so dòng của màn kiểm duyệt), để màn hiện "Thay đổi so với v3 +3 −2" như bản vẽ; mọi phiên trả thêm `expiresAt` (lần thao tác cuối + 2 giờ, tính cả lúc runner xong lượt / chạy thử). Không thêm route, bảng hay migration. (`add-skill-builder-ui`, đề xuất trên PR propose #123; `expiresAt` theo review — Harry chốt trên PR #123) |
| 308 | 2026-12-10 | **Chi tiết bản vẽ `skill-builder.html` không làm ở 14b** vì API không có dữ liệu: ghi chú thay đổi gợi ý ở phiên sửa; người tạo và ngày của kỹ năng trùng tên (chỉ hiện tên hiển thị); đường dẫn file trong bước chạy thử (chỉ hiện tên việc); huy hiệu "+2 dòng" sau chạy thử; gợi ý trả lời nhanh (chỉ có "Viết luôn"). "Đúng / Chưa đúng" sau chạy thử chỉ ở web, không gửi gì. (`add-skill-builder-ui`, đề xuất trên PR propose #123 — Harry chốt trên PR #123) |
| 309 | 2026-12-10 | **Change 16 chỉ làm API + job**; màn Nạp credit và "Nạp tiền chờ xác nhận" làm ở **change 16b** sau khi vẽ xong trên `credit.html` / `platform-admin.html` (hiện còn "SẮP CÓ"). Propose khi issue #17 **còn bị chặn** (pháp nhân, điều khoản bán lại — 0.4); code không phụ thuộc hai câu này (số hoá đơn ghi tay, tài khoản nhận qua biến môi trường), nhưng **không bật trên production** (để trống `TOPUP_*` → 503) cho tới khi chốt. (`add-credit-topup`, đề xuất trên PR propose — Harry chốt trên PR #127) |
| 310 | 2026-12-10 | **Lần nạp**: Owner đã xác minh email tạo, số tiền **100.000đ – 100.000.000đ, bội 1.000đ**, tối đa **3 lần chờ** mỗi công ty; Owner huỷ được lần chờ. Mã chuyển khoản **`DW` + 8 ký tự** (chữ in hoa / số, bỏ `I L O U`), ngẫu nhiên, duy nhất toàn platform, không lấy từ tên công ty. API trả **chuỗi VietQR** chuẩn NAPAS tự dựng (không thư viện, không dùng dịch vụ ảnh VietQR bên ngoài); vẽ ảnh QR quyết ở 16b. Tài khoản nhận tiền đặt bằng biến môi trường, không sửa trên web. (`add-credit-topup`, đề xuất trên PR propose — Harry chốt trên PR #127) |
| 311 | 2026-12-10 | **Xác nhận lần nạp**: platform admin nhập **số tiền thực nhận** (có thể khác số yêu cầu), credit cộng theo số đó, **đúng một lần** (khoá dòng + `top_up_id` UNIQUE + khoá chống lặp). Ghi là giao dịch điều chỉnh "Đã nhận chuyển khoản" kèm `top_up_id` (để lùi bản vẫn đọc được lịch sử). Đã xác nhận thì **không huỷ được** — sai thì trừ tay có lý do; tiền về sai mã / vào lần đã huỷ thì tạo lần nạp hộ (#321); đã huỷ thì không xác nhận được. **Không tự huỷ** lần chờ theo thời gian trong MVP. Sau MVP, webhook cổng thanh toán gọi cùng hàm xác nhận. (`add-credit-topup`, đề xuất trên PR propose — Harry chốt trên PR #127) |
| 312 | 2026-12-10 | **Biên nhận** chỉ qua **email** cho mọi Owner đang hoạt động (qua app chat để sau, như #101), gửi sau khi cộng credit; lỗi gửi không ảnh hưởng credit. Số hoá đơn điện tử (1–50 ký tự) platform admin ghi / sửa trên lần nạp đã xác nhận, có nhật ký. (`add-credit-topup`, đề xuất trên PR propose — Harry chốt trên PR #127) |
| 313 | 2026-12-10 | **Sao kê tháng** dạng **CSV** (UTF-8 có BOM cho Excel) cho Owner / Admin: số dư đầu kỳ, dòng cộng kèm mã nạp và số hoá đơn, dòng trừ gộp mỗi worker mỗi ngày, tổng và số dư cuối kỳ; không làm PDF. **Không xoá** `CreditTransaction`, `CostEntry`, lần nạp trong dọn dữ liệu hằng đêm (trả lời phần để dành ở #203); giữ tối thiểu **10 năm** theo Luật Kế toán (VBHN 25/VBHN-VPQH 2025: chứng từ dùng ghi sổ lưu ít nhất 10 năm), kể cả khi người dùng yêu cầu xoá (Luật 91/2025/QH15 Điều 14.2, báo lý do theo Điều 14.5). (`add-credit-topup`, đề xuất trên PR propose; căn cứ luật theo rà soát 2026-12-10 — Harry chốt trên PR #127) |
| 314 | 2026-12-10 | **Thông tin xuất hoá đơn**: Owner khai loại người mua (tổ chức / hộ kinh doanh, hoặc cá nhân), tên, mã số thuế (10 số, 10-3, hoặc 12 số; bắt buộc với tổ chức / hộ kinh doanh), địa chỉ, email nhận hoá đơn; **chưa khai thì chưa tạo được lần nạp**. Mỗi lần nạp **chụp lại** thông tin lúc tạo; sửa sau không đổi lần nạp cũ. Chỉ Owner (và platform admin trên danh sách lần nạp) xem; Admin không xem vì có thể là dữ liệu cá nhân. Lý do: hoá đơn phải ghi thông tin người mua (Nghị định 254/2026/NĐ-CP thay NĐ 123/2020 và 70/2025 từ 1/7/2026). Đây là ngoại lệ có lý do của #077. (`add-credit-topup`, rà soát luật trên PR propose — Harry chốt trên PR #127) |
| 315 | 2026-12-10 | **Ngày nhận tiền**: platform admin nhập ngày tiền về theo sao kê ngân hàng khi xác nhận (không trước ngày tạo, không sau hôm nay); hoá đơn lập theo ngày này (theo bản tóm tắt NĐ 254/2026 Điều 9 khoản 2: thu tiền trước thì lập hoá đơn lúc thu tiền). Danh sách quản trị có bộ lọc **"đã xác nhận, chưa có số hoá đơn"**, ngày tiền về cũ nhất trước. (`add-credit-topup`, rà soát luật trên PR propose — Harry chốt trên PR #127) |
| 316 | 2026-12-10 | **Dữ liệu cá nhân trong nạp tiền**: platform là **bên kiểm soát** với dữ liệu thanh toán / tài khoản. Không lưu số tài khoản hay tên người chuyển, ảnh giấy tờ, sao kê ngân hàng (là dữ liệu nhạy cảm theo NĐ 356/2025 Điều 4.1 i, k — xử lý sẽ mất quyền miễn đánh giá tác động của Luật 91 Điều 38.2); platform admin không dán sao kê vào ghi chú. Lần nạp lưu id người tạo, email đọc lúc xem, thành viên đã gỡ thì không hiện. Mã số thuế, địa chỉ, email nhận hoá đơn không vào log / nhật ký. Căn cứ xử lý: Luật 91 Điều 19.1.d và đ. (`add-credit-topup`, rà soát luật trên PR propose — Harry chốt trên PR #127) |
| 317 | 2026-12-10 | **Hoá đơn credit lập theo lần nạp**, không theo kỳ dùng: nạp credit để dùng dần dịch vụ nền tảng số là thu tiền trước, nên lập hoá đơn tại thời điểm thu tiền (NĐ 254/2026/NĐ-CP). Change 16 giữ thiết kế "ngày nhận tiền = ngày lập hoá đơn" (#315). Trả lời câu 0.4 về hoá đơn theo kỳ dùng. (`add-credit-topup`, giải đáp kế toán Harry gửi 2026-12-10) |
| 318 | 2026-12-10 | **Ngưỡng hoá đơn điện tử của hộ kinh doanh**: từ 01/01/2026, bắt buộc khi doanh thu **từ 1 tỷ đồng/năm** (theo giải đáp: NĐ 141/2026/NĐ-CP và Điều 6 NĐ 254/2026); dưới ngưỡng được đăng ký tự nguyện. Đây là đầu vào cho câu pháp nhân ở 0.4 (câu đó vẫn mở): bán credit cho doanh nghiệp thì khách gần như luôn cần hoá đơn, nên dù chọn hộ kinh doanh cũng nên đăng ký hoá đơn điện tử từ đầu. (giải đáp kế toán Harry gửi 2026-12-10; số nghị định chưa đối chiếu văn bản gốc) |
| 319 | 2026-12-10 | **Platform không dựa vào quyền miễn đánh giá tác động** (Luật 91/2025/QH15 Điều 38.2): coi platform là bên kiểm soát dữ liệu thanh toán và có thể xử lý dữ liệu nhạy cảm, nên **lập và nộp hồ sơ đánh giá tác động xử lý dữ liệu cá nhân trong 60 ngày kể từ ngày đầu xử lý** (Điều 21), tức tính từ ngày có khách thật đầu tiên. Là điều kiện bật production cùng câu pháp nhân (issue #128). Change 16 vẫn thu dữ liệu tối thiểu (#316). (giải đáp pháp lý Harry gửi 2026-12-10; cách đọc thận trọng: NĐ 356/2025 Điều 4.1.k chỉ nêu thông tin tài chính "tại các tổ chức tín dụng, … trung gian thanh toán") |
| 320 | 2026-12-10 | **Xử lý không cần đồng ý và sự cố dữ liệu**: chỉ dùng các căn cứ Điều 19.1 (ở change 16: thực hiện thoả thuận, nghĩa vụ hoá đơn / kế toán); có giới hạn quyền truy cập theo vai trò, nhật ký truy cập và kiểm tra định kỳ (Điều 19.2), không dùng dữ liệu này cho mục đích thương mại khác. **Quy trình sự cố**: phát hiện → cô lập, giữ bằng chứng → **trong 72 giờ** báo Cơ quan chuyên trách bảo vệ dữ liệu cá nhân (Điều 23, mẫu theo NĐ 356 Điều 28) **và** báo chủ thể bị ảnh hưởng → lưu hồ sơ sự cố **tối thiểu 5 năm**. Báo chủ thể trong 72 giờ và lưu 5 năm lấy theo mức chặt của NĐ 356 Điều 8.3 / Điều 29. Viết thành runbook trước khi bật production (issue #128). (giải đáp pháp lý Harry gửi 2026-12-10) |
| 321 | 2026-12-10 | **Tiền về sai mã, thiếu mã hoặc sau khi lần nạp đã huỷ: platform admin tạo lần nạp hộ công ty và xác nhận luôn**, không dùng điều chỉnh tay. Lần nạp hộ chụp thông tin xuất hoá đơn hiện tại (chưa có → 409 `BILLING_PROFILE_REQUIRED`), có mã mới, ngày nhận tiền, ghi chú; số tiền 1đ – 100.000.000đ (mức tối thiểu / bội 1.000đ chỉ cho lần Owner tạo); vào danh sách "chưa có số hoá đơn"; Owner nhận biên nhận. **Điều chỉnh tay không nhận lý do "Đã nhận chuyển khoản" cho giao dịch mới** (dòng cũ giữ); bỏ lựa chọn này khỏi hộp điều chỉnh hiện có. (`add-credit-topup`, review PR #127 — Harry chốt) |
| 322 | 2026-12-10 | **Sửa ngày nhận tiền**: platform admin sửa được khi lần nạp đã xác nhận và **chưa có số hoá đơn**, cùng giới hạn ngày như lúc xác nhận, có nhật ký cấp platform; đã có số hoá đơn thì không sửa. (`add-credit-topup`, review PR #127 — Harry chốt) |
| 323 | 2026-12-10 | **Thứ tự dòng trong sao kê**: xếp theo thời điểm, dòng trừ gộp theo lần trừ cuối của nhóm; trong ngày, nhóm trừ của một worker **tách ra ở mỗi dòng cộng** (trừ 9:00, nạp 10:00, trừ 11:00 → ba dòng), để "Số dư sau" của mỗi dòng đúng sổ. Chỉ áp cho sao kê; lịch sử trên web vẫn gộp nguyên ngày (#072). (`add-credit-topup`, theo review PR #127 — Harry chốt) |
| 324 | 2026-12-10 | **Tab "Kênh chat" cho người xem được worker**: Owner / Admin thấy bản đầy đủ (gắn, kiểm tra lại, gỡ bot, nhóm). Trưởng phòng và Nhân viên xem được worker (`worker.view`) thấy **bản chỉ xem**: tên bot, @username, trạng thái, link ghép tài khoản; không nút, không nhóm, không số nhóm, không ngày gắn / dòng token. Dùng route đọc gọn mới `GET /api/workers/:id/channels`, không có bí mật. (`add-channel-telegram-ui`, review bản vẽ PR #129 — Harry chốt) |
| 325 | 2026-12-10 | **Thẻ bot hiện số nhóm** (đã đăng ký · đang chờ) cho Owner / Admin, đếm từ danh sách nhóm đã tải, không thêm trường API. **Không hiện số người đã ghép** với bot. (`add-channel-telegram-ui`, PR #129 — Harry chốt) |
| 326 | 2026-12-10 | **Không có route "thay token" trong 6b**: token bị thu hồi thì gỡ bot rồi gắn lại; bot Telegram rời mọi nhóm, phải đăng ký lại. Thay token giữ nguyên nhóm để change sau (mục 5). Hộp Gỡ bot nói rõ hậu quả mỗi kênh: Telegram rời mọi nhóm; Zalo giữ bản ghép, gắn lại đúng bot thì dùng tiếp. (`add-channel-telegram-ui`, PR #129 — Harry chốt) |
| 327 | 2026-12-10 | **Huỷ đăng ký nhóm Telegram phải qua hộp xác nhận** (bot rời nhóm ngay, muốn dùng lại phải thêm bot vào nhóm rồi đăng ký lại). (`add-channel-telegram-ui`, PR #129 — Harry chốt) |
| 328 | 2026-12-10 | **Tin gửi lỗi (`delivery_status`) không hiện trong 6b**: lỗi gửi gắn với từng việc chứ không với bot, nên để change sau hiện dấu "gửi lỗi" kèm lý do ở từng việc trong tab "Việc đã làm" (thay lời hứa ở change 6 D1a). Tab Kênh chat chỉ hiện trạng thái bot. (`add-channel-telegram-ui`, PR #130 — Harry chốt) |
| 329 | 2026-12-10 | **Cloud cho staging: VNG Cloud** (chốt #029): vServer + ổ dữ liệu + vStorage (S3-compatible) ở vùng HCM, máy 2 vCPU / 4 GB / 40 GB + ổ dữ liệu 50 GB như design `deploy-staging` D1; Viettel Cloud dự phòng. Kích thước chỉnh được theo bảng giá khi thuê, không cần quyết định mới. (`deploy-staging` Q1 — Harry chốt) |
| 330 | 2026-12-10 | **SMTP staging: dịch vụ email của nhà cung cấp cloud Việt Nam** (chốt #042), kèm SPF / DKIM / DMARC (`p=none` lúc đầu). Nếu VNG Cloud không có SMTP dùng được khi dựng máy thì hỏi lại Harry trước khi chọn dịch vụ email giao dịch khác. (`deploy-staging` Q3 — Harry chốt) |
| 331 | 2026-12-10 | **Người giữ `ENCRYPTION_KEY` và khoá riêng `age`: chỉ Harry**: trình quản lý mật khẩu + một bản in / USB cất riêng, không bao giờ cùng bucket sao lưu (design `deploy-staging` D4). Rủi ro một người giữ ghi trong runbook; thêm người thứ hai khi có nhân sự vận hành. (`deploy-staging` Q4 — Harry chốt) |

### 0.3. Đề xuất chờ chốt

> Claude đề xuất. Harry duyệt → chuyển lên 0.2 với số tiếp theo.
> P-01 … P-09 đã xử lý ngày 2026-11-27 (xem 0.2 #015 – #022).
> P-10 … P-13 đã xử lý ngày 2026-11-27 (xem 0.2 #023 – #026).

Hiện không có đề xuất chờ chốt.

### 0.4. Câu hỏi còn mở

- Tên sản phẩm?
- Mô hình thu tiền và mức giá? (Credit đã chốt ở #016; còn phí theo số worker và hệ số giá.)
- Pháp nhân để nhận tiền và xuất hoá đơn: công ty hay hộ kinh doanh? (Ngưỡng hoá đơn điện tử của hộ kinh doanh: #318. Khi chốt, nhờ kế toán xem thêm Thông tư 91/2026/TT-BTC đi kèm NĐ 254/2026.) Điều khoản của Anthropic / OpenAI có cho bán lại dưới dạng credit trong sản phẩm không — cần kiểm tra.
- 3 khách đầu làm ngành gì? Worker đầu tiên họ muốn tuyển? Họ dùng app chat nào?
- Tên miền cho staging / prod: chưa mua (`deploy-staging` Q2).
- Chuyển dữ liệu ra nước ngoài (gọi mô hình Anthropic / OpenAI, #011): hồ sơ đánh giá tác động chuyển dữ liệu xuyên biên giới (NĐ 356/2025 Điều 17) — cần tư vấn pháp lý. Vai trò bên kiểm soát / bên xử lý và đánh giá tác động đã chốt ở #316, #319, #320.

### 0.5. Phạm vi MVP

**Trong MVP:** mục 3.1 – 3.14.
**Ngoài MVP:** xem mục 5.

---

## 1. Vai trò và quyền

| Vai trò | Là ai | Việc chính |
|---|---|---|
| **Owner** | Chủ DN | Xem toàn bộ, bảng lương, cấu hình công ty, gán Admin |
| **Admin** | Người phụ trách AI | Kiểm duyệt worker/skill, kết nối kênh chat & connector |
| **Manager** | Trưởng phòng | Tuyển & quản lý worker của phòng mình, duyệt việc, đề xuất skill |
| **Member** | Nhân viên | Giao việc cho worker được phép, xem kết quả, đề xuất skill |

### Ma trận quyền (MVP)

| Hành động | Owner | Admin | Manager | Member |
|---|:-:|:-:|:-:|:-:|
| Đổi thông tin công ty (tên, số điện thoại) | ✓ | ✓ | — | — |
| Quản lý phòng ban, người dùng | ✓ | ✓ | — | — |
| Xem danh sách người dùng | ✓ | ✓ | ✓ (phòng mình) | — |
| Tạo worker (bản nháp) | ✓ | ✓ | ✓ (phòng mình) | — |
| Xem hồ sơ worker | ✓ | ✓ | ✓ (phòng mình) | ✓ (phòng mình) |
| Sửa hồ sơ worker | ✓ | ✓ | ✓ (phòng mình) | — |
| Chuyển worker sang thử việc | ✓ | ✓ | ✓ (phòng mình) | — |
| Đề nghị worker lên chính thức | — | — | ✓ (phòng mình) | — |
| Duyệt worker lên chính thức | ✓ | ✓ | — | — |
| Tạm nghỉ / nghỉ việc worker | ✓ | ✓ | ✓ (phòng mình) | — |
| Tạo / sửa skill (bản nháp) | ✓ | ✓ | ✓ | ✓ |
| Duyệt skill (duyệt / từ chối version, quay lại version cũ, lưu trữ, duyệt yêu cầu giao) | ✓ | ✓ | — | — |
| Giao / gỡ skill cho worker | ✓ | ✓ | ✓ (phòng mình) | — |
| Giao việc cho worker | ✓ | ✓ | ✓ (phòng mình) | ✓ (nếu được gán: có tên trong danh sách người được giao việc) |
| Duyệt việc của worker | theo quy tắc duyệt của worker |||
| Sửa quy tắc duyệt của worker (#185) | ✓ | ✓ | ✓ (phòng mình) | — |
| Đặt lịch chạy của worker (#196) | ✓ | ✓ | ✓ (phòng mình) | — |
| Kết nối kênh chat, connector | ✓ | ✓ | — | — |
| Cấp quyền connector cho worker (#209) | ✓ | ✓ | — | — |
| Kiểm duyệt (duyệt / từ chối / quét lại) (#232) | ✓ | ✓ | — | — |
| Xử lý cảnh báo worker (#237) | ✓ | ✓ | ✓ (phòng mình) | — |
| Ghép / gỡ tài khoản chat của mình (#149) | ✓ | ✓ | ✓ | ✓ |
| Nạp credit, xem sao kê | ✓ | ✓ (xem) | — | — |
| Xem bảng lương | ✓ (cả công ty) | ✓ (cả công ty) | ✓ (phòng mình) | — |
| Sửa định mức giờ công (#266) | ✓ | ✓ | ✓ (phòng mình) | — |
| Nhận báo cáo sáng (#268) | ✓ | ✓ | ✓ (phòng mình) | — |
| Xem log việc của worker (#302) | ✓ | ✓ | ✓ (phòng mình) | — |

---

## 2. Thực thể chính

| Thực thể | Mô tả ngắn |
|---|---|
| `Company` | Một khách hàng (tenant). Mọi dữ liệu thuộc đúng một công ty. |
| `Department` | Phòng ban. |
| `User` | Người thật, có vai trò, thuộc phòng ban. |
| `ChannelIdentity` | Tài khoản chat của người dùng (Telegram id, Zalo id) đã ghép với `User`. |
| `Worker` | Digital worker: hồ sơ, trạng thái, người quản lý, ngân sách. |
| `WorkerChannel` | Bot của worker trên một kênh (token, kênh, nhóm được vào). |
| `Skill` / `SkillVersion` | Kỹ năng theo `SKILL.md`; mỗi lần sửa là một version. |
| `WorkerSkill` | Worker được giao skill nào, version nào. |
| `Connector` / `WorkerGrant` | Kết nối ngoài (Google Sheets, email) và quyền của worker trên đó (đọc / nháp / ghi). |
| `Schedule` | Lịch chạy của worker. |
| `Task` | Một việc worker nhận: từ chat, từ lịch. Có trạng thái, kết quả. |
| `Approval` | Yêu cầu duyệt cho một hành động rủi ro. |
| `Review` | Một lần kiểm duyệt worker / skill: kết quả quét, người duyệt, ghi chú. |
| `CostEntry` | Chi phí AI của một lần gọi mô hình: worker, task, token, tiền. |
| `AuditEvent` | Nhật ký hành động (ai, làm gì, khi nào), không chứa nội dung nhạy cảm. |
| `ProviderKey` | API key mô hình AI **của platform** (mã hoá, cấp hệ thống, không thuộc công ty nào). |
| `CreditAccount` | Số dư credit của một công ty (VNĐ). |
| `CreditTransaction` | Mỗi lần cộng / trừ credit: nạp tiền, trừ theo `CostEntry`, điều chỉnh tay. Không sửa, không xoá. |
| `TopUp` | Một lần nạp tiền: số tiền, mã chuyển khoản, trạng thái (chờ / đã xác nhận / huỷ). |
| `SkillRun` | Một lần chạy script của skill trong sandbox: file vào, file ra, thời gian, chi phí. |

---

## 3. Yêu cầu chức năng

> Mỗi yêu cầu có mã `FR-xx-yy`. Kịch bản viết dạng **KHI … THÌ …** để chuyển thẳng sang spec OpenSpec.

### 3.1. Công ty, phòng ban, người dùng (`FR-01`)

- **FR-01-01** Owner đăng ký công ty, trở thành Owner đầu tiên.
- **FR-01-02** Owner / Admin tạo phòng ban, mời người dùng, gán vai trò.
- **FR-01-03** Mọi truy vấn dữ liệu đều lọc theo `Company`.
  - KHI người dùng công ty A gọi API với id của dữ liệu công ty B, THÌ hệ thống trả "không tìm thấy" và ghi `AuditEvent`.

### 3.2. Hồ sơ worker và vòng đời (`FR-02`)

- **FR-02-01** Hồ sơ gồm: tên, ảnh, vai trò (mô tả công việc), phòng ban, người quản lý, ngân sách tháng, mô tả tính cách / giọng văn.
- **FR-02-02** Vòng đời:

```
Nháp ──► Thử việc ──► Chính thức ◄──► Tạm nghỉ
  │          │             │              │
  └──────────┴─────────────┴──────────────┴──► Nghỉ việc (không quay lại)
```

- **FR-02-03** Ở **Thử việc**: worker chỉ làm việc qua web chat với người được chỉ định; **mọi việc** đều cần duyệt; không vào nhóm chat thật.
- **FR-02-04** Lên **Chính thức** cần một `Review` được Admin / Owner duyệt (xem 3.9).
  - KHI Manager bấm "Chính thức hoá" một worker, THÌ hệ thống tạo yêu cầu kiểm duyệt và worker vẫn ở Thử việc cho tới khi Admin duyệt.
- **FR-02-05** **Tạm nghỉ**: worker ngừng nhận việc mới, lịch chạy dừng, bot trả lời "đang tạm nghỉ".
- **FR-02-06** **Nghỉ việc**: thu hồi mọi quyền connector, gỡ bot khỏi mọi kênh, giữ lịch sử để tra cứu.
  - KHI worker chuyển sang Nghỉ việc, THÌ mọi `WorkerGrant` bị thu hồi và mọi tin nhắn tới bot nhận câu trả lời cố định "đã nghỉ việc".
- **FR-02-07** Tạo worker **từ mẫu** (3–5 mẫu có sẵn) hoặc **mô tả công việc bằng tiếng Việt** để AI dựng bản nháp hồ sơ.

### 3.3. Thư viện kỹ năng (`FR-03`)

- **FR-03-01** Skill lưu theo chuẩn Agent Skills: `SKILL.md` (frontmatter `name`, `description` + nội dung) và file đính kèm (mẫu, bảng tham chiếu).
- **FR-03-02** Mỗi lần sửa tạo `SkillVersion` mới. Skill đang dùng chỉ đổi version khi được duyệt.
  - KHI một skill đang được 3 worker dùng có bản sửa mới, THÌ 3 worker vẫn dùng version cũ cho tới khi bản mới được duyệt.
- **FR-03-03** Quay lại version cũ bằng một thao tác.
- **FR-03-04** Có 10 skill mẫu tiếng Việt (vd. lập báo giá, soạn hợp đồng từ mẫu, tóm tắt email, tổng hợp báo cáo ngày).
- **FR-03-05** Nhập skill từ file `.zip` / thư mục; xuất skill ra `.zip`.
- **FR-03-06** (Theo #015) Skill được có thư mục `scripts/`. Skill có script luôn ở mức rủi ro **cao** và chỉ giao được cho worker sau khi qua kiểm duyệt (FR-09).
  - KHI một skill có script được sửa, THÌ version mới bắt buộc qua kiểm duyệt lại trước khi worker dùng.

### 3.4. Chạy worker (`FR-04`)

- **FR-04-01** Một `Task` được tạo khi: người dùng nhắn bot, lịch chạy tới giờ.
- **FR-04-02** Worker nạp skill theo cách **tiết lộ dần**: luôn biết tên + mô tả của mọi skill được giao; chỉ nạp nội dung skill khi cần.
- **FR-04-03** Worker chỉ gọi được connector có `WorkerGrant`, đúng mức quyền.
  - KHI worker có quyền "đọc" Google Sheets mà cố ghi, THÌ thao tác bị chặn, `Task` ghi lỗi quyền, người quản lý được báo.
- **FR-04-04** Hành động có quy tắc duyệt → tạo `Approval`, `Task` chờ, không thực hiện cho tới khi được duyệt.
- **FR-04-05** Mỗi lần gọi mô hình (và mỗi lần chạy script) ghi `CostEntry` và trừ credit của công ty (FR-13).
- **FR-04-06** Giới hạn mỗi `Task`: số bước tối đa, thời gian tối đa, chi phí tối đa. Vượt → dừng và báo.
- **FR-04-07** Gom tin nhắn ngắn liên tiếp (vd. trong 5 giây) của cùng một người thành một `Task`.

### 3.5. Kênh chat (`FR-05`)

- **FR-05-01** Lớp **channel adapter** chung. Mỗi adapter: nhận tin, gửi tin (tự chia tin dài), gửi file, nút bấm, nhận diện người gửi, phân biệt 1:1 / nhóm.
- **FR-05-02** Adapter MVP: **Telegram** (1:1 + nhóm), **Zalo Bot** (1:1), **web chat**.
- **FR-05-03** **Ghép tài khoản**: người lạ nhắn bot lần đầu → nhận mã ghép; người dùng nhập mã trên web để ghép `ChannelIdentity`.
  - KHI người chưa ghép tài khoản nhắn bot, THÌ bot chỉ trả hướng dẫn ghép tài khoản và không tạo `Task`.
- **FR-05-04** Trong nhóm: worker chỉ phản hồi khi được gọi tên (mention) hoặc trả lời tin của worker.
- **FR-05-05** Nhóm được vào phải được Admin đăng ký trước.
  - KHI bot của worker bị thêm vào một nhóm chưa đăng ký, THÌ bot báo Admin và không xử lý tin trong nhóm đó.
- **FR-05-06** (Theo #017) Dữ liệu không phải ai trong nhóm cũng được xem → gửi DM cho người giao việc.
- **FR-05-07** Tin của người khác trong nhóm, file gửi vào nhóm, nội dung email đọc được… luôn đánh dấu là **dữ liệu** khi đưa cho mô hình.

### 3.6. Lịch chạy (`FR-06`)

- **FR-06-01** Đặt lịch theo giờ / ngày / thứ trong tuần, theo giờ Việt Nam.
- **FR-06-02** Mỗi lịch gắn với một chỉ dẫn ("8h sáng: đọc email hỏi giá mới, soạn báo giá nháp, gửi nhóm Kinh doanh").
- **FR-06-03** Lỗi khi chạy theo lịch → báo người quản lý worker.

### 3.7. Connector (`FR-07`)

- **FR-07-01** **Google Sheets**: đọc dải ô, thêm dòng, sửa ô. Quyền theo từng file.
- **FR-07-02** **Email** (IMAP/SMTP hoặc Gmail): đọc thư theo bộ lọc, tạo thư nháp, gửi thư.
- **FR-07-03** Mức quyền: `read` / `draft` / `write`. `write` luôn là rủi ro cao.
- **FR-07-04** Thông tin đăng nhập connector mã hoá, chỉ Admin thấy là "đã cấu hình", không xem lại được giá trị.
- **FR-07-05** Connector viết theo giao diện MCP để thêm connector mới không sửa lõi.

### 3.8. Duyệt việc (`FR-08`)

- **FR-08-01** Quy tắc duyệt gắn với worker: hành động nào, điều kiện nào (vd. "gửi email ra ngoài", "báo giá > 50 triệu"), ai duyệt.
- **FR-08-02** Duyệt được **ngay trong app chat** (Telegram: nút Đồng ý / Từ chối / Sửa; Zalo: theo #021) và trên **hộp duyệt** web.
- **FR-08-03** Quá hạn duyệt (mặc định 24 giờ) → nhắc lại; quá 72 giờ → hủy việc.
- **FR-08-04** Mỗi lần duyệt ghi `AuditEvent`.
  - KHI người không có quyền duyệt bấm nút "Đồng ý", THÌ hệ thống từ chối và báo "bạn không có quyền duyệt việc này".

### 3.9. Kiểm duyệt (`FR-09`)

- **FR-09-01** Kích hoạt khi: worker lên chính thức, thêm skill, sửa skill, mở rộng quyền connector, thêm kênh / nhóm.
- **FR-09-02** **Quét tự động** nội dung skill và cấu hình:
  - câu lệnh lừa AI (prompt injection), ký tự ẩn (zero-width, bidi);
  - URL lạ, địa chỉ gửi dữ liệu ra ngoài;
  - mật khẩu / API key lộ trong file;
  - script trong skill: lệnh hệ thống nguy hiểm, cố truy cập mạng, đọc biến môi trường, ghi ngoài thư mục được phép, thư viện lạ.
- **FR-09-02b** Skill có script: Admin **phải xem nội dung script** (hiển thị trong màn kiểm duyệt) và chạy thử trong sandbox với file giả trước khi duyệt.
- **FR-09-03** **Kiểm tra quyền**: so quyền worker xin với mô tả công việc; cảnh báo quyền thừa (vd. worker "tóm tắt email" xin quyền `write` Sheets).
- **FR-09-04** Phân mức rủi ro: `thấp` (chỉ soạn thảo) / `trung bình` (đọc dữ liệu) / `cao` (ghi, gửi ra ngoài).
- **FR-09-05** Admin xem kết quả, ghi chú, chọn Duyệt / Từ chối. Rủi ro cao không có nút "duyệt nhanh".
- **FR-09-06** **Theo dõi sau chính thức**: cảnh báo khi chi phí ngày tăng vọt, lỗi lặp lại, gọi connector bất thường, người lạ nhắn bot nhiều lần.

### 3.10. Chi phí và bảng lương (`FR-10`)

- **FR-10-01** Tính tiền mỗi lần gọi mô hình theo bảng giá mô hình (cập nhật được), quy ra VNĐ theo tỉ giá cấu hình.
- **FR-10-02** Bảng lương: chi phí theo worker / phòng ban / tháng; số việc hoàn thành; tỉ lệ phải duyệt.
- **FR-10-03** Ngân sách tháng cho từng worker; cảnh báo ở 80%; hết ngân sách → theo #018.
- **FR-10-04** "Giờ công tiết kiệm" = số việc × thời gian ước tính cho mỗi loại việc (người quản lý nhập). Ghi rõ là ước tính.

### 3.11. Báo cáo sáng (`FR-11`)

- **FR-11-01** Gửi cho Owner (và Manager, nếu bật) qua app chat lúc giờ cấu hình.
- **FR-11-02** Nội dung: việc đã làm hôm qua theo worker, chi phí, việc chờ duyệt (có nút duyệt), cảnh báo.

### 3.12. Trình tạo skill tiếng Việt (`FR-12`)

- **FR-12-01** Người dùng kể quy trình bằng tiếng Việt (gõ hoặc dán) → AI hỏi lại chỗ thiếu → sinh `SKILL.md` nháp.
- **FR-12-02** Cho chạy thử skill nháp trên web chat với dữ liệu giả trước khi gửi duyệt.

### 3.13. Credit và nạp tiền (`FR-13`)

- **FR-13-01** Mỗi công ty có một `CreditAccount` (VNĐ, theo #025). Mọi thay đổi số dư đi qua `CreditTransaction`, không sửa trực tiếp.
- **FR-13-02** Trừ credit theo từng `CostEntry` = chi phí thật × hệ số giá (cấu hình được, theo #025).
- **FR-13-03** Nạp tiền theo #023: tạo `TopUp` → hiện mã VietQR + nội dung chuyển khoản riêng → xác nhận → cộng credit → gửi biên nhận.
  - KHI một `TopUp` được xác nhận hai lần, THÌ credit chỉ được cộng một lần.
- **FR-13-04** Số dư dưới ngưỡng (vd. 20%) → báo Owner; số dư bằng 0 → mọi worker ngừng nhận việc mới, báo Owner và Manager.
  - KHI số dư bằng 0, THÌ worker trả lời "công ty đã hết credit" và không gọi mô hình.
- **FR-13-05** Owner xem lịch sử nạp / trừ, tải sao kê theo tháng.
- **FR-13-06** Có **hoá đơn điện tử** cho mỗi lần nạp (MVP: xuất qua phần mềm hoá đơn bên ngoài, ghi số hoá đơn vào `TopUp`).
- **FR-13-07** Màn quản trị cho platform (chỉ Harry): xác nhận / huỷ `TopUp`, điều chỉnh credit có ghi lý do.

### 3.14. Chạy script của skill (`FR-14`)

- **FR-14-01** Theo #024: script chạy trong sandbox của nhà cung cấp mô hình; không có mạng.
- **FR-14-02** Dữ liệu vào sandbox chỉ là file / nội dung worker được phép đọc; kết quả trả về là file, worker gửi qua kênh chat hoặc ghi qua connector (theo quyền).
- **FR-14-03** Mỗi lần chạy ghi `SkillRun`: thời gian, kích thước file, chi phí; giới hạn thời gian và dung lượng.
  - KHI script chạy quá thời gian giới hạn, THÌ bị dừng, `Task` ghi lỗi, credit chỉ trừ phần đã dùng.
- **FR-14-04** Worker ở Thử việc chỉ chạy script với dữ liệu giả.

---

## 4. Yêu cầu phi chức năng

| Mã | Nhóm | Yêu cầu |
|---|---|---|
| NFR-01 | Tách dữ liệu | Mọi bảng nghiệp vụ có `company_id`; bật Row-Level Security ở PostgreSQL làm lớp bảo vệ thứ hai. |
| NFR-02 | Bí mật | API key của platform (`ProviderKey`), token bot, mật khẩu connector mã hoá khi lưu (AES-256-GCM, khoá ngoài DB). Không ghi vào log. |
| NFR-03 | Quyền riêng tư | Che dữ liệu cá nhân (CCCD, số điện thoại, số tài khoản) trong log và `AuditEvent`. Thời gian lưu theo #019. |
| NFR-04 | Pháp lý | Tuân thủ Luật Bảo vệ dữ liệu cá nhân 2025 (Luật 91/2025/QH15) và Nghị định hướng dẫn; dữ liệu lưu ở Việt Nam (#011); trang điều khoản nêu rõ việc gửi nội dung tới nhà cung cấp mô hình AI ở nước ngoài; hợp đồng xử lý dữ liệu với khách. |
| NFR-05 | Độ tin cậy | Việc chạy nền qua hàng đợi; thử lại khi lỗi mạng; không chạy trùng một `Task`. |
| NFR-06 | Phản hồi | Bot báo "đang làm…" trong vòng 3 giây sau khi nhận việc. |
| NFR-07 | Ngôn ngữ | Giao diện tiếng Việt (theo #020). |
| NFR-08 | Truy vết | Mọi hành động quản trị và mọi hành động rủi ro của worker có `AuditEvent`. |
| NFR-09 | Phụ thuộc | Không khoá vào một hãng mô hình: lớp gọi mô hình đổi được nhà cung cấp. |
| NFR-10 | Chi phí vận hành | MVP chạy được trên 1 máy chủ + 1 PostgreSQL. |

---

## 5. Ngoài phạm vi MVP

| Hạng mục | Dự kiến |
|---|---|
| Zalo nhóm | v0.2, khi API ổn định |
| Connector Google Drive (theo file / thư mục, #47) | v0.2 |
| Nhận việc theo sự kiện (email đến, dòng mới trong Sheet) | v0.2 |
| KPI chi tiết, đánh giá hàng tháng tự động | v0.2 |
| Kênh Messenger, Lark, Slack, Teams | v0.3, theo yêu cầu khách |
| Connector phần mềm kế toán, CRM (MISA, KiotViet, #47) | v0.3 |
| Hỗ trợ External MCP Server & kết nối DB nội bộ an toàn (#47) | v0.3 |
| Worker phối hợp với nhau | v0.3 |
| Đồng bộ skill ra Claude Code / Codex / ChatGPT | Sau v0.3 |
| Worker nói chuyện với khách hàng bên ngoài (Zalo OA, Facebook Page) | Sau v0.3 |
| Cổng thanh toán tự động (PayOS / VNPay / MoMo), xuất hoá đơn tự động | Sau MVP |
| Thay token bot (Telegram / Zalo) mà giữ nguyên nhóm đã đăng ký (#326) | Sau 6b, khi khách cần |
| Đọc bot (GET) trả cảnh báo "Chưa nhận tin thử" của Zalo, không chỉ khi gắn / Kiểm tra lại (review PR #131) | Sau 6b, khi khách cần |
| Khách dùng API key của mình (BYOK) | Chưa quyết (#016) |
| Chợ worker / skill công khai | Chưa quyết |
