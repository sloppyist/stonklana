import { validWatchlist } from '../shared/watchlist.ts'
import type { IncomingMessage } from 'node:http'
import type { PushTokenStore } from './push-tokens.ts'
import { RateLimiter } from './swap.ts'

export type PushConfig = {
  subscribePerMinute: number
  trustForwardedFor: boolean
}

export type PushResult = { status: number; body: string; headers?: Record<string, string> }
export type PushHandler = { handle(req: IncomingMessage, path: string): Promise<PushResult> }

const MAX_BODY_BYTES = 10_240
const EXPO_BRACKET_TOKEN = /^Expo(?:nent)?PushToken\[[^\]]+\]$/
const EXPO_UUID_TOKEN = /^[a-z\d]{8}-[a-z\d]{4}-[a-z\d]{4}-[a-z\d]{4}-[a-z\d]{12}$/i

export function isExpoPushToken(token: unknown): token is string {
  return typeof token === 'string' && token.length <= 256 && (EXPO_BRACKET_TOKEN.test(token) || EXPO_UUID_TOKEN.test(token))
}

const fail = (status: number, error: string, headers?: Record<string, string>): PushResult => ({
  status,
  body: JSON.stringify({ error }),
  headers,
})

const ok = (extra: Record<string, unknown> = {}): PushResult => ({
  status: 200,
  body: JSON.stringify({ ok: true, ...extra }),
  headers: { 'cache-control': 'no-store' },
})

async function readBody(req: IncomingMessage): Promise<string | null> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    size += (chunk as Buffer).length
    if (size > MAX_BODY_BYTES) return null
    chunks.push(chunk as Buffer)
  }
  return Buffer.concat(chunks).toString('utf8')
}

function parseTokenBody(raw: string): { token: string; watchlist?: string[] } | { error: string } {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return { error: 'body must be JSON' }
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return { error: 'body must be a JSON object' }
  const token = (parsed as { token?: unknown }).token
  if (!isExpoPushToken(token)) return { error: 'token must be an Expo push token' }
  const { watchlist } = parsed as { watchlist?: unknown }
  if (watchlist !== undefined && !validWatchlist(watchlist)) return { error: 'invalid watchlist' }
  return { token, watchlist }
}

export function createPushHandler({
  store,
  config,
  now = Date.now,
}: {
  store: PushTokenStore
  config: PushConfig
  now?: () => number
}): PushHandler {
  const writes = new RateLimiter(config.subscribePerMinute, 60_000, now)
  const clientKey = (req: IncomingMessage): string => {
    if (config.trustForwardedFor) {
      const xff = req.headers['x-forwarded-for']
      const last = (Array.isArray(xff) ? xff.join(',') : xff)?.split(',').at(-1)?.trim()
      if (last) return last
    }
    return req.socket.remoteAddress ?? 'unknown'
  }

  return {
    async handle(req, path) {
      if (path !== '/v1/push/subscribe' && path !== '/v1/push/unsubscribe') return fail(404, 'not found')
      if (req.method !== 'POST') return fail(405, 'method not allowed', { allow: 'POST, OPTIONS' })
      const wait = writes.hit(clientKey(req))
      if (wait) return fail(429, 'too many push registration requests', { 'retry-after': String(wait) })
      const raw = await readBody(req)
      if (raw === null) return fail(413, 'body too large')
      const body = parseTokenBody(raw)
      if ('error' in body) return fail(400, body.error)
      if (path.endsWith('/subscribe')) {
        await store.upsert(body.token, body.watchlist)
        return ok()
      }
      await store.remove(body.token)
      return ok()
    },
  }
}
