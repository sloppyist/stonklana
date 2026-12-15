import { createHash, createSign, generateKeyPairSync } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import type { IncomingMessage } from 'node:http'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { loadConfig } from '../src/config.ts'
import { createOtaHandler, manifestPartBody } from '../src/ota.ts'
import {
  assertSegment,
  awsKmsSignArgs,
  buildManifest,
  buildMultipart,
  MULTIPART_BOUNDARY,
  pointerRelPath,
  resolveRuntimeVersion,
  rollbackDirective,
  signBodyWithAwsKms,
  verifyWithCertificate,
} from '../src/ota-publish.ts'
import { tempDir } from './helpers.ts'

const RUNTIME = '2cd5cba08c3bd885eea538781e14b0273a35d0aa'
const BASE = 'https://api.stonklana.com/ota'
const MANIFEST_BODY = JSON.stringify({
  id: '11111111-2222-3333-4444-555555555555',
  createdAt: '2026-12-15T00:00:00.000Z',
  runtimeVersion: RUNTIME,
  launchAsset: { hash: 'abc', key: 'deadbeef', fileExtension: '.bundle', contentType: 'application/javascript', url: `${BASE}/assets/deadbeef.bundle` },
  assets: [],
  metadata: { channel: 'production', message: 'test' },
  extra: {},
})

function fakeReq(headers: Record<string, string>, method = 'GET'): IncomingMessage {
  return { headers, method } as unknown as IncomingMessage
}

const manifestHeaders = (over: Record<string, string> = {}) => ({
  'expo-platform': 'android',
  'expo-runtime-version': RUNTIME,
  'expo-channel-name': 'production',
  accept: 'multipart/mixed',
  ...over,
})

async function otaFixture() {
  const dir = await tempDir()
  const multipart = buildMultipart({ partName: 'manifest', body: MANIFEST_BODY, signature: 'ZmFrZS1zaWc=', keyid: 'main' })
  const rel = pointerRelPath('production', RUNTIME)
  await mkdir(join(dir, ...rel.split('/').slice(0, -1)), { recursive: true })
  await writeFile(join(dir, ...rel.split('/')), multipart)
  const assetName = `${createHash('md5').update('png-bytes').digest('hex')}.png`
  await mkdir(join(dir, 'assets'), { recursive: true })
  await writeFile(join(dir, 'assets', assetName), 'png-bytes')
  return { dir, multipart, assetName }
}

describe('ota manifest endpoint', () => {
  it('serves the published multipart file byte for byte', async () => {
    const { dir, multipart } = await otaFixture()
    const handler = createOtaHandler({ dir })
    const res = await handler.handle(fakeReq(manifestHeaders()), '/ota/manifest')
    expect(res.status).toBe(200)
    expect(res.body.toString('utf8')).toBe(multipart)
    expect(res.headers['content-type']).toBe(`multipart/mixed; boundary=${MULTIPART_BOUNDARY}`)
    expect(res.headers['cache-control']).toBe('private, max-age=0')
    expect(res.headers['expo-protocol-version']).toBe('1')
  })

  it('answers 204 when nothing is published for the triple, and through a pointer symlink', async () => {
    const { dir } = await otaFixture()
    const handler = createOtaHandler({ dir })
    const other = await handler.handle(fakeReq(manifestHeaders({ 'expo-runtime-version': 'deadbeef' })), '/ota/manifest')
    expect(other.status).toBe(204)
    expect(other.body.length).toBe(0)
    const noChannel = await handler.handle(fakeReq({ 'expo-platform': 'android', 'expo-runtime-version': RUNTIME }), '/ota/manifest')
    expect(noChannel.status).toBe(200) // production is the default channel
  })

  it('rejects bad platform, runtime, channel and protocol before touching disk', async () => {
    const { dir } = await otaFixture()
    const handler = createOtaHandler({ dir })
    expect((await handler.handle(fakeReq(manifestHeaders({ 'expo-platform': 'windows' })), '/ota/manifest')).status).toBe(400)
    expect((await handler.handle(fakeReq(manifestHeaders({ 'expo-runtime-version': '../secret' })), '/ota/manifest')).status).toBe(400)
    expect((await handler.handle(fakeReq(manifestHeaders({ 'expo-runtime-version': 'a/b' })), '/ota/manifest')).status).toBe(400)
    expect((await handler.handle(fakeReq(manifestHeaders({ 'expo-channel-name': '..' })), '/ota/manifest')).status).toBe(400)
    expect((await handler.handle(fakeReq(manifestHeaders({ 'expo-protocol-version': '2' })), '/ota/manifest')).status).toBe(406)
    expect((await handler.handle(fakeReq({}), '/ota/manifest')).status).toBe(400)
  })

  it('serves plain JSON for a JSON-only client, with the signature header', async () => {
    const { dir } = await otaFixture()
    const handler = createOtaHandler({ dir })
    const res = await handler.handle(fakeReq(manifestHeaders({ accept: 'application/expo+json' })), '/ota/manifest')
    expect(res.status).toBe(200)
    expect(res.body.toString('utf8')).toBe(MANIFEST_BODY)
    expect(res.headers['expo-signature']).toContain('sig="ZmFrZS1zaWc="')
    expect(res.headers['expo-signature']).toContain('keyid="main"')
    expect(manifestPartBody(buildMultipart({ partName: 'directive', body: '{}', signature: 'x', keyid: 'main' }))).toBeNull()
  })

  it('refuses JSON negotiation for a rollback directive (multipart only)', async () => {
    const dir = await tempDir()
    const rel = pointerRelPath('production', RUNTIME)
    await mkdir(join(dir, ...rel.split('/').slice(0, -1)), { recursive: true })
    await writeFile(
      join(dir, ...rel.split('/')),
      buildMultipart({ partName: 'directive', body: JSON.stringify(rollbackDirective()), signature: 'ZmFrZS1zaWc=', keyid: 'main' }),
    )
    const handler = createOtaHandler({ dir })
    expect((await handler.handle(fakeReq(manifestHeaders({ accept: 'application/json' })), '/ota/manifest')).status).toBe(406)
    expect((await handler.handle(fakeReq(manifestHeaders()), '/ota/manifest')).status).toBe(200)
  })

  it('serves immutable content-addressed assets and rejects traversal', async () => {
    const { dir, assetName } = await otaFixture()
    const handler = createOtaHandler({ dir })
    const res = await handler.handle(fakeReq({}), `/ota/assets/${assetName}`)
    expect(res.status).toBe(200)
    expect(res.body.toString()).toBe('png-bytes')
    expect(res.headers['cache-control']).toContain('immutable')
    expect(res.headers['content-type']).toBe('image/png')
    expect((await handler.handle(fakeReq({}), '/ota/assets/..%2fsecret')).status).toBe(404)
    expect((await handler.handle(fakeReq({}), '/ota/assets/xyz.png')).status).toBe(404)
    expect((await handler.handle(fakeReq({}, 'POST'), '/ota/manifest')).status).toBe(405)
  })
})

describe('ota config', () => {
  it('is enabled by default under data/ota and can be turned off', () => {
    const on = loadConfig({}, '/w')
    expect(on.ota.enabled).toBe(true)
    expect(on.ota.dir).toBe('/w/data/ota')
    expect(loadConfig({ OTA_ENABLED: '0' }).ota.enabled).toBe(false)
    expect(loadConfig({ OTA_DIR: '/srv/ota' }, '/w').ota.dir).toBe('/srv/ota')
  })
})

describe('ota publisher', () => {
  async function distFixture() {
    const dist = await tempDir()
    await mkdir(join(dist, '_expo/static/js/android'), { recursive: true })
    await mkdir(join(dist, 'assets'), { recursive: true })
    await writeFile(join(dist, '_expo/static/js/android/index-abc.hbc'), 'bundle-bytes')
    await writeFile(join(dist, 'assets/iconhash'), 'png-bytes')
    await writeFile(
      join(dist, 'metadata.json'),
      JSON.stringify({
        version: 0,
        fileMetadata: {
          android: {
            bundle: '_expo/static/js/android/index-abc.hbc',
            assets: [{ path: 'assets/iconhash', ext: 'png' }],
          },
        },
      }),
    )
    return dist
  }

  it('builds a protocol manifest with hashed, content-addressed assets', async () => {
    const dist = await distFixture()
    const { manifest, files, body } = buildManifest({
      distDir: dist,
      runtimeVersion: RUNTIME,
      baseUrl: BASE,
      expoClient: { name: 'Stonklana' },
      channel: 'production',
      message: 'fix x',
    })
    expect(manifest.runtimeVersion).toBe(RUNTIME)
    expect(manifest.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/)
    expect(manifest.metadata).toEqual({ channel: 'production', message: 'fix x' })
    const launch = manifest.launchAsset as { key: string; fileExtension: string; contentType: string; url: string; hash: string }
    expect(launch.fileExtension).toBe('.bundle')
    expect(launch.contentType).toBe('application/javascript')
    expect(launch.hash).toBe(createHash('sha256').update('bundle-bytes').digest('base64url'))
    const asset = (manifest.assets as typeof launch[])[0] as typeof launch
    expect(asset.key).toBe(createHash('md5').update('png-bytes').digest('hex'))
    expect(asset.url).toBe(`${BASE}/assets/${asset.key}.png`)
    expect(files.map((f) => f.name)).toContain(`${asset.key}.png`)
    expect(JSON.parse(body).id).toBe(manifest.id)
  })

  it('verifies signatures against the pinned certificate and rejects a wrong key', () => {
    const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
    const other = generateKeyPairSync('rsa', { modulusLength: 2048 })
    const sign = (key: typeof privateKey) => {
      const s = createSign('RSA-SHA256')
      s.update(MANIFEST_BODY, 'utf8')
      s.end()
      return s.sign(key, 'base64')
    }
    const pubPem = publicKey.export({ type: 'spki', format: 'pem' }).toString()
    expect(verifyWithCertificate(MANIFEST_BODY, sign(privateKey), pubPem)).toBe(true)
    expect(verifyWithCertificate(MANIFEST_BODY, sign(other.privateKey), pubPem)).toBe(false)
    expect(verifyWithCertificate(MANIFEST_BODY + ' ', sign(privateKey), pubPem)).toBe(false)
  })

  it('signs through AWS KMS in DIGEST mode over the SHA-256 of the body', () => {
    const seen: { args?: string[]; digest?: Buffer } = {}
    const exec = ((_cmd: string, args: string[], _opts: unknown) => {
      seen.args = args
      const file = args[args.indexOf('--message') + 1]?.replace('fileb://', '') ?? ''
      seen.digest = readFileSync(file)
      return 'ZmFrZS1zaWc=\n'
    }) as never
    const sig = signBodyWithAwsKms(MANIFEST_BODY, { keyId: 'alias/stonklana-ota-release', region: 'eu-central-1' }, exec)
    expect(sig).toBe('ZmFrZS1zaWc=')
    expect(seen.args).toContain('--message-type')
    expect(seen.args?.[seen.args.indexOf('--message-type') + 1]).toBe('DIGEST')
    expect(seen.args).toContain('RSASSA_PKCS1_V1_5_SHA_256')
    expect(seen.digest?.equals(createHash('sha256').update(MANIFEST_BODY, 'utf8').digest())).toBe(true)
    expect(awsKmsSignArgs({ keyId: 'k', region: 'r', profile: 'p' }, '/tmp/d')[2]).toBe('--profile')
  })

  it('builds multipart with the signature on the manifest part plus an extensions part', () => {
    const text = buildMultipart({ partName: 'manifest', body: MANIFEST_BODY, signature: 'ZmFrZS1zaWc=', keyid: 'main' })
    expect(text.startsWith(`--${MULTIPART_BOUNDARY}\r\n`)).toBe(true)
    expect(text).toContain('name="manifest"')
    expect(text).toContain('expo-signature: sig="ZmFrZS1zaWc=", keyid="main"')
    expect(text).toContain('name="extensions"')
    expect(manifestPartBody(text)).toBe(MANIFEST_BODY)
  })

  it('rejects unsafe path segments and a missing expo-updates install', async () => {
    expect(() => assertSegment('../x', 'channel')).toThrow()
    expect(() => assertSegment('a/b', 'channel')).toThrow()
    expect(() => assertSegment('a..b', 'runtimeVersion')).toThrow()
    const dir = await tempDir()
    await expect(resolveRuntimeVersion(dir)).rejects.toThrow(/pnpm install/)
  })
})
