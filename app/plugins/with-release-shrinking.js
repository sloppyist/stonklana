// Shrinks release builds: R8 removes unused code and shrinkResources drops unused resources, which
// roughly halves the APK. Libraries that reach classes only by reflection must ship keep rules; if a
// release build crashes at runtime with ClassNotFound or NoSuchMethod, add a -keep rule here.
const { withGradleProperties, withDangerousMod } = require('expo/config-plugins')
const fs = require('fs')
const path = require('path')

const PROPS = {
  'android.enableMinifyInReleaseBuilds': 'true',
  'android.enableShrinkResourcesInReleaseBuilds': 'true',
}

// Keep rules for libraries that reach native or Kotlin classes by name.
const KEEP_RULES = `
# Stonklana: classes reached by name from JS/C++ (Mobile Wallet Adapter)
-keep class com.solana.** { *; }
-keep class com.solanamobile.** { *; }
-dontwarn com.solana.**
`

module.exports = function withReleaseShrinking(config) {
  config = withGradleProperties(config, (cfg) => {
    for (const [key, value] of Object.entries(PROPS)) {
      cfg.modResults = cfg.modResults.filter((item) => !(item.type === 'property' && item.key === key))
      cfg.modResults.push({ type: 'property', key, value })
    }
    return cfg
  })
  return withDangerousMod(config, [
    'android',
    async (cfg) => {
      const file = path.join(cfg.modRequest.platformProjectRoot, 'app', 'proguard-rules.pro')
      const current = fs.readFileSync(file, 'utf8')
      if (!current.includes('# Stonklana:')) fs.writeFileSync(file, current + KEEP_RULES)
      return cfg
    },
  ])
}
