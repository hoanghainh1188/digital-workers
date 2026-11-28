#!/usr/bin/env bash
# Daily PostgreSQL backup on the server (spec database-backup, design D5). Run from the
# deploy directory (systemd: WorkingDirectory). pg_dump → age (public key only) → rclone.
# The dump never touches the disk unencrypted. Upload goes to <name>.partial and is renamed
# only when every step succeeded, so a failed run leaves no truncated backup; prune runs last.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
# shellcheck source-path=SCRIPTDIR source=common.sh
source "$here/common.sh"
load_backup_env
: "${BACKUP_AGE_RECIPIENT:?set BACKUP_AGE_RECIPIENT}"
[[ $BACKUP_AGE_RECIPIENT == age1* ]] || die "BACKUP_AGE_RECIPIENT is not an age public key"

dc() { docker compose --env-file .env.prod --env-file .deploy/image.env -f compose.prod.yaml "$@"; }

name="dw-$(TZ=Asia/Ho_Chi_Minh date +%Y%m%d-%H%M%S).dump.age"
partial="$BACKUP_REMOTE/$name.partial"
log "backup $name → $BACKUP_REMOTE"

cleanup_partial() { rcl deletefile "$partial" >/dev/null 2>&1 || true; }
trap 'cleanup_partial; log "backup failed: $name (older backups kept)"' ERR

dc exec -T postgres pg_dump -U postgres --format=custom dw \
  | age --encrypt --recipient "$BACKUP_AGE_RECIPIENT" \
  | rcl rcat "$partial"

size=$(rcl lsjson "$partial" | sed -n 's/.*"Size":\([0-9]*\).*/\1/p')
if [ "${size:-0}" -le 1024 ]; then
  cleanup_partial
  die "backup failed: $name is only ${size:-0} bytes (older backups kept)"
fi
rcl moveto "$partial" "$BACKUP_REMOTE/$name"
trap - ERR
log "uploaded $name ($size bytes)"

"$here/prune.sh" --protect "$name"
