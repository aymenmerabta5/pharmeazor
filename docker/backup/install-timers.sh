#!/usr/bin/env bash
# Install the production backup systemd timers (docs/BACKUP.md).
# Usage: sudo docker/backup/install-timers.sh [DEPLOY_PATH]
# DEPLOY_PATH defaults to the repository/deploy root containing this script
# (docker/backup/../../). Units are copied to /etc/systemd/system with the
# placeholder path substituted; re-running updates them in place.
set -euo pipefail

if [ "$(id -u)" != "0" ]; then
  echo "install-timers: must run as root (sudo)" >&2
  exit 1
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DEPLOY_PATH="${1:-$(cd "$SCRIPT_DIR/../.." && pwd)}"
UNIT_SRC="$SCRIPT_DIR/systemd"
UNIT_DST="/etc/systemd/system"

if [ ! -f "$DEPLOY_PATH/docker/backup/run-backup.sh" ]; then
  echo "install-timers: $DEPLOY_PATH/docker/backup/run-backup.sh not found" >&2
  exit 1
fi

for unit in "$UNIT_SRC"/*; do
  name="$(basename "$unit")"
  sed "s#__DEPLOY_PATH__#$DEPLOY_PATH#g" "$unit" > "$UNIT_DST/$name"
  echo "installed $UNIT_DST/$name"
done

systemctl daemon-reload
for timer in pharmeazor-backup-full pharmeazor-backup-diff pharmeazor-backup-check \
             pharmeazor-backup-verify pharmeazor-backup-weekly pharmeazor-backup-drill; do
  systemctl enable --now "$timer.timer"
done
systemctl list-timers 'pharmeazor-backup-*' --no-pager || true
