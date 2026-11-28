#!/usr/bin/env bash
# Local test of backup.sh / prune.sh / restore.sh (deploy-staging tasks 4.1, 4.2), no server:
# a compose.prod.yaml postgres in a temp directory, an rclone `:local:` "bucket" (rclone runs
# in Docker), and a throwaway age key pair.
#
#   scripts/backup/backup-smoke.sh
#
# Checks: backup is unreadable without the key; 14 old + 1 new → 14 kept, oldest deleted;
# a failed backup deletes nothing and leaves no partial file; restore of the newest passes
# its checks (migrations, RLS, tenant isolation, api ready); --target restores into the
# server after a fresh safety backup. Needs Docker and images built by
# `docker compose --env-file .env.prod.example -f compose.prod.yaml build` (dw/dw-*:local).
set -euo pipefail
cd "$(dirname "$0")/../.."
repo=$(pwd)
WORK=$(mktemp -d)
SRV=$WORK/srv
BUCKET=$WORK/bucket

step() { printf '\n\033[1;34m▶ %s\033[0m\n' "$*"; }
pass() { printf '\033[1;32m✓ %s\033[0m\n' "$*"; }
fail() { printf '\033[1;31m✗ %s\033[0m\n' "$*" >&2; exit 1; }

dc() { (cd "$SRV" && docker compose --env-file .env.prod --env-file .deploy/image.env -f compose.prod.yaml "$@"); }
# shellcheck disable=SC2329 # called by the EXIT trap
cleanup() {
  step "cleanup"
  docker compose -p dw-backup-smoke down -v --remove-orphans >/dev/null 2>&1 || true
  rm -rf "$WORK"
}
trap cleanup EXIT

step "postgres from compose.prod.yaml in $SRV"
mkdir -p "$SRV/.deploy" "$SRV/docker" "$BUCKET"
cp compose.prod.yaml "$SRV/"
cp -R docker/postgres "$SRV/docker/"
cp -R scripts "$SRV/"
secret() { openssl rand -hex 24; }
{
  grep -vE '^(COMPOSE_PROJECT_NAME|IMAGE_REPO|IMAGE_TAG|[A-Z_]*PASSWORD|BETTER_AUTH_SECRET|ENCRYPTION_KEY)=' .env.prod.example
  echo "COMPOSE_PROJECT_NAME=dw-backup-smoke"
  echo "IMAGE_REPO=dw"
  echo "POSTGRES_PASSWORD=$(secret)"
  echo "DW_OWNER_PASSWORD=$(secret)"
  echo "DW_APP_PASSWORD=$(secret)"
  echo "BETTER_AUTH_SECRET=$(secret)"
  echo "ENCRYPTION_KEY=$(openssl rand -base64 32)"
} >"$SRV/.env.prod"
chmod 600 "$SRV/.env.prod"
echo "IMAGE_TAG=local" >"$SRV/.deploy/image.env"
dc up -d --wait postgres >/dev/null
dc run --rm --no-deps migrate >/dev/null

step "seed two companies"
dc exec -T postgres psql -U postgres -d dw -v ON_ERROR_STOP=1 -q <<'SQL'
insert into companies (id, name) values
  ('11111111-1111-4111-8111-111111111111', 'Công ty A'),
  ('22222222-2222-4222-8222-222222222222', 'Công ty B');
insert into departments (company_id, name) values
  ('11111111-1111-4111-8111-111111111111', 'Kinh doanh'),
  ('22222222-2222-4222-8222-222222222222', 'Kế toán');
SQL

step "keys and bucket"
age-keygen -o "$WORK/key.txt" 2>/dev/null
recipient=$(age-keygen -y "$WORK/key.txt")
cat >"$SRV/backup.env" <<ENV
BACKUP_REMOTE=:local:/bucket
BACKUP_AGE_RECIPIENT=$recipient
BACKUP_KEEP=14
ENV
RCLONE="docker run --rm -i --user $(id -u):$(id -g) -v $BUCKET:/bucket rclone/rclone:1"
export RCLONE
# 14 older backups (real ciphertext, so restore of the oldest would also work).
for i in $(seq -w 1 14); do
  echo "old $i" | age -r "$recipient" >"$BUCKET/dw-20260101-0000$i.dump.age"
done

step "1. backup: 14 old + 1 new → 14 kept"
(cd "$SRV" && scripts/backup/backup.sh)
count=$(find "$BUCKET" -name 'dw-*.dump.age' | wc -l | tr -d ' ')
[ "$count" = 14 ] || fail "expected 14 backups, found $count"
[ ! -e "$BUCKET/dw-20260101-000001.dump.age" ] || fail "oldest backup not deleted"
newest=$(find "$BUCKET" -name 'dw-*.dump.age' | sort | tail -n 1)
[[ $(basename "$newest") != dw-20260101-* ]] || fail "no new backup"
pass "14 kept, oldest deleted, newest $(basename "$newest")"

step "2. unreadable without the key"
if LC_ALL=C grep -aqE 'companies|Công ty|departments' "$newest"; then fail "plain text in the backup"; fi
age-keygen -o "$WORK/other.txt" 2>/dev/null
if age -d -i "$WORK/other.txt" "$newest" >/dev/null 2>&1; then fail "decrypted with another key"; fi
pass "no table or company name in the file; another key cannot decrypt it"

step "3. a failed backup deletes nothing"
before=$(find "$BUCKET" -type f | sort)
dc stop postgres >/dev/null
if (cd "$SRV" && scripts/backup/backup.sh) >/dev/null 2>&1; then fail "backup succeeded without postgres"; fi
after=$(find "$BUCKET" -type f | sort)
[ "$before" = "$after" ] || fail "bucket changed by a failed backup"
dc start postgres >/dev/null
pass "failed backup: same 14 files, no partial"

step "4. restore the newest into an empty PostgreSQL"
AGE_IDENTITY=$WORK/key.txt BACKUP_ENV=$SRV/backup.env API_IMAGE=dw/dw-api:local \
  scripts/backup/restore.sh latest
pass "restore check passed"

step "5. restore --target into the (fake) server: fresh safety backup, data replaced"
cat >"$WORK/bin-ssh" <<'SSH'
#!/usr/bin/env bash
# Fake ssh: drops options and the host, runs the command here like a remote shell would.
while [ "${1:-}" = -o ]; do shift 2; done
shift
exec bash -c "$*"
SSH
chmod +x "$WORK/bin-ssh"
printf 'DEPLOY_HOST=smoke\nDEPLOY_DIR=%s\nPUBLIC_URL=https://localhost\n' "$SRV" >"$WORK/deploy.env"
dc exec -T postgres psql -U postgres -d dw -q -c \
  "insert into departments (company_id, name) values ('11111111-1111-4111-8111-111111111111', 'Sau sao lưu')"
before_files=$(find "$BUCKET" -name 'dw-*.dump.age' | sort)
echo smoke | AGE_IDENTITY=$WORK/key.txt BACKUP_ENV=$SRV/backup.env DEPLOY_ENV=$WORK/deploy.env \
  DEPLOY_SSH="$WORK/bin-ssh" scripts/backup/restore.sh --file "$newest" --target
after_files=$(find "$BUCKET" -name 'dw-*.dump.age' | sort)
[ "$before_files" != "$after_files" ] || fail "no safety backup before the restore"
left=$(dc exec -T postgres psql -U postgres -d dw -At -c "select count(*) from departments where name = 'Sau sao lưu'")
[ "$left" = 0 ] || fail "data written after the backup is still there"
total=$(dc exec -T postgres psql -U postgres -d dw -At -c "select count(*) from departments")
[ "$total" = 2 ] || fail "expected the 2 departments of the backup, found $total"
app_pw=$(sed -n 's/^DW_APP_PASSWORD=//p' "$SRV/.env.prod")
dc exec -T -e PGPASSWORD="$app_pw" postgres psql -h 127.0.0.1 -U dw_app -d dw -At -c 'select 1' >/dev/null ||
  fail "dw_app cannot connect to the restored dw"
pass "target restore: safety backup taken, data back to the backup, dw_app connects"

printf '\n\033[1;32m✔ backup smoke test passed\033[0m\n'
cd "$repo"
