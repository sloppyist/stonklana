import { Buffer } from 'node:buffer'
import { execFileSync } from 'node:child_process'
import { createHash, createPublicKey, verify as cryptoVerify } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * Publish an exported Android update to the self-hosted OTA tree the proxy serves
 * (see ota.ts). The server holds no signing key: this script builds the protocol v1
 * manifest from an `expo export` directory, signs it here through AWS KMS
 * (alias/stonklana-ota-release, DIGEST mode — a manifest is far larger than the
 * 190-byte RAW limit of an RSA-2048 KMS key), verifies the signature against the
 * certificate pinned in app.json, writes the complete multipart response file, and
 * flips the channel pointer atomically. Assets upload first (content-addressed,
 * never overwritten), then the versioned manifest, then the pointer.
 *
 *   pnpm tsx src/ota-publish.ts --dist-dir <expo export dir> --channel production --message "fix x"
 *   pnpm tsx src/ota-publish.ts --channel production --rollback-to embedded
 *   pnpm tsx src/ota-publish.ts --channel production --rollback-to <update-id>   (re-point, no signing)
 *
 * The runtime version is the fingerprint policy hash, resolved through expo-updates'
 * own util so it matches the hash the APK build embeds. Upload target: OTA_SSH_TARGET
 * (default ubuntu@77.216.245.60, the Stonklana VPS), remote root OTA_REMOTE_ROOT
 * (default /opt/stonklana/proxy/data/ota). --out-dir writes a local tree instead of
 * uploading (tests, dry rehearsals); --no-upload is implied by --out-dir.
 */

export const MULTIPART_BOUNDARY = 'stonklana-ota-7c1e2b9d'
export const PLATFORM = 'android'
export const KEYID = 'main'
const SAFE_SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/

export const CONTENT_TYPES: Record<string, string> = {
  html: 'text/html',
  js: 'application/javascript',
  json: 'application/json',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  ttf: 'font/ttf',
  otf: 'font/otf',
  xml: 'application/xml',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  mp4: 'video/mp4',
}

const sha256 = (buf: Buffer, enc: 'hex' | 'base64') => createHash('sha256').update(buf).digest(enc)
const base64url = (b64: string) => b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

export function assertSegment(value: string, what: string): void {
  if (typeof value !== 'string' || !SAFE_SEGMENT.test(value) || value.includes('..')) {
    throw new Error(`${what} "${value}" is not a safe path segment`)
  }
}

export function hexToUuid(hex: string): string {
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`
}

/** Asset entry per the protocol: hash = base64url SHA-256, key = md5 hex of the bytes. */
export function assetEntry(bytes: Buffer, ext: string | null, baseUrl: string, isLaunchAsset: boolean) {
  const key = createHash('md5').update(bytes).digest('hex')
  const fileExtension = isLaunchAsset ? '.bundle' : `.${ext}`
  return {
    hash: base64url(sha256(bytes, 'base64')),
    key,
    fileExtension,
    contentType: isLaunchAsset ? 'application/javascript' : (ext ? CONTENT_TYPES[ext] : undefined) ?? 'application/octet-stream',
    url: `${baseUrl}/assets/${key}${fileExtension}`,
  }
}

export type ManifestFile = { src: string; name: string }

/**
 * Builds the manifest and the asset file list from an `expo export -p android` dir.
 * Asset files are named `<md5key><ext>` and uploaded flat under assets/.
 */
export function buildManifest({
  distDir,
  runtimeVersion,
  baseUrl,
  expoClient,
  createdAt = new Date().toISOString(),
  id,
  channel,
  message,
}: {
  distDir: string
  runtimeVersion: string
  baseUrl: string
  expoClient: unknown
  createdAt?: string
  id?: string
  channel: string
  message: string
}): { manifest: Record<string, unknown>; files: ManifestFile[]; body: string } {
  const metadataBytes = readFileSync(join(distDir, 'metadata.json'))
  const metadata = JSON.parse(metadataBytes.toString('utf8')) as {
    fileMetadata?: Record<string, { bundle?: string; assets?: { path: string; ext: string }[] }>
  }
  const fm = metadata.fileMetadata?.[PLATFORM]
  if (!fm?.bundle) throw new Error(`${distDir}/metadata.json has no ${PLATFORM} bundle — export with -p ${PLATFORM}`)
  const files: ManifestFile[] = []
  const entry = (path: string, ext: string | null, isLaunchAsset: boolean) => {
    const src = join(distDir, path)
    const e = assetEntry(readFileSync(src), ext, baseUrl, isLaunchAsset)
    files.push({ src, name: `${e.key}${e.fileExtension}` })
    return e
  }
  const launchAsset = entry(fm.bundle, null, true)
  const assets = (fm.assets ?? []).map((a) => entry(a.path, a.ext, false))
  const updateId = id ?? hexToUuid(sha256(Buffer.concat([metadataBytes, Buffer.from(`\n${runtimeVersion}\n${createdAt}`)]), 'hex'))
  const manifest = {
    id: updateId,
    createdAt,
    runtimeVersion,
    launchAsset,
    assets,
    metadata: { channel, message },
    extra: { expoClient },
  }
  return { manifest, files, body: JSON.stringify(manifest) }
}

export function rollbackDirective(commitTime = new Date().toISOString()): { type: string; parameters: { commitTime: string } } {
  return { type: 'rollBackToEmbedded', parameters: { commitTime } }
}

/** Complete multipart/mixed response body; the proxy serves it byte for byte. */
export function buildMultipart({
  partName,
  body,
  signature,
  keyid,
}: {
  partName: 'manifest' | 'directive'
  body: string
  signature: string
  keyid: string
}): string {
  const CRLF = '\r\n'
  let out =
    `--${MULTIPART_BOUNDARY}${CRLF}` +
    `content-disposition: form-data; name="${partName}"${CRLF}` +
    `content-type: application/json; charset=utf-8${CRLF}` +
    `expo-signature: sig="${signature}", keyid="${keyid}"${CRLF}` +
    CRLF +
    body +
    CRLF
  if (partName === 'manifest') {
    out +=
      `--${MULTIPART_BOUNDARY}${CRLF}` +
      `content-disposition: form-data; name="extensions"${CRLF}` +
      `content-type: application/json${CRLF}${CRLF}` +
      JSON.stringify({ assetRequestHeaders: {} }) +
      CRLF
  }
  return `${out}--${MULTIPART_BOUNDARY}--${CRLF}`
}

export type AwsKmsConfig = { keyId: string; region: string; profile?: string }

export function awsKmsSignArgs({ keyId, region, profile }: AwsKmsConfig, digestFile: string): string[] {
  return [
    'kms', 'sign', ...(profile ? ['--profile', profile] : []), '--region', region,
    '--key-id', keyId, '--message', `fileb://${digestFile}`, '--message-type', 'DIGEST',
    '--signing-algorithm', 'RSASSA_PKCS1_V1_5_SHA_256', '--query', 'Signature', '--output', 'text',
  ]
}

type Exec = (cmd: string, args: string[], opts: { encoding: 'utf8' }) => unknown

/** Same RSA-SHA256 signature a local key would produce; the private key stays in KMS. */
export function signBodyWithAwsKms(body: string, cfg: AwsKmsConfig, exec: Exec = execFileSync as Exec): string {
  const dir = mkdtempSync(join(tmpdir(), 'ota-awskms-'))
  try {
    const digestFile = join(dir, 'digest.bin')
    writeFileSync(digestFile, createHash('sha256').update(body, 'utf8').digest())
    // stderr passes through, so AccessDenied / expired credentials surface and stop the publish.
    const out = exec('aws', awsKmsSignArgs(cfg, digestFile), { encoding: 'utf8' })
    const sig = String(out).trim()
    if (!/^[A-Za-z0-9+/]+=*$/.test(sig)) throw new Error('aws kms sign returned no base64 signature')
    return sig
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

/** True when `sig` verifies `body` against the PEM certificate the APK pins. */
export function verifyWithCertificate(body: string, sigBase64: string, certificatePem: string): boolean {
  return cryptoVerify('RSA-SHA256', Buffer.from(body, 'utf8'), createPublicKey(certificatePem), Buffer.from(sigBase64, 'base64'))
}

/** The fingerprint-policy runtime version, via expo-updates' own resolver (matches the APK build). */
export async function resolveRuntimeVersion(appRoot: string, platform = PLATFORM): Promise<string> {
  const requireFromApp = createRequire(join(appRoot, 'package.json'))
  let resolver: { resolveRuntimeVersionAsync: (root: string, p: string, a: unknown, b: unknown) => Promise<{ runtimeVersion: string | null }> }
  try {
    resolver = requireFromApp('expo-updates/utils/build/resolveRuntimeVersionAsync.js')
  } catch {
    throw new Error(`cannot load expo-updates from ${appRoot} — run pnpm install in app/ first`)
  }
  const { runtimeVersion } = await resolver.resolveRuntimeVersionAsync(appRoot, platform, {}, {})
  if (!runtimeVersion) throw new Error('no runtimeVersion resolved from app.json (expected the fingerprint policy)')
  return runtimeVersion
}

export function manifestDir(channel: string, runtimeVersion: string): string {
  assertSegment(channel, 'channel')
  assertSegment(runtimeVersion, 'runtimeVersion')
  return `manifests/${channel}/${runtimeVersion}/${PLATFORM}`
}
export const pointerRelPath = (channel: string, runtimeVersion: string) => `${manifestDir(channel, runtimeVersion)}/current.multipart`
export const versionedManifestRel = (channel: string, runtimeVersion: string, updateId: string) => {
  assertSegment(updateId, 'updateId')
  return `${manifestDir(channel, runtimeVersion)}/${updateId}.multipart`
}

function sshArgs(): string[] {
  const key = process.env.OTA_SSH_KEY ?? join(process.env.HOME ?? '', '.ssh/stonklana_deploy')
  return existsSync(key) ? ['-i', key, '-o', 'IdentitiesOnly=yes'] : []
}

function run(cmd: string, args: string[]): void {
  execFileSync(cmd, args, { stdio: 'inherit' })
}

function flipPointer(host: string, remoteRoot: string, manifestRel: string, pointerRel: string): void {
  const target = manifestRel.split('/').pop()
  const pointer = `${remoteRoot}/${pointerRel}`
  // Remote tree is owned by the stonklana service user; the ssh user writes via sudo
  // (same pattern as deploy.sh).
  run('ssh', [...sshArgs(), host, `sudo test -f ${remoteRoot}/${manifestRel} && sudo ln -sfn ${target} ${pointer}.tmp && sudo mv -T ${pointer}.tmp ${pointer}`])
}

function upload(opts: { host: string; remoteRoot: string; localTree: string; manifestRel: string; pointerRel: string }): void {
  const ssh = ['ssh', ...sshArgs()].join(' ')
  run('ssh', [...sshArgs(), opts.host, `sudo mkdir -p ${opts.remoteRoot}/assets && sudo chown -R stonklana:stonklana ${opts.remoteRoot}`])
  // Assets first (content-addressed, never overwritten), then the versioned multipart,
  // then the atomic pointer flip: a client never sees a manifest whose assets are missing.
  run('rsync', ['-rt', '--ignore-existing', '--rsync-path=sudo rsync', '-e', ssh, `${opts.localTree}/assets/`, `${opts.host}:${opts.remoteRoot}/assets/`])
  run('rsync', ['-rtR', '--rsync-path=sudo rsync', '-e', ssh, `${opts.localTree}/./${opts.manifestRel}`, `${opts.host}:${opts.remoteRoot}/`])
  run('ssh', [...sshArgs(), opts.host, `sudo chown -R stonklana:stonklana ${opts.remoteRoot}`])
  flipPointer(opts.host, opts.remoteRoot, opts.manifestRel, opts.pointerRel)
}

function parseArgs(argv: string[]): Record<string, string | boolean> {
  const flags: Record<string, string | boolean> = {}
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i] ?? ''
    if (a === '--no-upload') flags.upload = false
    else if (a.startsWith('--')) {
      const next = argv[++i]
      if (next === undefined) throw new Error(`missing value for ${a}`)
      flags[a.slice(2)] = next
    } else throw new Error(`unexpected argument "${a}"`)
  }
  return flags
}

export async function main(argv: string[], opts: { appRoot?: string } = {}): Promise<void> {
  const flags = parseArgs(argv)
  const str = (k: string) => (typeof flags[k] === 'string' ? (flags[k] as string) : undefined)
  const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
  const appRoot = opts.appRoot ?? join(repoRoot, 'app')
  const expo = JSON.parse(readFileSync(join(appRoot, 'app.json'), 'utf8')).expo ?? {}
  const updates = expo.updates ?? {}
  if (typeof updates.url !== 'string' || !updates.url.startsWith('https://')) {
    throw new Error(`app.json updates.url "${updates.url}" is not a self-hosted https URL`)
  }
  const baseUrl = new URL(updates.url).origin + new URL(updates.url).pathname.replace(/\/manifest$/, '')
  const keyid = updates.codeSigningMetadata?.keyid ?? KEYID
  if (keyid !== KEYID) throw new Error(`app.json codeSigningMetadata.keyid is "${keyid}", this publisher signs for "${KEYID}"`)
  const certificatePem = updates.codeSigningCertificate ? readFileSync(join(appRoot, updates.codeSigningCertificate), 'utf8') : null
  if (!certificatePem) throw new Error('app.json pins no codeSigningCertificate — refusing to publish unsigned updates')

  const channel = str('channel') ?? 'production'
  assertSegment(channel, '--channel')
  const runtimeVersion = await resolveRuntimeVersion(appRoot)
  const pointerRel = pointerRelPath(channel, runtimeVersion)
  const host = process.env.OTA_SSH_TARGET ?? 'ubuntu@77.216.245.60'
  const remoteRoot = process.env.OTA_REMOTE_ROOT ?? '/opt/stonklana/proxy/data/ota'
  const localOnly = str('out-dir') !== undefined || flags.upload === false
  const awsKms: AwsKmsConfig = {
    keyId: process.env.OTA_KMS_KEY_ID ?? 'alias/stonklana-ota-release',
    region: process.env.AWS_REGION ?? 'eu-central-1',
    profile: process.env.AWS_PROFILE || undefined,
  }

  // Re-point to an earlier, already-uploaded update: stored file carries its own signature.
  const rollbackTo = str('rollback-to')
  if (rollbackTo && rollbackTo !== 'embedded') {
    const manifestRel = versionedManifestRel(channel, runtimeVersion, rollbackTo)
    if (localOnly) throw new Error('--rollback-to <update-id> needs an upload target (drop --out-dir/--no-upload)')
    flipPointer(host, remoteRoot, manifestRel, pointerRel)
    console.log(`ota-publish: ${channel} ${runtimeVersion} now serves ${rollbackTo}`)
    return
  }

  let partName: 'manifest' | 'directive'
  let body: string
  let id: string
  let files: ManifestFile[] = []
  if (rollbackTo === 'embedded') {
    partName = 'directive'
    body = JSON.stringify(rollbackDirective())
    id = `rollback-${Date.now()}`
  } else {
    const distDir = str('dist-dir')
    const message = str('message')
    if (!distDir || !message) throw new Error('--dist-dir and --message are required (or --rollback-to)')
    const expoClient = JSON.parse(
      execFileSync('npx', ['expo', 'config', '--type', 'public', '--json'], { cwd: appRoot, encoding: 'utf8' }),
    )
    const built = buildManifest({ distDir: resolve(appRoot, distDir), runtimeVersion, baseUrl, expoClient, channel, message })
    partName = 'manifest'
    body = built.body
    files = built.files
    id = String(built.manifest.id)
  }

  const signature = signBodyWithAwsKms(body, awsKms)
  // Never upload an update the pinned APKs would reject.
  if (!verifyWithCertificate(body, signature, certificatePem)) {
    throw new Error('signature does not verify against app.json\'s codeSigningCertificate — wrong KMS key?')
  }

  const localTree = str('out-dir') ? resolve(str('out-dir') as string) : mkdtempSync(join(tmpdir(), 'ota-publish-'))
  mkdirSync(join(localTree, 'assets'), { recursive: true })
  mkdirSync(join(localTree, manifestDir(channel, runtimeVersion)), { recursive: true })
  for (const f of files) copyFileSync(f.src, join(localTree, 'assets', f.name))
  const manifestRel = versionedManifestRel(channel, runtimeVersion, id)
  const multipart = buildMultipart({ partName, body, signature, keyid })
  writeFileSync(join(localTree, manifestRel), multipart)
  // Local pointer copy so --out-dir trees serve identically; on upload the remote
  // pointer is the symlink flip() creates, and this copy is never rsynced.
  writeFileSync(join(localTree, pointerRel), multipart)

  if (!localOnly) {
    upload({ host, remoteRoot, localTree, manifestRel, pointerRel })
    rmSync(localTree, { recursive: true, force: true })
  }
  console.log(`ota-publish: ${partName} ${id} → ${channel} ${runtimeVersion} ${PLATFORM}${localOnly ? ` (local only: ${localTree})` : ` (${host}:${remoteRoot})`}`)
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((error: unknown) => {
    console.error(`ota-publish: ${error instanceof Error ? error.message : String(error)}`)
    process.exit(1)
  })
}
