#!/usr/bin/env bash
# Publish a signed OTA update (JS + assets only) to api.stonklana.com/ota.
#
#   deploy/publish-ota.sh [user@host] "what changed"
#   deploy/publish-ota.sh [user@host] --rollback-to <update-id|embedded>
#
# The manifest is signed with AWS KMS (alias/stonklana-ota-release) by
# proxy/src/ota-publish.ts and verified against the certificate the APK pins
# before anything uploads; the VPS only ever receives complete pre-signed
# files and an atomic pointer flip. Signing needs the operator's AWS profile
# (default profile; OTA_KMS_KEY_ID / AWS_REGION override). The update targets
# the fingerprint runtime version of this checkout — publish from the same
# tree state the OTA-capable APK was built from, or devices on other runtimes
# simply see "no update".
set -euo pipefail
cd "$(dirname "$0")/.."
TARGET=${1:-}
if [[ "$TARGET" == *@* ]]; then shift; else TARGET=${OTA_SSH_TARGET:-ubuntu@77.216.245.60}; fi
export OTA_SSH_TARGET="$TARGET"

if [[ "${1:-}" == "--rollback-to" ]]; then
  cd proxy
  exec pnpm exec tsx src/ota-publish.ts --channel production "$@"
fi

MESSAGE=${1:?usage: restart with a change message, e.g. "fix swap sheet padding"}
cd app
. ../deploy/release-env.sh
DIST=$(mktemp -d)
trap 'rm -rf "$DIST"' EXIT
npx expo export -p android --clear --output-dir "$DIST"
cd ../proxy
pnpm exec tsx src/ota-publish.ts --channel production --dist-dir "$DIST" --message "$MESSAGE"
