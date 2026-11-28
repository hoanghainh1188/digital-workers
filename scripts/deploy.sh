#!/usr/bin/env bash
# Deploys one commit of main to the staging server (design deploy-staging D2, spec server-deployment).
#
#   scripts/deploy.sh <git sha>     pull the images of that commit, migrate, then start it
#   scripts/deploy.sh --rollback    start the previous deploy again (no migration)
#   scripts/deploy.sh --status      print the running and the previous git sha
#
# Settings: .deploy/staging.env (see scripts/deploy.env.example), or DEPLOY_ENV=<file>.
# Images come from .github/workflows/images.yml: ${IMAGE_REPO}/dw-{api,runner,caddy}:<full sha>.
# Migrations are add-only (CLAUDE.md "Hay quên"), so the previous release runs on the newer schema.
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

# Files the server needs from the repo at that commit (compose bind-mounts docker/postgres).
RELEASE_FILES=(compose.prod.yaml docker/postgres scripts/backup)

# DEPLOY_SSH / DEPLOY_BRANCH / DEPLOY_CURL_ARGS exist for scripts/deploy-smoke.sh (local test); keep the defaults.
DEPLOY_SSH=${DEPLOY_SSH:-ssh -o BatchMode=yes}
DEPLOY_BRANCH=${DEPLOY_BRANCH:-main}
# Extra curl options for the public check (the smoke test trusts Caddy's local CA).
read -r -a DEPLOY_CURL_ARGS <<<"${DEPLOY_CURL_ARGS:-}"
# shellcheck disable=SC2086 # DEPLOY_SSH is a command line.
remote() { $DEPLOY_SSH "$DEPLOY_HOST" "$@"; }

# Runs on the server. Arguments: <dir> <action> [sha]. Compose reads .env.prod (secrets)
# then .deploy/image.env (IMAGE_TAG), so every later `dc` call uses the deployed tag.
read -r -d '' REMOTE <<'SH' || true
set -euo pipefail
dir=$1 action=$2 sha=${3:-}
cd "$dir"
mkdir -p .deploy
dc() { docker compose --env-file .env.prod --env-file .deploy/image.env -f compose.prod.yaml "$@"; }
[ -f .env.prod ] || { echo "✗ $dir/.env.prod missing" >&2; exit 1; }
mode=$(stat -c '%a' .env.prod 2>/dev/null || stat -f '%Lp' .env.prod)
[ "$mode" = 600 ] || { echo "✗ .env.prod must be mode 600" >&2; exit 1; }
current=$(cat .deploy/current 2>/dev/null || true)
previous=$(cat .deploy/previous 2>/dev/null || true)
case $action in
  status)
    echo "current:  ${current:-none}"
    echo "previous: ${previous:-none}"
    exit 0 ;;
  rollback)
    [ -n "$previous" ] || { echo "✗ no previous deploy" >&2; exit 1; }
    sha=$previous ;;
esac
printf 'IMAGE_TAG=%s\n' "$sha" > .deploy/image.env.next
next() { docker compose --env-file .env.prod --env-file .deploy/image.env.next -f compose.prod.yaml "$@"; }
echo "▶ pull $sha"
next pull --quiet migrate api runner caddy
next up -d --no-build postgres
if [ "$action" = deploy ]; then
  echo "▶ migrate"
  # A failed migration stops here: the running api / runner / caddy are untouched.
  next run --rm --no-deps migrate || { rm -f .deploy/image.env.next; echo "✗ migration failed; still running ${current:-nothing}" >&2; exit 1; }
fi
echo "▶ start"
mv .deploy/image.env.next .deploy/image.env
dc up -d --no-build --no-deps api runner caddy
if [ "$current" != "$sha" ]; then
  printf '%s\n' "${current}" > .deploy/previous
  printf '%s\n' "$sha" > .deploy/current
fi
echo "▶ wait for /health/ready (internal network)"
for _ in $(seq 1 30); do
  if dc exec -T caddy wget -qO- http://api:3000/health/ready 2>/dev/null | grep -q '"ready"'; then
    echo "✓ ready: $sha"
    exit 0
  fi
  sleep 2
done
echo "✗ api not ready after 60 seconds (running $sha); check logs or run --rollback" >&2
exit 1
SH

run_remote() { remote bash -s -- "$DEPLOY_DIR" "$@" <<<"$REMOTE"; }

ship_files() {
  local sha=$1
  info "copy release files of ${sha:0:12}"
  git archive "$sha" "${RELEASE_FILES[@]}" | remote tar -x -C "$DEPLOY_DIR"
}

check_public() {
  info "check ${PUBLIC_URL}/health from this machine"
  # curl verifies the certificate by default: an invalid one fails here.
  curl -fsS --max-time 10 ${DEPLOY_CURL_ARGS[@]+"${DEPLOY_CURL_ARGS[@]}"} "${PUBLIC_URL}/health" | grep -q '"ok"' || die "${PUBLIC_URL}/health failed"
  printf '✓ %s/health 200 with a valid certificate\n' "$PUBLIC_URL"
}

case ${1:-} in
  --status)
    run_remote status ;;
  --rollback)
    previous=$(remote cat "$DEPLOY_DIR/.deploy/previous" 2>/dev/null || true)
    [ -n "$previous" ] || die "no previous deploy recorded"
    git cat-file -e "${previous}^{commit}" 2>/dev/null || git fetch --quiet origin
    ship_files "$previous"
    run_remote rollback
    check_public ;;
  -h | --help | '')
    sed -n '2,10p' "$0" | sed 's/^# \{0,1\}//'
    [ -n "${1:-}" ] || exit 2 ;;
  -*)
    die "unknown option $1" ;;
  *)
    git fetch --quiet origin "$DEPLOY_BRANCH"
    sha=$(git rev-parse --verify --quiet "${1}^{commit}") || die "unknown commit $1"
    git merge-base --is-ancestor "$sha" "origin/$DEPLOY_BRANCH" ||
      die "${sha:0:12} is not on origin/$DEPLOY_BRANCH"
    ship_files "$sha"
    run_remote deploy "$sha"
    check_public ;;
esac
