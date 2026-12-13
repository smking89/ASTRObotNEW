#!/usr/bin/env bash
# Installs the systemd user services for this copy of AstroBot.
#
#   bash scripts/install-service.sh            # install and start at boot
#   bash scripts/install-service.sh --uninstall
#
# The unit files hold absolute paths, so this script fills them in for the
# folder the bot lives in now. Run it again after you move the project.
set -euo pipefail

ROOT=$(cd "$(dirname "$(readlink -f "$0")")/.." && pwd)
UNIT_DIR="$HOME/.config/systemd/user"
BOT_UNIT="$UNIT_DIR/astrobot.service"
ALERT_UNIT="$UNIT_DIR/astrobot-alert.service"

if [ "${1:-}" = "--uninstall" ]; then
  systemctl --user disable --now astrobot 2>/dev/null || true
  rm -f "$BOT_UNIT" "$ALERT_UNIT"
  systemctl --user daemon-reload
  echo "Removed the AstroBot units. The bot no longer starts at boot."
  exit 0
fi

mkdir -p "$UNIT_DIR"

# Render each unit: @ROOT@ becomes the folder this copy lives in now.
for unit in astrobot astrobot-alert; do
  target="$UNIT_DIR/$unit.service"
  sed "s#@ROOT@#$ROOT#g" "$ROOT/scripts/$unit.service" > "$target"
done

chmod +x "$ROOT/scripts/start-bot.sh" "$ROOT/scripts/notify-failure.sh"

systemctl --user daemon-reload
systemctl --user enable --now astrobot
loginctl enable-linger "$USER" >/dev/null 2>&1 || true

echo "Installed for $ROOT"
systemctl --user is-active astrobot
