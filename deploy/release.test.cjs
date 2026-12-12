const { test } = require('node:test')
const assert = require('node:assert/strict')
const { spawnSync } = require('node:child_process')
const { verifySigner } = require('./check-apk.cjs')

test('production builds pin both origins and reject conflicting overrides', () => {
  const run = env => spawnSync('bash', ['-eu', '-c', '. ./release-env.sh; test "$EXPO_PUBLIC_SWAP_BASE_URL" = https://api.stonklana.com && test "$EXPO_PUBLIC_SNAPSHOT_BASE_URL" = "$EXPO_PUBLIC_SWAP_BASE_URL"'], { cwd: __dirname, env })
  assert.equal(run({}).status, 0)
  for (const key of ['API_URL', 'EXPO_PUBLIC_SWAP_BASE_URL', 'EXPO_PUBLIC_SNAPSHOT_BASE_URL']) {
    assert.equal(run({[key]: 'https://wrong.invalid'}).status, 1)
  }
})

test('requires exactly one matching signer for the app package', () => {
  const target = { namespace: 'android_app', package_name: 'com.stonklana.app', sha256_cert_fingerprints: [Array(32).fill('AB').join(':')] }
  const line = 'Signer #1 certificate SHA-256 digest: ' + 'ab'.repeat(32) + '\n'
  verifySigner(line, [{target}])
  verifySigner(line.replace('Signer #1','V2 Signer:'), [{target}])
  for (const invalid of ['', line.replace('ab', 'cd'), line + line.replace('#1', '#2')]) {
    assert.throws(() => verifySigner(invalid, [{target}]))
  }
  assert.throws(() => verifySigner(line, [{target:{...target,package_name:'other'}}]))
})
