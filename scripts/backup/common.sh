# Shared by backup.sh / prune.sh / restore.sh. Sourced, not run.
# shellcheck shell=bash

die() { printf '✗ %s\n' "$*" >&2; exit 1; }
log() { printf '%s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*"; }

# rclone command line; the local smoke test runs it in Docker.
RCLONE=${RCLONE:-rclone}
# shellcheck disable=SC2086 # RCLONE is a command line.
rcl() { $RCLONE "$@"; }

# Backups are named dw-YYYYMMDD-HHMMSS.dump.age (Vietnam time); names sort by age.
BACKUP_GLOB='dw-*.dump.age'

load_backup_env() {
  local file=${BACKUP_ENV:-backup.env}
  [ -f "$file" ] || die "missing $file (copy scripts/backup/backup.env.example)"
  # shellcheck source=/dev/null
  source "$file"
  : "${BACKUP_REMOTE:?set BACKUP_REMOTE}"
  BACKUP_KEEP=${BACKUP_KEEP:-14}
}

# Backup names on the remote, oldest first.
list_backups() { rcl lsf --files-only --include "$BACKUP_GLOB" "$BACKUP_REMOTE" | sort; }
