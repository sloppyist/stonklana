#!/usr/bin/env bash
# Publish the landing page (site/) to Cloudflare Pages (project "stonklana-home", served at
# stonklana.com and www). The app itself is deployed by deploy-web.sh to app.stonklana.com.
# site/.well-known/assetlinks.json lives here: the Android app identifies itself to wallets as
# https://stonklana.com. Needs CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID in proxy/.env.deploy.
set -euo pipefail
cd "$(dirname "$0")/.."
set -a; . proxy/.env.deploy; set +a
SITE=$PWD/site
cd "$(mktemp -d)"
npx -y wrangler@4 pages deploy "$SITE" --project-name stonklana-home --branch main --commit-dirty=true
