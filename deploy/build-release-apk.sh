#!/usr/bin/env bash
# Build a signed release APK that reads the production API. The release key and its passwords are
# read from Gradle properties (see app/plugins/with-release-signing.js), normally in
# ~/.gradle/gradle.properties; missing credentials or an unexpected certificate stop the release. arm64-v8a only: the Seeker and every
# current Android phone; drop -PreactNativeArchitectures to build all four.
set -euo pipefail
cd "$(dirname "$0")/../app"
. ../deploy/release-env.sh
SIGNER=$(command -v apksigner || find "${ANDROID_HOME:-${ANDROID_SDK_ROOT:-$HOME/Android/sdk}}/build-tools" -name apksigner -type f | sort -V | tail -1)
test -x "$SIGNER" || { echo "Android apksigner required" >&2; exit 1; }
grep -q reddit node_modules/react-native-share/android/src/main/java/cl/json/RNShareImpl.java || { echo "react-native-share patch not applied: run pnpm install in app/" >&2; exit 1; }
npx expo prebuild -p android --no-install
grep -q "android.enableMinifyInReleaseBuilds=true" android/gradle.properties || { echo "R8 shrinking is off: app/plugins/with-release-shrinking.js must be listed in app.json plugins (and committed). Refusing to build an unshrunk APK." >&2; exit 1; }
grep -q 'signingConfig signingConfigs.release' android/app/build.gradle || exit 1
(cd android && NODE_ENV=production ./gradlew assembleRelease --rerun-tasks -PreactNativeArchitectures=arm64-v8a --console=plain)
APK=android/app/build/outputs/apk/release/app-release.apk
BUNDLE=android/app/build/intermediates/assets/release/mergeReleaseAssets/index.android.bundle
grep -aq "$API" "$BUNDLE" || { echo "the bundle does not contain $API (stale Metro cache? rerun after npx expo start --clear)" >&2; exit 1; }
node ../deploy/check-apk.cjs "$SIGNER" "$APK"
echo "$PWD/$APK"
