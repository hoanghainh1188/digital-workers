#!/usr/bin/env bash
# Keeps the newest BACKUP_KEEP backups on the remote, deletes the rest (spec database-backup).
# Called by backup.sh only after a successful upload, with the new backup's name: that one is
# never deleted, even when a wrong clock gave it an older-looking name.
#   prune.sh [--protect <name>]
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
# shellcheck source-path=SCRIPTDIR source=common.sh
source "$here/common.sh"
load_backup_env
protect=
[ "${1:-}" != --protect ] || protect=${2:?--protect needs a name}

all=()
while IFS= read -r name; do all+=("$name"); done < <(list_backups)
excess=$(( ${#all[@]} - BACKUP_KEEP ))
if [ "$excess" -le 0 ]; then
  log "prune: ${#all[@]} backups, nothing to delete"
  exit 0
fi
deleted=0
for name in "${all[@]}"; do
  [ "$deleted" -lt "$excess" ] || break
  [ "$name" != "$protect" ] || continue
  rcl deletefile "$BACKUP_REMOTE/$name"
  log "prune: deleted $name"
  deleted=$((deleted + 1))
done
log "prune: kept $BACKUP_KEEP"
