import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { defaultFlags } from './config.ts'
import type { Logger } from './log.ts'
import { silentLogger } from './log.ts'
import type { MintMap } from './mint-map.ts'
import type { Publisher } from './publish.ts'
import type { OtaHandler } from './ota.ts'
import type { PushHandler } from './push.ts'
import type { Scheduler } from './scheduler.ts'
import type { SwapHandler } from './swap.ts'

export type ServerDeps = {
  publisher: Publisher
  /** Supported stock slugs: `/v1/stonks/{slug}` is 404 for anything else. */
  map: MintMap
  scheduler?: Scheduler
  /** Jupiter swap passthrough (`/v1/swap/*`); absent = those routes are 404. */
  swap?: SwapHandler
  /** Push token registration (`/v1/push/*`); absent = those routes are 404. */
  push?: PushHandler
  /** Self-hosted Expo Updates (`/ota/*`); absent = those routes are 404. */
  ota?: OtaHandler
  flags?: typeof defaultFlags
  log?: Logger
}

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
  'access-control-allow-headers': 'content-type',
  'access-control-max-age': '600',
}

/** Push registration is Android-only: browsers get no CORS grant on these paths. */
const isPushPath = (path: string) => path === '/v1/push' || path.startsWith('/v1/push/')

const normalizePath = (pathname: string) => pathname.replace(/\/+$/, '') || '/'

const withoutCors = (headers: Record<string, string>) =>
  Object.fromEntries(Object.entries(headers).filter(([name]) => !/^access-control-/i.test(name)))

const SLUG = /^[a-z0-9][a-z0-9-]*$/

function send(
  res: ServerResponse,
  status: number,
  body: Buffer | string,
  extra: Record<string, string> = {},
  opts: { cors?: boolean } = {},
) {
  const payload = typeof body === 'string' ? Buffer.from(body) : body
  const cors = opts.cors !== false
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': String(payload.length),
    'x-content-type-options': 'nosniff',
    ...(cors ? CORS : {}),
    ...(cors ? extra : withoutCors(extra)),
  })
  res.end(payload)
}

const sendError = (
  res: ServerResponse,
  status: number,
  message: string,
  extra?: Record<string, string>,
  opts?: { cors?: boolean },
) => send(res, status, JSON.stringify({ error: message }), extra, opts)

/**
 * Read-only HTTP surface. It serves the published files as-is (the exact bytes, so a reader of a
 * stale snapshot sees the original snapshotId/observedFrom) and never builds anything on a request.
 *
 *   GET /v1/tokenized-stocks      -> tokenized-stocks.json
 *   GET /v1/stonks                -> stonks.json                (503 until the pairing job publishes it)
 *   GET /v1/stonks/{slug}         -> stonks/{slug}.json         (404 unsupported slug; 503 until published)
 *   GET /healthz                  -> job status
 */
export function createApp(deps: ServerDeps): Server {
  const log = deps.log ?? silentLogger
  const slugs = new Set(deps.map.stocks.map((s) => s.slug))

  async function serveSnapshot(res: ServerResponse, name: string) {
    const bytes = await deps.publisher.readRaw(name)
    if (!bytes) return sendError(res, 503, 'not built yet', { 'retry-after': '30' })
    send(res, 200, bytes, { 'cache-control': 'public, max-age=15' })
  }

  async function handle(req: IncomingMessage, res: ServerResponse) {
    const url = new URL(req.url ?? '/', 'http://localhost')
    const path = normalizePath(url.pathname)
    if (req.method === 'OPTIONS') {
      // Push paths get no CORS grant, so a browser preflight fails; non-browser clients send none.
      if (isPushPath(path)) res.writeHead(204)
      else res.writeHead(204, CORS)
      return res.end()
    }
    if (deps.swap && path.startsWith('/v1/swap/')) {
      const result = await deps.swap.handle(req, path, url)
      return send(res, result.status, result.body, result.headers)
    }
    if (deps.push && path.startsWith('/v1/push/')) {
      const result = await deps.push.handle(req, path)
      return send(res, result.status, result.body, result.headers, { cors: false })
    }
    if (deps.ota && path.startsWith('/ota/')) {
      const result = await deps.ota.handle(req, path)
      res.writeHead(result.status, {
        'content-length': String(result.body.length),
        'x-content-type-options': 'nosniff',
        ...CORS,
        ...result.headers,
      })
      return res.end(req.method === 'HEAD' ? undefined : result.body)
    }
    if (req.method !== 'GET' && req.method !== 'HEAD')
      return sendError(res, 405, 'method not allowed', { allow: 'GET, OPTIONS' }, isPushPath(path) ? { cors: false } : undefined)

    if (path === '/v1/flags') {
      return send(res, 200, JSON.stringify(deps.flags ?? defaultFlags), { 'cache-control': 'no-store' })
    }
    if (path === '/healthz') {
      return send(res, 200, JSON.stringify({ ok: true, jobs: deps.scheduler?.statuses() ?? [] }), { 'cache-control': 'no-store' })
    }
    if (path === '/v1/tokenized-stocks') return serveSnapshot(res, 'tokenized-stocks')
    if (path === '/v1/stonks') return serveSnapshot(res, 'stonks')
    const detail = /^\/v1\/stonks\/([^/]+)$/.exec(path)
    if (detail) {
      const slug = decodeURIComponent(detail[1] ?? '')
      if (!SLUG.test(slug) || !slugs.has(slug)) return sendError(res, 404, 'unsupported stock')
      return serveSnapshot(res, `stonks/${slug}`)
    }
    return sendError(res, 404, 'not found', undefined, isPushPath(path) ? { cors: false } : undefined)
  }

  return createServer((req, res) => {
    handle(req, res).catch((error: unknown) => {
      log.error('http.error', { path: req.url, error: error instanceof Error ? error.message : String(error) })
      if (!res.headersSent) {
        let path = '/'
        try {
          path = normalizePath(new URL(req.url ?? '/', 'http://localhost').pathname)
        } catch {
          // Keep '/' so the 500 below still goes out with the usual headers.
        }
        sendError(res, 500, 'internal error', undefined, isPushPath(path) ? { cors: false } : undefined)
      } else res.end()
    })
  })
}
