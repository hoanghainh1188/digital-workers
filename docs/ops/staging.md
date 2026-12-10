# Runbook: staging

> Change `deploy-staging` (5a). Dựng lại staging từ đầu chỉ bằng file này cùng các bí mật giữ ngoài máy chủ.
> Quyết định: 0.2 #011 (dữ liệu ở Việt Nam), #029 + #329 (VNG Cloud), #143–#145, #330 (SMTP), #331 (người giữ khoá).
> **Không ghi giá trị bí mật vào file này.** Chỉ ghi chúng nằm ở đâu.

## 0. Tóm tắt

| Mục | Giá trị |
|---|---|
| Nhà cung cấp | **VNG Cloud** (#329). Viettel Cloud dự phòng. |
| Vùng | Hồ Chí Minh (HCM) cho máy ảo, ổ dữ liệu và bucket |
| Máy ảo (vServer) | 2 vCPU / 4 GB RAM / 40 GB ổ hệ thống, Ubuntu 24.04 LTS, IP tĩnh |
| Ổ dữ liệu | 50 GB, gắn vào `/var/lib/docker/volumes` (chứa `pgdata`) |
| Bucket (vStorage, S3-compatible) | `dw-staging-backup`, riêng tư |
| Tên miền | `staging.<tên miền>`: **chưa mua** (Q2). Điền khi có. |
| SMTP | Dịch vụ email của nhà cung cấp cloud Việt Nam (#330) |
| Người giữ khoá | Chỉ Harry (#331) |
| IP SSH được phép | `<IP của Harry>`: điền khi dựng máy |
| Thư mục làm việc | `/opt/dw/staging` (user `deploy`) |
| Ảnh Docker | `ghcr.io/<owner>/dw-{api,runner,caddy}:<git sha>` (GHCR riêng tư, #145) |

## 1. Bí mật nằm ở đâu

| Bí mật | Nơi giữ | Ghi chú |
|---|---|---|
| `ENCRYPTION_KEY` | Trình quản lý mật khẩu của Harry + một bản in / USB cất riêng | Mất khoá = mất mọi API key và token đã mã hoá. Không bao giờ để cùng bucket sao lưu. |
| Khoá riêng `age` (giải mã sao lưu) | Như trên | Máy chủ chỉ có khoá **công khai** (`BACKUP_AGE_RECIPIENT`). |
| `.env.prod` (mật khẩu DB, `BETTER_AUTH_SECRET`, SMTP…) | `/opt/dw/staging/.env.prod`, quyền `600`, chủ `deploy`; bản sao trong trình quản lý mật khẩu | Không commit, không vào ảnh, không vào bản sao lưu. |
| Token GHCR `read:packages` | `~deploy/.docker/config.json` trên máy chủ | Chỉ quyền đọc gói. |
| Khoá truy cập vStorage | `~deploy/.config/rclone/rclone.conf`, quyền `600` | Khoá chỉ dùng cho bucket sao lưu. |
| Khoá SSH | Máy Harry (`~/.ssh`) | Máy chủ không nhận mật khẩu. |

## 2. Dựng máy (tasks 5.2–5.4)

### 2.1 Trên bảng điều khiển VNG Cloud

1. Tạo **vServer** ở vùng HCM: Ubuntu 24.04, 2 vCPU / 4 GB, ổ hệ thống 40 GB, gắn khoá SSH của Harry, cấp **IP tĩnh**.
2. Tạo **ổ dữ liệu** 50 GB cùng vùng và gắn vào vServer.
3. Tạo **security group** gắn vào vServer:

   | Hướng | Giao thức | Cổng | Nguồn |
   |---|---|---|---|
   | vào | tcp | 80, 443 | mọi nơi |
   | vào | udp | 443 | mọi nơi |
   | vào | tcp | 22 | chỉ IP trong bảng mục 0 |
   | ra | tất cả | tất cả | mọi nơi |

4. Tạo bucket **vStorage** `dw-staging-backup` (riêng tư) ở vùng HCM, cùng một khoá truy cập chỉ dùng cho bucket này.
5. Đối chiếu bảng điều khiển với mục 0 (vùng, kích thước, luật cổng). Ghi ngày dựng vào mục 7.

### 2.2 Trên máy chủ (đăng nhập bằng user quản trị mặc định)

```bash
# Gói hệ thống
sudo apt update && sudo apt -y upgrade
sudo apt -y install ufw age rclone unattended-upgrades
sudo dpkg-reconfigure -plow unattended-upgrades

# Docker Engine + compose plugin từ repo chính thức của Docker (docs.docker.com/engine/install/ubuntu)

# Ổ dữ liệu → thư mục volume của Docker (thay /dev/vdb bằng tên ổ thật, xem `lsblk`)
sudo systemctl stop docker
sudo mkfs.ext4 -L dwdata /dev/vdb
echo 'LABEL=dwdata /var/lib/docker/volumes ext4 defaults,nofail 0 2' | sudo tee -a /etc/fstab
sudo mkdir -p /var/lib/docker/volumes && sudo mount -a
sudo systemctl start docker

# User deploy: trong nhóm docker, không sudo đầy đủ
sudo adduser --disabled-password --gecos '' deploy
sudo usermod -aG docker deploy
sudo install -d -o deploy -g deploy -m 700 /home/deploy/.ssh
# chép khoá công khai SSH của Harry vào /home/deploy/.ssh/authorized_keys (600, chủ deploy)
sudo install -d -o deploy -g deploy -m 750 /opt/dw/staging

# Tường lửa lớp trong (security group vẫn là lớp quyết định: Docker vượt qua ufw)
sudo ufw default deny incoming
sudo ufw allow 80/tcp && sudo ufw allow 443/tcp && sudo ufw allow 443/udp
sudo ufw allow from <IP của Harry> to any port 22 proto tcp
sudo ufw enable
```

`/etc/ssh/sshd_config.d/10-dw.conf`:

```
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitRootLogin no
AllowUsers deploy <user quản trị>
```

`sudo systemctl reload ssh`. **Kiểm tra:** từ máy Harry, `ssh -o PreferredAuthentications=password deploy@<IP>` phải bị từ chối.

### 2.3 Tên miền, email, bí mật

1. DNS: bản ghi `A` `staging.<tên miền>` → IP tĩnh.
2. Email (#330): bật SMTP của nhà cung cấp, xác minh tên miền gửi. Thêm bản ghi **SPF**, **DKIM**, **DMARC** (`p=none` lúc đầu) theo hướng dẫn của dịch vụ.
3. Trên máy Harry, tạo cặp khoá `age`: `age-keygen -o dw-staging-backup.key`. Cất **khoá riêng** vào trình quản lý mật khẩu và bản in / USB, rồi xoá file trên đĩa. Khoá công khai (`age1…`) đưa vào `backup.env`.
4. Sinh `ENCRYPTION_KEY` (`openssl rand -base64 32`) và các mật khẩu khác. Cất vào trình quản lý mật khẩu **trước** khi dùng.
5. Trên máy chủ, user `deploy`, trong `/opt/dw/staging`:
   - `.env.prod` từ `.env.prod.example`, điền giá trị:
     - `COMPOSE_PROJECT_NAME=dw-staging`
     - `IMAGE_REPO=ghcr.io/<owner>`
     - `SITE_ADDRESS=staging.<tên miền>`
     - `PUBLIC_URL` và `PUBLIC_BASE_URL` là `https://staging.<tên miền>`
     - `SMTP_URL`, `MAIL_FROM`
   - `chmod 600 .env.prod`. **Kiểm tra:** `stat -c '%a %U' .env.prod` phải ra `600 deploy`.
   - `backup.env` từ `scripts/backup/backup.env.example`, quyền 600.
   - `rclone config`: tạo remote `vstorage` (S3, provider Other, endpoint vStorage vùng HCM), quyền 600.
   - `docker login ghcr.io` bằng token `read:packages`.

## 3. Deploy và quay lại

Trên máy Harry: `.deploy/staging.env` từ `scripts/deploy.env.example`, đặt `DEPLOY_HOST`, `DEPLOY_DIR=/opt/dw/staging`, `PUBLIC_URL=https://staging.<tên miền>`.

```bash
scripts/deploy.sh <git sha đầy đủ của main>   # ảnh do .github/workflows/images.yml build
scripts/deploy.sh --status                     # current / previous / failed
scripts/deploy.sh --rollback                   # về bản khoẻ cuối, không migrate
```

Thứ tự khi deploy:
1. Pull 3 ảnh.
2. Chép `compose.prod.yaml`, `docker/postgres`, `scripts/backup`.
3. Bật postgres nếu chưa chạy; chạy `migrate`. Migration lỗi thì dừng, bản cũ vẫn chạy.
4. `up -d api runner caddy`.
5. Chờ `/health/ready` trong mạng nội bộ, rồi kiểm `https://…/health` từ máy Harry.

**Luật migration chỉ thêm** (`CLAUDE.md` "Hay quên"): không xoá / đổi tên cột hay bảng mà bản trước còn dùng. Migration phá vỡ thật sự (hiếm) → chạy `systemctl start dw-backup.service` **trước** khi deploy.

Đổi service `postgres` trong compose là bước tay: deploy không bao giờ tạo lại postgres đang chạy.

## 4. Kiểm tra sau deploy lần đầu (tasks 6.1–6.2)

Chạy **từ một máy ngoài** mạng staging (máy Harry):

| Kiểm tra | Mong đợi | Kết quả (ngày, ghi chú) |
|---|---|---|
| `curl -sv https://staging.<tên miền>/health` | 200, chứng chỉ Let's Encrypt đúng tên miền | |
| `curl -sI http://staging.<tên miền>/` | chuyển sang `https://` | |
| `curl -s -o /dev/null -w '%{http_code}' https://staging.<tên miền>/health/ready` | 404 (#144) | |
| `nc -vz <IP> 5432`, `3000`, `3001` | không kết nối được | |
| SSH từ IP ngoài danh sách (mạng điện thoại) | bị chặn | |
| Script deploy báo `/health/ready` nội bộ | 200 | |

## 5. Sao lưu và khôi phục (tasks 7.1–7.3)

Cài timer (user quản trị):

```bash
sudo cp /opt/dw/staging/scripts/backup/systemd/dw-backup.{service,timer} /etc/systemd/system/
sudo systemd-analyze verify /etc/systemd/system/dw-backup.service /etc/systemd/system/dw-backup.timer
sudo systemctl daemon-reload && sudo systemctl enable --now dw-backup.timer
sudo systemctl start dw-backup.service      # chạy thử một lần
journalctl -u dw-backup --since today
```

- Mỗi ngày 02:00 `Asia/Ho_Chi_Minh`, giữ 14 bản (`dw-YYYYMMDD-HHMMSS.dump.age`). Bản lỗi giữa chừng chỉ để lại `.partial` và không dọn bản cũ.
- Tải một bản về rồi mở mà không có khoá: phải không đọc được.

Khôi phục thử trên máy Harry, bằng khoá riêng lấy từ nơi giữ ngoài máy chủ:

```bash
AGE_IDENTITY=<file khoá riêng tạm> BACKUP_ENV=<bản sao backup.env> scripts/backup/restore.sh latest
# xoá file khoá riêng tạm ngay sau đó
```

Khôi phục thật vào máy chủ: `restore.sh latest --target`. Script hỏi gõ tên máy, sao lưu bản đang có, khôi phục vào `dw_restore`, kiểm RLS rồi mới đổi tên (bản cũ giữ là `dw_before_<giờ>`).

**Nhật ký thử khôi phục:**

| Ngày | Bản sao lưu | Người làm | Khoá lấy từ | Kết quả |
|---|---|---|---|---|
| | | | | |

## 6. Xoay bí mật

- Mật khẩu DB, `BETTER_AUTH_SECRET`, SMTP: sửa `.env.prod` rồi `scripts/deploy.sh <sha đang chạy>`. Đổi `BETTER_AUTH_SECRET` sẽ đăng xuất mọi người.
- `ENCRYPTION_KEY`: phải mã hoá lại dữ liệu, ngoài phạm vi change này. Không đổi tay.
- Khoá `age`: tạo cặp mới, đổi `BACKUP_AGE_RECIPIENT`. **Giữ khoá riêng cũ** tới khi bản sao lưu cuối cùng mã hoá bằng nó bị dọn (14 ngày).

## 7. Nhật ký dựng máy

| Ngày | Việc | Ghi chú |
|---|---|---|
| | | |
