import { readFile } from 'node:fs/promises'
import type { IncomingMessage } from 'node:http'
import { join, resolve, sep } from 'node:path'
import type { Logger } from './log.ts'

/**
 * Self-hosted Expo Updates (protocol v1) on api.stonklana.com/ota.
 *
 * The publisher (src/ota-publish.ts, run from the operator machine) writes complete,
 * pre-signed multipart responses; this handler only picks the file the request headers
 * name and serves it byte for byte. No key material exists on the server.
 *
 *   GET /ota/manifest   -> manifests/<channel>/<runtimeVersion>/<platform>/current.multipart
 *                          (204 when nothing is published for that triple, 406 when the client
 *                          cannot accept multipart and the file is a directive)
 *   GET /ota/assets/<md5key>.<ext> -> assets/<md5key>.<ext> (content-addressed, immutable)
 *
 * The pointer is a symlink flipped atomically by the publisher; reading through it is
 * safe because a concurrent flip only swaps the target between complete files.
 */
export type OtaResult = { status: number; body: Buffer; headers: Record<string, string> }
export type OtaHandler = { handle(req: IncomingMessage, path: string): Promise<OtaResult> }

const PLATFORMS = new Set(['android', 'ios'])
// Channel and runtime version become path segments; anything else is rejected before
// touching the filesystem. Runtime versions are fingerprints (hex) or plain versions.
const SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/
const ASSET_FILE = /^[0-9a-f]{32}\.[a-z0-9]{1,8}$/

const CONTENT_TYPES: Record<string, string> = {
  html: 'text/html',
  js: 'application/javascript',
  mjs: 'application/javascript',
  hbc: 'application/javascript',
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
  txt: 'text/plain',
}

const COMMON_HEADERS = {
  'expo-protocol-version': '1',
  'expo-sfv-version': '0',
  'cache-control': 'private, max-age=0',
}

const empty = (status: number, headers: Record<string, string> = {}): OtaResult => ({
  status,
  body: Buffer.alloc(0),
  headers,
})
const fail = (status: number, message: string): OtaResult => ({
  status,
  body: Buffer.from(JSON.stringify({ error: message })),
  headers: { 'content-type': 'application/json; charset=utf-8', ...COMMON_HEADERS },
})

export function createOtaHandler({ dir, log }: { dir: string; log?: Logger }): OtaHandler {
  const root = resolve(dir)

  async function readUnderRoot(parts: string[]): Promise<Buffer | null> {
    const target = resolve(root, ...parts)
    if (target !== root && !target.startsWith(root + sep)) return null
    try {
      return await readFile(target)
    } catch {
      return null
    }
  }

  async function serveManifest(req: IncomingMessage): Promise<OtaResult> {
    const headers = req.headers
    const protocol = first(headers['expo-protocol-version'])
    if (protocol !== undefined && protocol !== '1') return empty(406, COMMON_HEADERS)
    const platform = first(headers['expo-platform'])
    if (!platform || !PLATFORMS.has(platform)) return fail(400, 'unsupported platform')
    const runtimeVersion = first(headers['expo-runtime-version'])
    if (!runtimeVersion || !SEGMENT.test(runtimeVersion)) return fail(400, 'no runtime version')
    const channel = first(headers['expo-channel-name']) ?? 'production'
    if (!SEGMENT.test(channel)) return fail(400, 'unsupported channel')

    const bytes = await readUnderRoot(['manifests', channel, runtimeVersion, platform, 'current.multipart'])
    if (!bytes) return empty(204, COMMON_HEADERS)

    const text = bytes.toString('utf8')
    const accept = first(headers.accept) ?? ''
    if (!accept.includes('multipart/mixed')) {
      // A plain-JSON client can take a manifest update, but never a directive (protocol §Response).
      if (text.includes('name="directive"')) return empty(406, COMMON_HEADERS)
      const body = manifestPartBody(text)
      if (body === null) return empty(406, COMMON_HEADERS)
      const signature = /expo-signature: ([^\r\n]+)/.exec(text)?.[1]
      return {
        status: 200,
        body: Buffer.from(body),
        headers: {
          ...COMMON_HEADERS,
          'content-type': 'application/expo+json',
          ...(signature ? { 'expo-signature': signature } : {}),
        },
      }
    }
    return {
      status: 200,
      body: bytes,
      headers: { ...COMMON_HEADERS, 'content-type': manifestContentType(text) },
    }
  }

  async function serveAsset(file: string): Promise<OtaResult> {
    if (!ASSET_FILE.test(file)) return fail(404, 'not found')
    const bytes = await readUnderRoot(['assets', file])
    if (!bytes) return fail(404, 'not found')
    const ext = file.slice(file.indexOf('.') + 1)
    return {
      status: 200,
      body: bytes,
      headers: {
        'content-type': CONTENT_TYPES[ext] ?? 'application/octet-stream',
        'cache-control': 'public, max-age=31536000, immutable',
        'content-length': String(bytes.length),
      },
    }
  }

  return {
    async handle(req, path) {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        return { ...fail(405, 'method not allowed'), headers: { allow: 'GET, HEAD' } }
      }
      try {
        if (path === '/ota/manifest') return await serveManifest(req)
        const asset = /^\/ota\/assets\/([^/]+)$/.exec(path)
        if (asset) return await serveAsset(decodeURIComponent(asset[1] ?? ''))
        return fail(404, 'not found')
      } catch (error) {
        log?.error('ota.error', { path, error: error instanceof Error ? error.message : String(error) })
        return fail(500, 'internal error')
      }
    },
  }
}

function first(value: string | string[] | undefined): string | undefined {
  const v = Array.isArray(value) ? value[0] : value
  return v?.trim() || undefined
}

function manifestContentType(text: string): string {
  // The boundary is fixed by the publisher; recover it from the first delimiter line.
  const firstLine = text.split('\r\n', 1)[0] ?? ''
  return `multipart/mixed; boundary=${firstLine.replace(/^--/, '')}`
}

/** The JSON body of the first (manifest) part, or null when the file has no manifest part. */
export function manifestPartBody(text: string): string | null {
  const sepAt = text.indexOf('\r\n\r\n')
  if (sepAt < 0) return null
  const head = text.slice(0, sepAt)
  if (!head.includes('name="manifest"')) return null
  const end = text.indexOf('\r\n--', sepAt + 4)
  if (end < 0) return null
  return text.slice(sepAt + 4, end)
}
