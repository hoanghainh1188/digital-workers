#!/usr/bin/env bash
# Restores a backup into an EMPTY PostgreSQL 16 and checks it (spec database-backup, design D6).
# Runs on a machine that holds the age PRIVATE key (never the server).
#
#   restore.sh latest|<name>|--file <path>          into a throwaway container, then checks
#   restore.sh ... --keep                           leave that container running afterwards
#   restore.sh ... --target                         restore INTO the server of DEPLOY_ENV: asks to
#                                                   confirm, takes a fresh encrypted backup first,
#                                                   restores into a new database, swaps it in
#                                                   (old one kept as dw_before_<time>)
# Env: AGE_IDENTITY (private key file, required), BACKUP_ENV (local copy of backup.env, for
# latest / <name>), API_IMAGE (default dw/dw-api:local, for the /health/ready check),
# DEPLOY_ENV (for --target, as scripts/deploy.sh).
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
repo=$(cd "$here/../.." && pwd)
# shellcheck source-path=SCRIPTDIR source=common.sh
source "$here/common.sh"

source_arg=${1:-}
[ -n "$source_arg" ] || die "usage: $0 latest|<name>|--file <path> [--keep|--target]"
shift
file=
if [ "$source_arg" = --file ]; then
  file=${1:?--file needs a path}
  shift
fi
mode=check
case ${1:-} in --keep) mode=keep ;; --target) mode=target ;; '') ;; *) die "unknown option $1" ;; esac
: "${AGE_IDENTITY:?set AGE_IDENTITY to the age private key file}"
[ -r "$AGE_IDENTITY" ] || die "cannot read AGE_IDENTITY"
API_IMAGE=${API_IMAGE:-dw/dw-api:local}

work=$(mktemp -d)
container=
# shellcheck disable=SC2329 # called by the EXIT trap
cleanup() {
  if [ -n "$container" ] && [ "$mode" != keep ]; then docker rm -f "$container" >/dev/null 2>&1 || true; fi
  docker rm -f "dw-restore-api-$$" >/dev/null 2>&1 || true
  docker network rm "dw-restore-$$" >/dev/null 2>&1 || true
  rm -rf "$work"
}
trap cleanup EXIT

# 1. Fetch the encrypted dump.
if [ -n "$file" ]; then
  cp "$file" "$work/backup.age"
  name=$(basename "$file")
else
  load_backup_env
  if [ "$source_arg" = latest ]; then
    name=$(list_backups | tail -n 1)
    [ -n "$name" ] || die "no backup on $BACKUP_REMOTE"
  else
    name=$source_arg
  fi
  log "download $name"
  rcl cat "$BACKUP_REMOTE/$name" >"$work/backup.age"
fi
# age authenticates every chunk: a truncated or altered file fails here.
age --decrypt --identity "$AGE_IDENTITY" --output "$work/dw.dump" "$work/backup.age"
log "decrypted $name ($(wc -c <"$work/dw.dump" | tr -d ' ') bytes)"

if [ "$mode" = target ]; then
  DEPLOY_ENV=${DEPLOY_ENV:-$repo/.deploy/staging.env}
  # shellcheck source=/dev/null
  source "$DEPLOY_ENV"
  DEPLOY_SSH=${DEPLOY_SSH:-ssh -o BatchMode=yes}
  printf 'Restore %s INTO %s:%s? Current data there is replaced. Type the host name to go on: ' \
    "$name" "$DEPLOY_HOST" "$DEPLOY_DIR"
  read -r answer
  [ "$answer" = "$DEPLOY_HOST" ] || die "cancelled"
  # Runs on the server; the decrypted dump arrives on stdin. Order: fresh encrypted backup
  # of what is there now (abort if it fails); restore into a NEW database dw_restore set up
  # like roles.sql does for dw; check RLS there; only then stop api / runner and swap names
  # (dw → dw_before_<time>, kept for a manual way back; dw_restore → dw); always start again.
  read -r -d '' target_script <<'SH' || true
set -euo pipefail
cd "$1"
dc() { docker compose --env-file .env.prod --env-file .deploy/image.env -f compose.prod.yaml "$@"; }
sql() { dc exec -T postgres psql -U postgres -v ON_ERROR_STOP=1 -At "$@" </dev/null; }
echo "▶ safety backup of the current data"
scripts/backup/backup.sh </dev/null
echo "▶ restore into a new database dw_restore"
sql -d postgres -c 'DROP DATABASE IF EXISTS dw_restore' -c 'CREATE DATABASE dw_restore OWNER dw_owner'
sql -d dw_restore -c 'ALTER SCHEMA public OWNER TO dw_owner' -c 'REVOKE ALL ON SCHEMA public FROM PUBLIC' \
  -c 'REVOKE ALL ON DATABASE dw_restore FROM PUBLIC' -c 'GRANT CONNECT ON DATABASE dw_restore TO dw_app' \
  -c 'GRANT USAGE ON SCHEMA public TO dw_app'
dc exec -T postgres pg_restore -U postgres -d dw_restore --exit-on-error
unprotected=$(sql -d dw_restore -c "select c.relname from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
  join pg_attribute a on a.attrelid = c.oid and a.attname = 'company_id' and not a.attisdropped
    and a.attnotnull
  where n.nspname = 'public' and c.relkind = 'r'
    and not (c.relrowsecurity and c.relforcerowsecurity)")
[ -z "$unprotected" ] || { echo "✗ RLS not enabled + forced on: $unprotected (dw untouched)" >&2; exit 1; }
echo "✓ RLS enabled and forced on every business table"
old="dw_before_$(date -u +%Y%m%d%H%M%S)"
trap 'dc up -d --no-build --no-deps api runner caddy </dev/null' EXIT
dc stop api runner </dev/null
echo "▶ swap: dw → $old, dw_restore → dw"
sql -d postgres \
  -c "select pg_terminate_backend(pid) from pg_stat_activity where datname in ('dw', 'dw_restore') and pid <> pg_backend_pid()" \
  -c "ALTER DATABASE dw RENAME TO $old" -c 'ALTER DATABASE dw_restore RENAME TO dw' >/dev/null
echo "✓ restored; the data before is kept as database $old (drop it once the app is checked)"
SH
  printf -v remote_cmd '%q ' bash -c "$target_script" restore "$DEPLOY_DIR"
  # shellcheck disable=SC2086 # DEPLOY_SSH is a command line.
  $DEPLOY_SSH "$DEPLOY_HOST" "$remote_cmd" <"$work/dw.dump" || die "restore into $DEPLOY_HOST failed before the swap: database dw there is unchanged"
  log "restored $name into $DEPLOY_HOST; now run: scripts/deploy.sh --status and open the app"
  exit 0
fi

# 2. Empty PostgreSQL 16 with the same roles as production (docker/postgres/roles.sql).
pw() { openssl rand -hex 16; }
owner_pw=$(pw) app_pw=$(pw)
docker network create "dw-restore-$$" >/dev/null
container=$(docker run -d --network "dw-restore-$$" --network-alias postgres \
  -e POSTGRES_PASSWORD="$(pw)" -e DW_OWNER_PASSWORD="$owner_pw" -e DW_APP_PASSWORD="$app_pw" \
  -v "$repo/docker/postgres/roles.sql:/dw/roles.sql:ro" \
  -v "$repo/docker/postgres/init:/docker-entrypoint-initdb.d:ro" \
  postgres:16-alpine)
psql_q() { docker exec -i "$container" psql -U postgres -d dw -v ON_ERROR_STOP=1 -At "$@"; }
for _ in $(seq 1 60); do
  # Ready only after the init script ran (it restarts the server once).
  if docker exec "$container" pg_isready -h 127.0.0.1 -U postgres -d dw >/dev/null 2>&1 &&
    psql_q -c "select 1 from pg_roles where rolname = 'dw_app'" 2>/dev/null | grep -q 1; then
    break
  fi
  sleep 1
done
psql_q -c 'select 1' >/dev/null || die "restore database did not start"

# 3. Restore.
docker exec -i "$container" pg_restore -U postgres -d dw --exit-on-error <"$work/dw.dump"
log "pg_restore done"

# 4. Checks. Business tables are those with company_id NOT NULL (CLAUDE.md); platform
# tables such as platform_audit_events have a nullable company_id and no RLS by design.
# Migrations: every one recorded in the backup must be a migration of this repo (drizzle
# stores the sha256 of each file). The backup may predate the newest ones.
repo_hashes=$(for f in "$repo"/packages/db/migrations/*.sql; do shasum -a 256 "$f" | cut -d' ' -f1; done)
expected=$(wc -l <<<"$repo_hashes" | tr -d ' ')
applied=0
while IFS= read -r hash; do
  [ -n "$hash" ] || continue
  grep -qx "$hash" <<<"$repo_hashes" || die "migration $hash in the backup is not in this repo"
  applied=$((applied + 1))
done < <(psql_q -c 'select hash from drizzle.__drizzle_migrations order by created_at')
[ "$applied" -gt 0 ] || die "no migrations recorded in the backup"
log "✓ migrations: $applied applied, all known to this repo ($expected in the repo)"

unprotected=$(psql_q -c "select c.relname from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
  join pg_attribute a on a.attrelid = c.oid and a.attname = 'company_id' and not a.attisdropped
    and a.attnotnull
  where n.nspname = 'public' and c.relkind = 'r'
    and not (c.relrowsecurity and c.relforcerowsecurity)")
[ -z "$unprotected" ] || die "RLS not enabled + forced on: $unprotected"
log "✓ RLS enabled and forced on every business table (company_id NOT NULL)"

company=$(psql_q -c 'select id from companies order by created_at limit 1')
if [ -n "$company" ]; then
  others=$(docker exec -i -e PGPASSWORD="$app_pw" "$container" psql -h 127.0.0.1 -U dw_app -d dw -Atq \
    -v ON_ERROR_STOP=1 -c "begin; select set_config('app.company_id', '$company', true);
      select count(*) from departments where company_id <> '$company'; commit;" | sed -n 2p)
  [ "$others" = 0 ] || die "dw_app in one company sees $others rows of others"
  log "✓ dw_app with app.company_id of one company sees only that company"
fi

# The api of this repo, pointed at the restored database, must be ready.
docker run -d --name "dw-restore-api-$$" --network "dw-restore-$$" \
  -e NODE_ENV=production -e HOST=0.0.0.0 -e PORT=3000 \
  -e DATABASE_URL="postgres://dw_app:$app_pw@postgres:5432/dw" \
  -e BETTER_AUTH_SECRET="$(openssl rand -hex 32)" -e BETTER_AUTH_URL=https://restore.invalid \
  -e WEB_ORIGIN=https://restore.invalid -e SMTP_URL=smtp://localhost:25 \
  -e MAIL_FROM='Restore <noreply@restore.invalid>' -e ENCRYPTION_KEY="$(openssl rand -base64 32)" \
  -e TRUST_PROXY=true "$API_IMAGE" >/dev/null
for _ in $(seq 1 30); do
  if docker exec "dw-restore-api-$$" wget -qO- http://127.0.0.1:3000/health/ready 2>/dev/null | grep -q '"ready"'; then
    log "✓ api /health/ready 200 on the restored database"
    [ "$mode" = keep ] && log "kept container $container (dw_app password: see docker inspect)"
    log "restore check passed: $name"
    exit 0
  fi
  sleep 1
done
docker logs "dw-restore-api-$$" 2>&1 | tail -5 >&2
die "api not ready on the restored database"
