#!/usr/bin/env bash
# Connects a worker's Telegram bot through the API (change add-channel-telegram D12), until the
# "Kênh chat" screen exists (change 6b). The token is read from stdin, never from an argument,
# so it does not end up in shell history or `ps`; it is never printed.
#
#   DW_SESSION_COOKIE='<cookie of a signed-in Owner / Admin>' \
#     scripts/telegram-connect.sh https://staging.example.vn <worker id>
#   (then paste the token from BotFather and press Enter)
#
# DW_ORIGIN overrides the Origin header (default: the base URL), e.g. for a local api.
set -euo pipefail
[ "$#" -eq 2 ] || { echo "usage: $0 <base url> <worker id>" >&2; exit 2; }
BASE=${1%/}
WORKER=$2
[[ "$WORKER" =~ ^[0-9a-fA-F-]{36}$ ]] || { echo "worker id must be a UUID" >&2; exit 2; }
: "${DW_SESSION_COOKIE:?set DW_SESSION_COOKIE to the session cookie of an Owner / Admin}"
ORIGIN=${DW_ORIGIN:-$BASE}

if [ -t 0 ]; then printf 'Bot token: ' >&2; fi
IFS= read -rs TOKEN || true
if [ -t 0 ]; then printf '\n' >&2; fi
[[ "$TOKEN" =~ ^[0-9]{5,16}:[A-Za-z0-9_-]{30,64}$ ]] || { echo "that is not a Telegram bot token" >&2; exit 2; }

# The body goes through a file: curl never sees the token on its command line.
BODY=$(mktemp)
OUT=$(mktemp)
trap 'rm -f "$BODY" "$OUT"' EXIT
printf '{"token":"%s"}' "$TOKEN" > "$BODY"
unset TOKEN
STATUS=$(curl -sS -o "$OUT" -w '%{http_code}' \
  -X POST "$BASE/api/workers/$WORKER/channels/telegram" \
  -H "origin: $ORIGIN" -H 'content-type: application/json' \
  -H "cookie: $DW_SESSION_COOKIE" --data-binary @"$BODY")
# The API answers with the bot's name and status only ("token đã cấu hình").
cat "$OUT"
echo
[ "$STATUS" = "201" ] || { echo "connect failed: HTTP $STATUS" >&2; exit 1; }
