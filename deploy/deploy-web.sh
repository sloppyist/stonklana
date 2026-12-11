#!/usr/bin/env bash
# Build the web app against the production API and publish it to Cloudflare Pages (project
# "stonklana", served at stonklana.com and www). Rerun after any change to
# app/constants/mint-map.json: the stock detail pages are generated at build time.
# Needs CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID in proxy/.env.deploy.
set -euo pipefail
cd "$(dirname "$0")/.."
set -a; . proxy/.env.deploy; set +a
API=${API_URL:-https://api.stonklana.com}
cd app
rm -rf dist
# --clear: Metro caches transformed modules with EXPO_PUBLIC_* already inlined, so without it a
# previous local build's proxy URL can end up in the production bundle.
EXPO_PUBLIC_SNAPSHOT_BASE_URL=$API npx expo export -p web --clear
# Pages serves 404.html, with a 404 status, for any path without a file.
cp 'dist/+not-found.html' dist/404.html
grep -rq "$API" dist/_expo || { echo "the bundle does not contain $API" >&2; exit 1; }
if grep -rq 'localhost:' dist/_expo; then echo 'the bundle still points at localhost' >&2; exit 1; fi
# Run from outside app/: wrangler's Pages-to-Workers autoconfig otherwise edits package.json.
cd "$(mktemp -d)"
npx -y wrangler@4 pages deploy "$OLDPWD/dist" --project-name stonklana --branch main --commit-dirty=true
