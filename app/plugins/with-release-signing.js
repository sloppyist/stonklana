// Signs release builds with the Stonklana release key, kept outside the repo. The key's path and
// passwords come from Gradle properties (STONKLANA_RELEASE_STORE_FILE, _STORE_PASSWORD, _KEY_ALIAS,
// _KEY_PASSWORD), normally in ~/.gradle/gradle.properties. Without them, release builds keep the
// debug key, so CI's prebuild and contributors' builds still work.
const { withAppBuildGradle } = require('expo/config-plugins')

const SIGNING_CONFIG = `
        release {
            if (project.hasProperty('STONKLANA_RELEASE_STORE_FILE')) {
                storeFile file(STONKLANA_RELEASE_STORE_FILE)
                storePassword STONKLANA_RELEASE_STORE_PASSWORD
                keyAlias STONKLANA_RELEASE_KEY_ALIAS
                keyPassword STONKLANA_RELEASE_KEY_PASSWORD
            }
        }`

module.exports = function withReleaseSigning(config) {
  return withAppBuildGradle(config, (cfg) => {
    let gradle = cfg.modResults.contents
    if (gradle.includes('STONKLANA_RELEASE_STORE_FILE')) return cfg
    gradle = gradle.replace(/signingConfigs \{\n/, (m) => `${m}${SIGNING_CONFIG.slice(1)}\n`)
    // Point the release build type at the release config when the key is configured.
    gradle = gradle.replace(
      /(release \{\n(?:\s*\/\/[^\n]*\n)*\s*)signingConfig signingConfigs\.debug/,
      "$1signingConfig project.hasProperty('STONKLANA_RELEASE_STORE_FILE') ? signingConfigs.release : signingConfigs.debug",
    )
    if (!gradle.includes('signingConfigs.release :'))
      throw new Error('with-release-signing: build.gradle layout changed')
    cfg.modResults.contents = gradle
    return cfg
  })
}
