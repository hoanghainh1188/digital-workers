#!/usr/bin/env bash
# Fails when a built image carries a secret (spec server-deployment, "Bí mật trên máy chủ"):
# any .env file other than the examples, or a value from .env.prod.example / .env in its
# default environment. Usage: scripts/check-image-secrets.sh <image>...
set -euo pipefail
cd "$(dirname "$0")/.."

[ "$#" -gt 0 ] || { echo "usage: $0 <image>..." >&2; exit 2; }

# Secret-looking values from the env files present on this machine (never printed).
secret_values() {
  local file
  for file in .env .env.prod.example; do
    [ -f "$file" ] || continue
    grep -E '^[A-Z0-9_]*(SECRET|PASSWORD|KEY|TOKEN)[A-Z0-9_]*=' "$file" \
      | cut -d= -f2- | sed -e 's/^"//' -e 's/"$//' | awk 'length($0) >= 8'
  done
}

status=0
for image in "$@"; do
  # 1. No env file in the image (outside node_modules).
  found=$(docker run --rm --entrypoint sh "$image" -c \
    "find / -xdev \\( -path /proc -o -path '*/node_modules' \\) -prune -o -type f -name '.env*' -print 2>/dev/null \
      | grep -vE '/\\.env(\\.prod)?\\.example$' || true")
  if [ -n "$found" ]; then
    echo "✗ $image contains env files:" >&2
    echo "$found" >&2
    status=1
  fi
  # 2. No secret value in the image's default environment.
  env_dump=$(docker image inspect --format '{{range .Config.Env}}{{println .}}{{end}}' "$image")
  while IFS= read -r value; do
    [ -n "$value" ] || continue
    if grep -qF -- "$value" <<<"$env_dump"; then
      echo "✗ $image has a secret value from an env file in its environment" >&2
      status=1
    fi
  done < <(secret_values)
  [ "$status" -eq 0 ] && echo "✓ $image: no env files, no secret values"
done
exit "$status"
