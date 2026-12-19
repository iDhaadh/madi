#!/usr/bin/env bash
# Installs or updates Madi on Ubuntu/Debian. Run as root:  sudo bash install.sh
# Safe to run again: it updates the code and keeps the database and uploads.
set -euo pipefail

REPO="${MADI_REPO:-https://github.com/iDhaadh/madi.git}"
BRANCH="${MADI_BRANCH:-main}"
APP=/opt/madi
DATA=/var/lib/madi
BACKUPS=/var/backups/madi
PORT="${MADI_PORT:-3000}"
# Keep the listening address chosen at the last install unless MADI_HOST is given.
if [ -z "${MADI_HOST:-}" ] && [ -f /etc/systemd/system/madi.service ]; then
  MADI_HOST=$(sed -n 's/^Environment=HOST=//p' /etc/systemd/system/madi.service)
fi
MADI_HOST="${MADI_HOST:-127.0.0.1}"

[ "$(id -u)" -eq 0 ] || { echo "Please run with sudo: sudo bash install.sh"; exit 1; }
say() { printf '\n\033[1;36m== %s\033[0m\n' "$*"; }

say "1/6 System packages"
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq ca-certificates curl gnupg git sqlite3 >/dev/null

say "2/6 Node.js (22.13 or newer is required)"
node_ok() { command -v node >/dev/null && node -e 'const [a,b]=process.versions.node.split(".").map(Number);process.exit(a>22||(a===22&&b>=13)?0:1)'; }
if ! node_ok; then
  # Ubuntu's own Node.js 18 packages conflict with NodeSource's; remove them first.
  if dpkg -s nodejs 2>/dev/null | grep -q 'dfsg'; then
    echo "Removing Ubuntu's Node.js $(node --version 2>/dev/null) packages (too old for Madi)"
    apt-get remove -y -qq nodejs npm libnode-dev 'libnode1*' >/dev/null || true
    apt-get autoremove -y -qq >/dev/null || true
  fi
  # Official NodeSource repository for Node.js 24 LTS
  curl -fsSL https://deb.nodesource.com/setup_24.x -o /tmp/nodesource_setup.sh
  bash /tmp/nodesource_setup.sh >/dev/null
  apt-get install -y -qq nodejs >/dev/null
fi
echo "Node.js $(node --version) at $(command -v node)"

say "3/6 Service account and folders"
id madi >/dev/null 2>&1 || useradd --system --home-dir "$DATA" --shell /usr/sbin/nologin madi
mkdir -p "$DATA/uploads" "$BACKUPS"
chown -R madi:madi "$DATA" "$BACKUPS"
chmod 750 "$DATA" "$BACKUPS"

say "4/6 Application code from $REPO ($BRANCH)"
if [ -d "$APP/.git" ]; then
  git -C "$APP" fetch -q origin "$BRANCH"
  git -C "$APP" reset -q --hard "origin/$BRANCH"
else
  git clone -q --branch "$BRANCH" "$REPO" "$APP"
fi
chown -R root:root "$APP"
echo "Code at $(git -C "$APP" log -1 --format='%h %s')"

say "5/6 Background service and nightly backups"
sed -e "s#/usr/bin/node#$(command -v node)#" -e "s#^Environment=PORT=.*#Environment=PORT=$PORT#" -e "s#^Environment=HOST=.*#Environment=HOST=$MADI_HOST#" "$APP/deploy/madi.service" > /etc/systemd/system/madi.service
install -m 755 "$APP/deploy/backup.sh" /usr/local/bin/madi-backup
install -m 755 "$APP/deploy/install.sh" /usr/local/bin/madi-update
echo "20 2 * * * madi /usr/local/bin/madi-backup" > /etc/cron.d/madi-backup
systemctl daemon-reload
systemctl enable -q madi
systemctl restart madi
sleep 2
systemctl is-active --quiet madi && echo "Madi is running on $MADI_HOST:$PORT" || { journalctl -u madi -n 30 --no-pager; exit 1; }
curl -fsS "http://$MADI_HOST:$PORT/api/public/content" >/dev/null && echo "Guest content API answers."

say "6/6 First administrator"
USERS=$(sqlite3 "$DATA/madi.db" "SELECT COUNT(*) FROM users;" 2>/dev/null || echo 0)
if [ "$USERS" = "0" ]; then
  if [ -t 0 ]; then
    read -rp "Administrator work email: " EMAIL
    read -rp "Administrator name: " NAME
    sudo -u madi env MADI_DATA="$DATA" MADI_UPLOADS="$DATA/uploads" "$(command -v node)" "$APP/server.js" --create-admin "$EMAIL" "${NAME:-Administrator}"
    echo "Keep this password safe and change it after signing in (My account)."
  else
    echo "No users yet. Create one with:"
    echo "  sudo -u madi env MADI_DATA=$DATA node $APP/server.js --create-admin you@example.com \"Your Name\""
  fi
else
  echo "$USERS user account(s) already exist; none created."
fi

echo
echo "Done. Point the Cloudflare tunnel at http://$MADI_HOST:$PORT"
echo "Update later with:  sudo madi-update"
