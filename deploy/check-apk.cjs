const { execFileSync } = require('node:child_process')

function verifySigner(output, links) {
  const digests = Array.from(output.matchAll(/^(?:Signer #\d+|V[1-4](?:\.\d+)? Signer:) certificate SHA-256 digest: ([a-f0-9]{64})\s*$/gim), m => m[1].toUpperCase())
  const allowed = links.filter(link => link.target?.namespace === 'android_app' && link.target.package_name === 'com.stonklana.app')
    .flatMap(link => link.target.sha256_cert_fingerprints).map(value => value.replaceAll(':', '').toUpperCase())
  if (digests.length !== 1 || !allowed.includes(digests[0])) throw Error('APK signer does not match the Stonklana asset links')
}

if (require.main === module) {
  const [signer, apk] = process.argv.slice(2)
  const output = execFileSync(signer, ['verify', '--print-certs', apk], { encoding: 'utf8' })
  verifySigner(output, require('../site/.well-known/assetlinks.json'))
}
module.exports = { verifySigner }
