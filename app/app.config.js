const fs = require('node:fs')
const path = require('node:path')

// Dynamic additions that depend on local credentials or the build environment. app.json stays the
// source of truth for the public config; neither google-services.json nor an Expo project id is a secret,
// but the Firebase file is deliberately gitignored so credentials never enter the repo.
module.exports = ({ config }) => {
  const next = { ...config, android: { ...config.android } }
  if (fs.existsSync(path.join(__dirname, 'google-services.json')))
    next.android.googleServicesFile = './google-services.json'
  const projectId = process.env.EXPO_PUBLIC_EAS_PROJECT_ID || process.env.EAS_PROJECT_ID
  if (projectId) {
    next.extra = { ...next.extra, eas: { ...(next.extra?.eas ?? {}), projectId } }
  }
  return next
}
