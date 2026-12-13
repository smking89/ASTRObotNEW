#!/usr/bin/env bash
# Starts the bot from any directory. The systemd user service calls this script.
# Stop it with: systemctl --user stop astrobot
set -euo pipefail

# Move to the project root, the folder that holds package.json and .env.
cd "$(dirname "$(readlink -f "$0")")/.."

# systemd starts this with a small PATH. Set NODE_BIN to use another Node.
NODE_BIN="${NODE_BIN:-$(command -v node || echo /usr/bin/node)}"

exec "$NODE_BIN" --experimental-sqlite src/index.js
