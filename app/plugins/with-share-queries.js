// Lets the app see whether X and Reddit are installed (Android 11+ package visibility), so the
// share buttons can hand them an image and caption directly.
const { withAndroidManifest } = require('expo/config-plugins')

const PACKAGES = ['com.twitter.android', 'com.reddit.frontpage']

module.exports = (config) =>
  withAndroidManifest(config, (c) => {
    const manifest = c.modResults.manifest
    manifest.queries = manifest.queries ?? [{}]
    const queries = manifest.queries[0]
    queries.package = queries.package ?? []
    for (const name of PACKAGES) {
      if (!queries.package.some((p) => p.$['android:name'] === name))
        queries.package.push({ $: { 'android:name': name } })
    }
    return c
  })
