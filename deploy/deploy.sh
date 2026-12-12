#!/usr/bin/env bash
# Deploy the proxy from this checkout to the server. Usage: BUDGET=analyst|basic|demo deploy/deploy.sh [user@host]
# BUDGET picks deploy/budget-$BUDGET.env, the CoinGecko call budget for the plan the key is on.
# Secrets come from proxy/.env and are streamed over SSH; they are never written to the repo or printed.
set -euo pipefail
cd "$(dirname "$0")/.."
TARGET=${1:-${STONKLANA_SSH:-ubuntu@stonklana-prod}}
BUDGET=${BUDGET:-analyst}
test -f "deploy/budget-$BUDGET.env" || { echo "no deploy/budget-$BUDGET.env"; exit 1; }
SSH=(ssh -i ~/.ssh/stonklana_deploy -o IdentitiesOnly=yes)

rsync -az --delete -e "${SSH[*]}" --rsync-path="sudo rsync" \
  --exclude node_modules --exclude data --exclude '.env*' --exclude test \
  proxy/ "$TARGET:/opt/stonklana/proxy/"
rsync -az -e "${SSH[*]}" --rsync-path="sudo rsync" app/constants/mint-map.json app/constants/week.ts "$TARGET:/opt/stonklana/app/constants/"

# Settings file + secrets -> /etc/stonklana/proxy.env
{ cat deploy/proxy.production.env "deploy/budget-$BUDGET.env"; echo; grep -E '^[A-Z_]+=' proxy/.env; } |
  "${SSH[@]}" "$TARGET" 'sudo install -m 640 -o root -g stonklana /dev/stdin /etc/stonklana/proxy.env'

"${SSH[@]}" "$TARGET" 'set -e
  sudo chown -R stonklana:stonklana /opt/stonklana
  cd /opt/stonklana/proxy && sudo -u stonklana env HOME=/opt/stonklana CI=true COREPACK_ENABLE_DOWNLOAD_PROMPT=0 pnpm install --frozen-lockfile --silent
  sudo systemctl restart stonklana-proxy
  sleep 3; systemctl is-active stonklana-proxy; curl -fsS localhost:8787/healthz; echo'
