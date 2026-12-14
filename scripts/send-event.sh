#!/usr/bin/env bash
# Send one event to Pult from a server or script.
#
#   PULT_APP=tezga PULT_SECRET_FILE=/etc/pult.secret scripts/send-event.sh deploy "Deploy 62f2ef2 gotov" "Zdravlje OK" "https://tezga.com.hr" [urgent]
#
# kind: info | deploy | booking | message | budget | backup | question
# The secret is read from a root-only file (never from the command line, so it stays out of history and `ps`).
# Needs: bash, openssl, curl, python3 (only to build JSON safely).
set -euo pipefail

PULT_URL="${PULT_URL:-https://pult.kharcan.trade}"
APP="${PULT_APP:?set PULT_APP (tezga, spletica, uplatnice, ladica, picassist)}"
SECRET_FILE="${PULT_SECRET_FILE:?set PULT_SECRET_FILE (file that holds this app's Pult secret)}"
KIND="${1:?kind}"
TITLE="${2:?title}"
TEXT="${3:-}"
LINK="${4:-}"
URGENT="${5:-}"

SECRET="$(tr -d ' \n\r' < "$SECRET_FILE")"
BODY="$(KIND="$KIND" TITLE="$TITLE" TEXT="$TEXT" LINK="$LINK" URGENT="$URGENT" python3 -c '
import json, os
print(json.dumps({"kind": os.environ["KIND"], "title": os.environ["TITLE"], "text": os.environ["TEXT"],
                  "link": os.environ["LINK"], "urgent": os.environ["URGENT"] == "urgent"}, ensure_ascii=False))')"
TIME="$(date +%s)"
SIG="$(printf '%s.%s' "$TIME" "$BODY" | openssl dgst -sha256 -hmac "$SECRET" -r | cut -d' ' -f1)"
unset SECRET

curl -sS --max-time 15 -X POST "$PULT_URL/in/event" \
  -H "content-type: application/json" \
  -H "x-pult-app: $APP" -H "x-pult-time: $TIME" -H "x-pult-signature: $SIG" \
  --data-binary "$BODY"
echo
