#!/usr/bin/env bash
# Posts a short message when the bot stops. The unit calls this on failure.
# Set ALERT_WEBHOOK_URL in .env to a Discord webhook to receive it.
set -u

cd "$(dirname "$(readlink -f "$0")")/.." || exit 0

URL=$(grep -E '^ALERT_WEBHOOK_URL=' .env 2>/dev/null | tail -1 | cut -d= -f2- | tr -d '"'"'"' ')

if [ -z "$URL" ]; then
  echo "ALERT_WEBHOOK_URL is not set; no alert sent."
  exit 0
fi

MESSAGE="⚠️ AstroBot stopped. Check: journalctl --user -u astrobot -n 50"

curl -sS --max-time 10 -X POST -H 'Content-Type: application/json' \
  --data "{\"content\":\"${MESSAGE}\"}" "$URL" >/dev/null || exit 0

echo "Failure alert sent."
