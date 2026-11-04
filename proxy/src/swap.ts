import type { IncomingMessage } from 'node:http'
import { errorMessage, silentLogger, type Logger } from './log.ts'

/**
 * Jupiter Swap V2 passthrough (`/order` + `/execute`). The Jupiter API key lives here only; the app
 * never sees it. The proxy validates every input, forwards only a fixed allow-list of parameters,
 * rate-limits per client, and relays Jupiter's JSON. It never signs, holds funds or builds
 * transactions: Jupiter builds, the user's wallet signs, Jupiter lands.
 */
export type SwapConfig = {
  baseUrl: string
  apiKey: string | null
  /** Highest integrator fee the proxy forwards (Jupiter allows 50..255; the app caps lower). */
  maxFeeBps: number
  orderPerMinute: number
  executePerMinute: number
  /** Identical order requests inside this window share one upstream call. */
  orderCacheMs: number
  trustForwardedFor: boolean
  timeoutMs: number
  /** Solana JSON-RPC used only to read a mint's decimals (browsers cannot call the public endpoint). */
  rpcUrl: string
}

const num = (env: NodeJS.ProcessEnv, key: string, fallback: number): number => {
  const raw = env[key]?.trim()
  if (!raw) return fallback
  const n = Number(raw)
  if (!Number.isFinite(n) || n < 0) throw new Error(`${key} must be a non-negative number, got ${raw}`)
  return n
}

export function loadSwapConfig(env: NodeJS.ProcessEnv = process.env): SwapConfig {
  const baseUrl = (env.JUPITER_BASE_URL?.trim() || 'https://api.jup.ag/swap/v2').replace(/\/+$/, '')
  if (!/^https:\/\//.test(baseUrl) && !/^http:\/\/(localhost|127\.0\.0\.1)/.test(baseUrl)) {
    throw new Error('JUPITER_BASE_URL must be https')
  }
  return {
    baseUrl,
    apiKey: env.JUPITER_API_KEY?.trim() || null,
    maxFeeBps: Math.min(255, num(env, 'SWAP_MAX_FEE_BPS', 100)),
    orderPerMinute: num(env, 'SWAP_ORDER_PER_MINUTE', 30),
    executePerMinute: num(env, 'SWAP_EXECUTE_PER_MINUTE', 10),
    orderCacheMs: num(env, 'SWAP_ORDER_CACHE_MS', 4_000),
    trustForwardedFor: env.SWAP_TRUST_FORWARDED_FOR === '1',
    timeoutMs: num(env, 'SWAP_TIMEOUT_MS', 10_000),
    rpcUrl: env.SOLANA_RPC_URL?.trim() || 'https://api.mainnet-beta.solana.com',
  }
}

export type SwapResult = { status: number; body: string; headers?: Record<string, string> }

const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const DIGITS = /^[1-9][0-9]{0,19}$/
/** A v0 transaction is at most 1232 bytes = 1644 base64 characters; allow headroom, not a megabyte. */
const MAX_SIGNED_TX_CHARS = 2_048
const MAX_BODY_BYTES = 8_192

const fail = (status: number, error: string, headers?: Record<string, string>): SwapResult => ({
  status,
  body: JSON.stringify({ error }),
  headers,
})

/** Validate the query and return the exact upstream search params, or an error message. */
export function buildOrderParams(query: URLSearchParams, cfg: Pick<SwapConfig, 'maxFeeBps'>): URLSearchParams | string {
  const out = new URLSearchParams()
  const inputMint = query.get('inputMint')
  const outputMint = query.get('outputMint')
  const amount = query.get('amount')
  if (!inputMint || !BASE58.test(inputMint)) return 'inputMint must be a base58 address'
  if (!outputMint || !BASE58.test(outputMint)) return 'outputMint must be a base58 address'
  if (inputMint === outputMint) return 'inputMint and outputMint must differ'
  if (!amount || !DIGITS.test(amount)) return 'amount must be a positive integer in base units'
  out.set('inputMint', inputMint)
  out.set('outputMint', outputMint)
  out.set('amount', amount)
  const taker = query.get('taker')
  if (taker !== null) {
    if (!BASE58.test(taker)) return 'taker must be a base58 address'
    out.set('taker', taker)
  }
  const referralAccount = query.get('referralAccount')
  const referralFee = query.get('referralFee')
  if ((referralAccount === null) !== (referralFee === null)) return 'referralAccount and referralFee go together'
  if (referralAccount !== null && referralFee !== null) {
    if (!BASE58.test(referralAccount)) return 'referralAccount must be a base58 address'
    if (!/^[0-9]{2,3}$/.test(referralFee)) return 'referralFee must be an integer in bps'
    const bps = Number(referralFee)
    if (bps < 50 || bps > cfg.maxFeeBps) return `referralFee must be between 50 and ${cfg.maxFeeBps} bps`
    out.set('referralAccount', referralAccount)
    out.set('referralFee', referralFee)
  }
  const slippage = query.get('slippageBps')
  if (slippage !== null) {
    if (!/^[0-9]{1,4}$/.test(slippage) || Number(slippage) > 5_000) return 'slippageBps must be an integer 0..5000'
    out.set('slippageBps', slippage)
  }
  return out
}

export function parseExecuteBody(raw: string): { signedTransaction: string; requestId: string } | string {
  let body: unknown
  try {
    body = JSON.parse(raw)
  } catch {
    return 'body must be JSON'
  }
  if (typeof body !== 'object' || body === null) return 'body must be an object'
  const { signedTransaction, requestId } = body as Record<string, unknown>
  if (typeof requestId !== 'string' || !UUID.test(requestId)) return 'requestId must be a UUID'
  if (
    typeof signedTransaction !== 'string' ||
    signedTransaction.length < 8 ||
    signedTransaction.length > MAX_SIGNED_TX_CHARS ||
    !/^[A-Za-z0-9+/]+={0,2}$/.test(signedTransaction)
  ) {
    return 'signedTransaction must be a base64 transaction'
  }
  return { signedTransaction, requestId }
}

/** Fixed-window counter per key; small and good enough for a single process. */
export class RateLimiter {
  private windows = new Map<string, { start: number; count: number }>()
  constructor(
    private readonly limit: number,
    private readonly windowMs = 60_000,
    private readonly now: () => number = Date.now,
  ) {}
  /** Seconds to wait when over the limit, else 0. */
  hit(key: string): number {
    const t = this.now()
    const w = this.windows.get(key)
    if (!w || t - w.start >= this.windowMs) {
      if (this.windows.size > 10_000) this.windows.clear()
      this.windows.set(key, { start: t, count: 1 })
      return 0
    }
    w.count += 1
    return w.count > this.limit ? Math.max(1, Math.ceil((w.start + this.windowMs - t) / 1000)) : 0
  }
}

export type SwapHandler = { handle(req: IncomingMessage, path: string, url: URL): Promise<SwapResult> }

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

export function createSwapHandler(
  cfg: SwapConfig,
  opts: { fetch?: typeof fetch; log?: Logger; now?: () => number } = {},
): SwapHandler {
  const doFetch = opts.fetch ?? fetch
  const log = opts.log ?? silentLogger
  const now = opts.now ?? Date.now
  const orderLimit = new RateLimiter(cfg.orderPerMinute, 60_000, now)
  const executeLimit = new RateLimiter(cfg.executePerMinute, 60_000, now)
  const cache = new Map<string, { at: number; result: SwapResult }>()
  const decimalsCache = new Map<string, number>()

  const clientKey = (req: IncomingMessage): string => {
    if (cfg.trustForwardedFor) {
      const xff = req.headers['x-forwarded-for']
      const first = (Array.isArray(xff) ? xff[0] : xff)?.split(',')[0]?.trim()
      if (first) return first
    }
    return req.socket.remoteAddress ?? 'unknown'
  }

  async function upstream(method: 'GET' | 'POST', path: string, search: string, body?: string): Promise<SwapResult> {
    const headers: Record<string, string> = { accept: 'application/json' }
    if (body !== undefined) headers['content-type'] = 'application/json'
    if (cfg.apiKey) headers['x-api-key'] = cfg.apiKey
    try {
      const res = await doFetch(`${cfg.baseUrl}${path}${search}`, {
        method,
        headers,
        body,
        signal: AbortSignal.timeout(cfg.timeoutMs),
      })
      const text = await res.text()
      try {
        JSON.parse(text)
      } catch {
        log.warn('swap.upstream_not_json', { path, status: res.status })
        return fail(502, 'swap provider returned an unreadable response')
      }
      const extra: Record<string, string> = { 'cache-control': 'no-store' }
      const retry = res.headers.get('retry-after')
      if (res.status === 429 && retry) extra['retry-after'] = retry
      // Jupiter's own 4xx bodies carry the actionable reason (e.g. "Failed to get quotes"); 5xx are ours to mask.
      if (res.status >= 500) return fail(502, 'swap provider unavailable', extra)
      return { status: res.status, body: text, headers: extra }
    } catch (error) {
      log.warn('swap.upstream_failed', { path, error: errorMessage(error) })
      return fail(502, 'swap provider unavailable')
    }
  }

  return {
    async handle(req, path, url) {
      if (path === '/v1/swap/order') {
        if (req.method !== 'GET') return fail(405, 'method not allowed', { allow: 'GET, OPTIONS' })
        const wait = orderLimit.hit(clientKey(req))
        if (wait) return fail(429, 'too many quote requests', { 'retry-after': String(wait) })
        const params = buildOrderParams(url.searchParams, cfg)
        if (typeof params === 'string') return fail(400, params)
        params.sort()
        const search = `?${params.toString()}`
        // Only quote-only calls (no taker) are shared; a taker-bound order carries a one-shot requestId.
        const shareable = !params.has('taker') && cfg.orderCacheMs > 0
        const hit = shareable ? cache.get(search) : undefined
        if (hit && now() - hit.at < cfg.orderCacheMs) return hit.result
        const result = await upstream('GET', '/order', search)
        if (shareable && result.status === 200) {
          if (cache.size > 500) cache.clear()
          cache.set(search, { at: now(), result })
        }
        return result
      }
      if (path === '/v1/swap/mint') {
        if (req.method !== 'GET') return fail(405, 'method not allowed', { allow: 'GET, OPTIONS' })
        const mint = url.searchParams.get('mint')
        if (!mint || !BASE58.test(mint)) return fail(400, 'mint must be a base58 address')
        const known = decimalsCache.get(mint)
        const ok = (decimals: number) => ({
          status: 200,
          body: JSON.stringify({ mint, decimals }),
          headers: { 'cache-control': 'public, max-age=86400' },
        })
        if (known !== undefined) return ok(known)
        const wait = orderLimit.hit(clientKey(req))
        if (wait) return fail(429, 'too many requests', { 'retry-after': String(wait) })
        try {
          const res = await doFetch(cfg.rpcUrl, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getAccountInfo', params: [mint, { encoding: 'jsonParsed' }] }),
            signal: AbortSignal.timeout(cfg.timeoutMs),
          })
          const body = (await res.json()) as { result?: { value?: { data?: { parsed?: { type?: unknown; info?: { decimals?: unknown } } } } | null } }
          const parsed = body.result?.value?.data?.parsed
          const decimals = parsed?.info?.decimals
          if (parsed?.type !== 'mint' || typeof decimals !== 'number' || !Number.isInteger(decimals)) {
            return fail(404, 'not a token mint')
          }
          if (decimalsCache.size > 2_000) decimalsCache.clear()
          decimalsCache.set(mint, decimals)
          return ok(decimals)
        } catch (error) {
          log.warn('swap.rpc_failed', { error: errorMessage(error) })
          return fail(502, 'could not read token details')
        }
      }
      if (path === '/v1/swap/execute') {
        if (req.method !== 'POST') return fail(405, 'method not allowed', { allow: 'POST, OPTIONS' })
        const wait = executeLimit.hit(clientKey(req))
        if (wait) return fail(429, 'too many submissions', { 'retry-after': String(wait) })
        const raw = await readBody(req)
        if (raw === null) return fail(413, 'body too large')
        const parsed = parseExecuteBody(raw)
        if (typeof parsed === 'string') return fail(400, parsed)
        return upstream('POST', '/execute', '', JSON.stringify(parsed))
      }
      return fail(404, 'not found')
    },
  }
}
