#!/usr/bin/env bash
# Local end-to-end test of scripts/deploy.sh (deploy-staging tasks 3.1, 3.2), no server needed:
# a local registry stands in for GHCR, a fake ssh runs the "remote" side in a temp directory,
# and Caddy serves https://localhost with its local CA.
#
#   scripts/deploy-smoke.sh <sha A> <sha B>
#
# Both commits must be pushed to the current branch and contain this deploy tooling.
# Checks: deploy A → a failed migration of B keeps A running → an unhealthy B is recorded as
# failed and --rollback returns to A → deploy B → --rollback to A.
# Needs Docker and free ports 80 / 443 / 5001. Cleans up everything it started.
set -euo pipefail
cd "$(dirname "$0")/.."

[ "$#" -eq 2 ] || { echo "usage: $0 <sha A> <sha B>" >&2; exit 2; }
A=$(git rev-parse --verify "$1^{commit}")
B=$(git rev-parse --verify "$2^{commit}")
BRANCH=$(git rev-parse --abbrev-ref HEAD)
REGISTRY=localhost:5001
WORK=$(mktemp -d)
REGISTRY_NAME=dw-smoke-registry

step() { printf '\n\033[1;34m▶ %s\033[0m\n' "$*"; }
pass() { printf '\033[1;32m✓ %s\033[0m\n' "$*"; }
fail() { printf '\033[1;31m✗ %s\033[0m\n' "$*" >&2; exit 1; }

dc() {
  docker compose --env-file "$WORK/srv/.env.prod" --env-file "$WORK/srv/.deploy/image.env" \
    -f "$WORK/srv/compose.prod.yaml" "$@"
}

cleanup() {
  step "cleanup"
  # By project name: works even when no release file was copied yet.
  docker compose -p dw-smoke down -v --remove-orphans >/dev/null 2>&1 || true
  docker rm -f "$REGISTRY_NAME" >/dev/null 2>&1 || true
  rm -rf "$WORK"
}
trap cleanup EXIT

step "local registry on $REGISTRY"
docker run -d --rm --name "$REGISTRY_NAME" -p 127.0.0.1:5001:5000 registry:2 >/dev/null

step "build and push images for ${A:0:12} and ${B:0:12} (from the working tree)"
IMAGE_REPO=$REGISTRY IMAGE_TAG=$A \
  docker compose --env-file .env.prod.example -f compose.prod.yaml build --quiet api runner caddy
for target in api runner caddy; do
  docker tag "$REGISTRY/dw-$target:$A" "$REGISTRY/dw-$target:$B"
  docker push --quiet "$REGISTRY/dw-$target:$A" >/dev/null
done
# B first ships an api image whose migration fails.
printf 'FROM %s\nUSER root\nRUN printf "process.exit(1);\\n" > packages/db/src/migrate-cli.ts\nUSER node\n' \
  "$REGISTRY/dw-api:$A" | docker build --quiet -t "$REGISTRY/dw-api:$B" - >/dev/null
for target in api runner caddy; do docker push --quiet "$REGISTRY/dw-$target:$B" >/dev/null; done

step "fake server in $WORK/srv"
mkdir -p "$WORK/srv" "$WORK/bin"
cat >"$WORK/bin/ssh" <<'SSH'
#!/usr/bin/env bash
# Fake ssh: drops options and the host, runs the command here like a remote shell would.
while [ "${1:-}" = -o ]; do shift 2; done
shift
exec bash -c "$*"
SSH
chmod +x "$WORK/bin/ssh"
secret() { openssl rand -hex 24; }
{
  sed -e '/^COMPOSE_PROJECT_NAME=/d' -e '/^IMAGE_REPO=/d' -e '/^IMAGE_TAG=/d' \
    -e '/_PASSWORD=/d' -e '/^BETTER_AUTH_SECRET=/d' -e '/^ENCRYPTION_KEY=/d' .env.prod.example
  echo "COMPOSE_PROJECT_NAME=dw-smoke"
  echo "IMAGE_REPO=$REGISTRY"
  echo "POSTGRES_PASSWORD=$(secret)"
  echo "DW_OWNER_PASSWORD=$(secret)"
  echo "DW_APP_PASSWORD=$(secret)"
  echo "BETTER_AUTH_SECRET=$(secret)"
  echo "ENCRYPTION_KEY=$(openssl rand -base64 32)"
} >"$WORK/srv/.env.prod"
chmod 600 "$WORK/srv/.env.prod"
cat >"$WORK/deploy.env" <<ENV
DEPLOY_HOST=smoke
DEPLOY_DIR=$WORK/srv
PUBLIC_URL=https://localhost
ENV

deploy() {
  DEPLOY_ENV="$WORK/deploy.env" DEPLOY_SSH="$WORK/bin/ssh" DEPLOY_BRANCH="$BRANCH" \
    DEPLOY_CURL_ARGS="${CURL_ARGS:-}" scripts/deploy.sh "$@"
}
status_is() {
  local out
  out=$(deploy --status)
  grep -q "current:  $1" <<<"$out" || fail "current is not ${1:0:12}: $out"
  grep -q "previous: $2" <<<"$out" || fail "previous is not ${2:0:12}: $out"
}
trust_caddy_ca() {
  dc cp caddy:/data/caddy/pki/authorities/local/root.crt "$WORK/caddy-root.crt" >/dev/null
  CURL_ARGS="--cacert $WORK/caddy-root.crt"
}
public_health() { curl -fsS --max-time 5 --cacert "$WORK/caddy-root.crt" https://localhost/health; }

step "1. deploy A"
# Caddy's local CA exists only once caddy runs: the first public check may fail, retry with it.
if ! deploy "$A"; then
  trust_caddy_ca
  status_is "$A" ""
  public_health | grep -q '"ok"' || fail "A not serving"
fi
trust_caddy_ca
status_is "$A" ""
pass "A deployed and ready"

step "2. deploy B with a failing migration"
if deploy "$B"; then fail "deploy of a failing migration succeeded"; fi
status_is "$A" ""
public_health | grep -q '"ok"' || fail "A stopped serving after the failed migration"
[ "$(curl -s -o /dev/null -w '%{http_code}' --cacert "$WORK/caddy-root.crt" https://localhost/health/ready)" = 404 ] ||
  fail "/health/ready is reachable through Caddy"
pass "failed migration: A still running, /health/ready 404 from outside"

step "2b. deploy B with an api that never gets ready → recorded as failed, rollback returns to A"
printf 'FROM %s\nCMD ["sleep", "600"]\n' "$REGISTRY/dw-api:$A" |
  docker build --quiet -t "$REGISTRY/dw-api:$B" - >/dev/null
docker push --quiet "$REGISTRY/dw-api:$B" >/dev/null
if deploy "$B"; then fail "deploy of an api that never gets ready succeeded"; fi
out=$(deploy --status)
grep -q "current:  $A" <<<"$out" || fail "a failed deploy became current: $out"
grep -q "failed:   $B" <<<"$out" || fail "failed deploy not recorded: $out"
deploy --rollback
status_is "$A" ""
deploy --status | grep -q failed && fail "failed marker kept after rollback"
[ "$(dc ps --format '{{.Image}}' api)" = "$REGISTRY/dw-api:$A" ] || fail "api is not running A"
pass "unhealthy B recorded as failed; rollback back to A, previous unchanged"

step "3. deploy B (fixed images)"
docker tag "$REGISTRY/dw-api:$A" "$REGISTRY/dw-api:$B"
docker push --quiet "$REGISTRY/dw-api:$B" >/dev/null
deploy "$B"
status_is "$B" "$A"
pass "B deployed"

step "4. rollback"
deploy --rollback
status_is "$A" "$B"
[ "$(dc ps --format '{{.Image}}' api)" = "$REGISTRY/dw-api:$A" ] || fail "api is not running A"
pass "rolled back to A; previous is B"

printf '\n\033[1;32m✔ deploy smoke test passed\033[0m\n'
