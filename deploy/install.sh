#!/usr/bin/env bash
# Run once on the server, as root, from a copy of this repo: sudo bash deploy/install.sh
# Safe to run again, for example after changes to the files in deploy/.
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "Run with sudo." >&2; exit 1; }
docker compose version >/dev/null || { echo "Docker with the compose plugin is needed." >&2; exit 1; }
command -v systemctl >/dev/null || { echo "This script needs systemd." >&2; exit 1; }
from=$(cd "$(dirname "$0")" && pwd)
to=/opt/julequiz

install -d -m 750 "$to"
install -m 644 "$from/compose.yml" "$to/compose.yml"
install -m 755 "$from/update.sh" "$to/update.sh"
if [ ! -f "$to/.env" ]; then
  (umask 077; echo "HOST_CODE=$(od -An -N8 -tx1 /dev/urandom | tr -d ' \n')" > "$to/.env")
fi

cat > /etc/systemd/system/julequiz-update.service <<UNIT
[Unit]
Description=Update Arnholms Julequiz
Wants=network-online.target
After=network-online.target docker.service

[Service]
Type=oneshot
ExecStart=$to/update.sh
UNIT
cat > /etc/systemd/system/julequiz-update.timer <<UNIT
[Unit]
Description=Look for a new version of Arnholms Julequiz every hour

[Timer]
OnBootSec=1min
OnCalendar=hourly

[Install]
WantedBy=timers.target
UNIT
systemctl daemon-reload
"$to/update.sh"
(cd "$to" && docker compose up --detach --wait) # applies changed settings
systemctl enable julequiz-update.timer
systemctl restart julequiz-update.timer # applies a changed schedule
echo "Done. The code for the TV screen is in $to/.env"
