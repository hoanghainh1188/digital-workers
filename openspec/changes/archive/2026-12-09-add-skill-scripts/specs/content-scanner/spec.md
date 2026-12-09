## ADDED Requirements

### Requirement: Thư viện không có sẵn trong sandbox
Trong script, nhập thư viện không thuộc danh sách cho phép SHALL thành phát hiện mức **trung bình** "thư viện không có sẵn trong sandbox", nêu tên thư viện. Danh sách cho phép MUST gồm thư viện chuẩn an toàn của Python và các thư viện có sẵn trong sandbox của nhà cung cấp. Danh sách nằm trong code, có test. Thư viện chạy lệnh hệ thống hoặc truy cập mạng vẫn bị gắn cờ mức cao như trước.

#### Scenario: Thư viện không có trong sandbox
- **WHEN** `scripts/tao_phieu.py` có `import qrcode`
- **THEN** có phát hiện mức trung bình "thư viện không có sẵn trong sandbox: qrcode" ở đúng dòng đó

#### Scenario: Thư viện có sẵn trong sandbox
- **WHEN** `scripts/tao_phieu.py` có `from reportlab.pdfgen import canvas` và `import pandas`
- **THEN** không có phát hiện thư viện nào cho hai dòng đó

## MODIFIED Requirements

### Requirement: Script và lệnh nguy hiểm
Kỹ năng có file trong `scripts/` SHALL luôn có phát hiện mức cao "có file chạy được". Trong script, bộ quét MUST gắn cờ mức cao: chạy lệnh hệ thống; `eval` / `exec`; nạp code động hoặc gọi thẳng bộ nhớ (`importlib`, `ctypes`, `pickle`, `marshal`); truy cập mạng; đọc biến môi trường; mở, xoá hoặc đổi tên file theo đường dẫn tuyệt đối hoặc có `..`.

#### Scenario: Script gọi mạng
- **WHEN** `scripts/doi_chieu.py` có `import requests`
- **THEN** có phát hiện "có file chạy được" và phát hiện truy cập mạng, đều mức cao

#### Scenario: Script chỉ tính toán
- **WHEN** `scripts/tinh.py` chỉ dùng `csv` và `decimal`
- **THEN** chỉ có phát hiện "có file chạy được"

#### Scenario: Script nạp code động
- **WHEN** `scripts/tinh.py` có `import importlib` hoặc `pickle.loads(du_lieu)`
- **THEN** có phát hiện mức cao ở dòng đó

#### Scenario: Script xoá file ngoài thư mục
- **WHEN** `scripts/don.py` có `os.remove("/etc/hosts")` hoặc `shutil.rmtree("../")`
- **THEN** có phát hiện mức cao về đường dẫn ngoài thư mục ở dòng đó
