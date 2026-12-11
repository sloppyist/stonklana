#!/usr/bin/env bash
# Build a signed release APK that reads the production API. The release key and its passwords are
# read from Gradle properties (see app/plugins/with-release-signing.js), normally in
# ~/.gradle/gradle.properties; without them the APK is signed with the debug key and Phantom will not
# match it to stonklana.com/.well-known/assetlinks.json. arm64-v8a only: the Seeker and every
# current Android phone; drop -PreactNativeArchitectures to build all four.
set -euo pipefail
cd "$(dirname "$0")/../app"
API=${API_URL:-https://api.stonklana.com}
npx expo prebuild -p android --no-install
(cd android && EXPO_PUBLIC_SNAPSHOT_BASE_URL=$API NODE_ENV=production ./gradlew assembleRelease -PreactNativeArchitectures=arm64-v8a --console=plain)
APK=android/app/build/outputs/apk/release/app-release.apk
BUNDLE=android/app/build/intermediates/assets/release/mergeReleaseAssets/index.android.bundle
grep -aq "$API" "$BUNDLE" || { echo "the bundle does not contain $API (stale Metro cache? rerun after npx expo start --clear)" >&2; exit 1; }
echo "$PWD/$APK"
