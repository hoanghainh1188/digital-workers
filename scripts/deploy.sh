#!/usr/bin/env bash
# Deploys one commit of main to the staging server (design deploy-staging D2, spec server-deployment).
#
#   scripts/deploy.sh <git sha>     pull the images of that commit, migrate, then start it
#   scripts/deploy.sh --rollback    go back to the last good release (no migration)
#   scripts/deploy.sh --status      print the current, previous and any failed git sha
#
# Settings: .deploy/staging.env (see scripts/deploy.env.example), or DEPLOY_ENV=<file>.
# Images come from .github/workflows/images.yml: ${IMAGE_REPO}/dw-{api,runner,caddy}:<full sha>.
# Migrations are add-only (CLAUDE.md "Hay quên"), so the previous release runs on the newer schema.
#
# Server bookkeeping in <dir>/.deploy/: `current` = last release that came up healthy,
# `previous` = the good release before it, `failed` = a release that did not come up.
# `image.env` (IMAGE_TAG) always names the release whose containers were last started.
set -euo pipefail
cd "$(dirname "$0")/.."

die() { printf '✗ %s\n' "$*" >&2; exit 1; }
info() { printf '\033[1;34m▶ %s\033[0m\n' "$*"; }

DEPLOY_ENV=${DEPLOY_ENV:-.deploy/staging.env}
[ -f "$DEPLOY_ENV" ] || die "missing $DEPLOY_ENV (copy scripts/deploy.env.example)"
# shellcheck source=/dev/null
source "$DEPLOY_ENV"
: "${DEPLOY_HOST:?set DEPLOY_HOST in $DEPLOY_ENV}"
: "${DEPLOY_DIR:?set DEPLOY_DIR in $DEPLOY_ENV}"
: "${PUBLIC_URL:?set PUBLIC_URL in $DEPLOY_ENV}"

# DEPLOY_SSH / DEPLOY_BRANCH / DEPLOY_CURL_ARGS exist for scripts/deploy-smoke.sh (local test); keep the defaults.
DEPLOY_SSH=${DEPLOY_SSH:-ssh -o BatchMode=yes}
DEPLOY_BRANCH=${DEPLOY_BRANCH:-main}
# Extra curl options for the public check (the smoke test trusts Caddy's local CA).
read -r -a DEPLOY_CURL_ARGS <<<"${DEPLOY_CURL_ARGS:-}"

# Files the server needs from the repo at that commit (compose bind-mounts docker/postgres).
RELEASE_FILES=(compose.prod.yaml docker/postgres scripts/backup)

is_sha() { [[ $1 =~ ^[0-9a-f]{40}$ ]]; }
# ssh joins its arguments into one remote shell line: quote every word.
remote() {
  local quoted
  printf -v quoted '%q ' "$@"
  # shellcheck disable=SC2086 # DEPLOY_SSH is a command line.
  $DEPLOY_SSH "$DEPLOY_HOST" "$quoted"
}

# Runs on the server. Arguments: <dir> <action> [sha]. Actions: status, pull, deploy, rollback.
read -r -d '' REMOTE <<'SH' || true
set -euo pipefail
dir=$1 action=$2 sha=${3:-}
cd "$dir"
mkdir -p .deploy
# The script itself arrives on stdin (bash -s): compose must never read it.
compose() { docker compose --env-file .env.prod --env-file "$1" -f compose.prod.yaml "${@:2}" </dev/null; }
dc() { compose .deploy/image.env "$@"; }
next() { compose .deploy/image.env.next "$@"; }
[ -f .env.prod ] || { echo "✗ $dir/.env.prod missing" >&2; exit 1; }
mode=$(stat -c '%a' .env.prod 2>/dev/null || stat -f '%Lp' .env.prod)
[ "$mode" = 600 ] || { echo "✗ .env.prod must be mode 600" >&2; exit 1; }
current=$(cat .deploy/current 2>/dev/null || true)
previous=$(cat .deploy/previous 2>/dev/null || true)
failed=$(cat .deploy/failed 2>/dev/null || true)
case $action in
  status)
    echo "current:  ${current:-none}"
    echo "previous: ${previous:-none}"
    [ -z "$failed" ] || echo "failed:   $failed (not running healthy; --rollback returns to current)"
    exit 0 ;;
  pull)
    # Before any file of the new release is copied: missing images change nothing.
    repo=$(sed -n 's/^IMAGE_REPO=//p' .env.prod | tail -n 1)
    [ -n "$repo" ] || { echo "✗ IMAGE_REPO missing in .env.prod" >&2; exit 1; }
    for image in api runner caddy; do
      docker pull --quiet "$repo/dw-$image:$sha" >/dev/null ||
        { echo "✗ image $repo/dw-$image:$sha not found" >&2; exit 1; }
    done
    echo "✓ images of $sha pulled"
    exit 0 ;;
  rollback)
    # After a failed deploy, go back to the last good release; otherwise to the one before it.
    if [ -n "$failed" ] && [ -n "$current" ]; then sha=$current; else sha=$previous; fi
    [ -n "$sha" ] || { echo "✗ no release to roll back to" >&2; exit 1; } ;;
esac
printf 'IMAGE_TAG=%s\n' "$sha" > .deploy/image.env.next
# Never recreate a running postgres here (a changed postgres service is a manual step).
next up -d --no-build --no-recreate --wait postgres
if [ "$action" = deploy ]; then
  echo "▶ migrate"
  # A failed migration stops here: the running api / runner / caddy are untouched.
  next run --rm --no-deps migrate || { rm -f .deploy/image.env.next; echo "✗ migration failed; still running ${current:-nothing}" >&2; exit 1; }
fi
echo "▶ start"
# From here the containers run $sha, healthy or not: image.env must say so.
mv .deploy/image.env.next .deploy/image.env
unhealthy() {
  echo "$sha" > .deploy/failed
  echo "✗ $1 (running $sha); scripts/deploy.sh --rollback returns to ${current:-nothing}" >&2
  exit 1
}
dc up -d --no-build --no-deps api runner caddy || unhealthy "start failed"
echo "▶ wait for /health/ready (internal network)"
for _ in $(seq 1 30); do
  if dc exec -T caddy wget -qO- http://api:3000/health/ready 2>/dev/null | grep -q '"ready"'; then
    # Healthy: only now does it become the current release.
    if [ "$current" != "$sha" ]; then
      printf '%s\n' "$current" > .deploy/previous
      printf '%s\n' "$sha" > .deploy/current
    fi
    rm -f .deploy/failed
    echo "✓ ready: $sha"
    exit 0
  fi
  sleep 2
done
unhealthy "api not ready after 60 seconds"
SH

run_remote() { remote bash -s -- "$DEPLOY_DIR" "$@" <<<"$REMOTE"; }

ship_files() {
  local sha=$1 path present=()
  # Older commits may not have every path (e.g. scripts/backup): ship what exists.
  for path in "${RELEASE_FILES[@]}"; do
    if git cat-file -e "$sha:$path" 2>/dev/null; then present+=("$path"); fi
  done
  info "copy release files of ${sha:0:12}: ${present[*]}"
  git archive "$sha" "${present[@]}" | remote tar -x -C "$DEPLOY_DIR"
}

check_public() {
  info "check ${PUBLIC_URL}/health from this machine"
  # curl verifies the certificate by default: an invalid one fails here.
  curl -fsS --max-time 10 ${DEPLOY_CURL_ARGS[@]+"${DEPLOY_CURL_ARGS[@]}"} "${PUBLIC_URL}/health" | grep -q '"ok"' || die "${PUBLIC_URL}/health failed"
  printf '✓ %s/health 200 with a valid certificate\n' "$PUBLIC_URL"
}

# The sha --rollback will start, read from the server's bookkeeping.
rollback_target() {
  local state current previous failed
  state=$(run_remote status)
  current=$(sed -n 's/^current: *//p' <<<"$state")
  previous=$(sed -n 's/^previous: *//p' <<<"$state")
  failed=$(sed -n 's/^failed: *\([0-9a-f]*\).*/\1/p' <<<"$state")
  if [ -n "$failed" ] && is_sha "$current"; then echo "$current"; else echo "$previous"; fi
}

case ${1:-} in
  --status)
    run_remote status ;;
  --rollback)
    target=$(rollback_target)
    is_sha "$target" || die "no release to roll back to (server says: ${target:-nothing})"
    git cat-file -e "${target}^{commit}" 2>/dev/null || git fetch --quiet origin
    ship_files "$target"
    run_remote rollback
    check_public ;;
  -h | --help | '')
    sed -n '2,14p' "$0" | sed 's/^# \{0,1\}//'
    [ -n "${1:-}" ] || exit 2 ;;
  -*)
    die "unknown option $1" ;;
  *)
    git fetch --quiet origin "$DEPLOY_BRANCH"
    sha=$(git rev-parse --verify --quiet "${1}^{commit}") || die "unknown commit $1"
    git merge-base --is-ancestor "$sha" "origin/$DEPLOY_BRANCH" ||
      die "${sha:0:12} is not on origin/$DEPLOY_BRANCH"
    info "pull images of ${sha:0:12}"
    run_remote pull "$sha"
    ship_files "$sha"
    run_remote deploy "$sha"
    check_public ;;
esac
