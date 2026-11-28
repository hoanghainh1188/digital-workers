#!/usr/bin/env bash
# Keeps the newest BACKUP_KEEP backups on the remote, deletes the rest (spec database-backup).
# Called by backup.sh only after a successful upload.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
# shellcheck source=common.sh
source "$here/common.sh"
load_backup_env

all=()
while IFS= read -r name; do all+=("$name"); done < <(list_backups)
excess=$(( ${#all[@]} - BACKUP_KEEP ))
if [ "$excess" -le 0 ]; then
  log "prune: ${#all[@]} backups, nothing to delete"
  exit 0
fi
for name in "${all[@]:0:excess}"; do
  rcl deletefile "$BACKUP_REMOTE/$name"
  log "prune: deleted $name"
done
log "prune: kept $BACKUP_KEEP"
