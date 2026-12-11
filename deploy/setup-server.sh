#!/usr/bin/env bash
# One-time (idempotent) server setup for Ubuntu 24.04. Run as root: sudo bash setup-server.sh
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive

apt-get update -q
apt-get upgrade -yq
apt-get install -yq curl ca-certificates gnupg ufw unattended-upgrades rsync debian-keyring debian-archive-keyring apt-transport-https

# Node 24 (NodeSource) + pnpm via corepack
if ! node -v 2>/dev/null | grep -q '^v24'; then
  curl -fsSL https://deb.nodesource.com/setup_24.x | bash -
  apt-get install -yq nodejs
fi
corepack enable

# Caddy (official repo)
if ! command -v caddy >/dev/null; then
  curl -1sLf https://dl.cloudsmith.io/public/caddy/stable/gpg.key | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt > /etc/apt/sources.list.d/caddy-stable.list
  apt-get update -q && apt-get install -yq caddy
fi

# Service user and folders
id stonklana >/dev/null 2>&1 || useradd --system --home /opt/stonklana --shell /usr/sbin/nologin stonklana
install -d -o stonklana -g stonklana /opt/stonklana /opt/stonklana/proxy /opt/stonklana/proxy/data /opt/stonklana/app/constants
install -d -m 750 -o root -g stonklana /etc/stonklana

# SSH: keys only
sed -i -E 's/^#?PasswordAuthentication .*/PasswordAuthentication no/; s/^#?PermitRootLogin .*/PermitRootLogin no/' /etc/ssh/sshd_config
rm -f /etc/ssh/sshd_config.d/50-cloud-init.conf
systemctl reload ssh

# Firewall: SSH anywhere, 80 anywhere (ACME + redirect only), 443 from Cloudflare only.
CF_V4=$(curl -fsS https://www.cloudflare.com/ips-v4)
CF_V6=$(curl -fsS https://www.cloudflare.com/ips-v6)
ufw --force reset >/dev/null
ufw default deny incoming
ufw default allow outgoing
ufw allow OpenSSH
ufw allow 80/tcp
for r in $CF_V4 $CF_V6; do ufw allow from "$r" to any port 443 proto tcp; done
ufw --force enable

# Caddy config with the current Cloudflare ranges
RANGES=$(echo $CF_V4 $CF_V6)
sed "s|__CF_RANGES__|$RANGES|" /tmp/stonklana-deploy/Caddyfile.tmpl > /etc/caddy/Caddyfile

install -m 644 /tmp/stonklana-deploy/stonklana-proxy.service /etc/systemd/system/stonklana-proxy.service
systemctl daemon-reload
systemctl enable caddy stonklana-proxy >/dev/null
systemctl reload-or-restart caddy
dpkg-reconfigure -f noninteractive unattended-upgrades
echo "setup done"
