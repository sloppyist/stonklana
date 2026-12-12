import type { RowSource } from '../contract.ts'
import { coingeckoEndpoint, type CoinGeckoConfig } from './coingecko.ts'
import { UpstreamError, type HttpClient } from './http.ts'

export const GECKOTERMINAL_BASE = 'https://api.geckoterminal.com/api/v2'

export type TokenStats = {
  mint: string
  /** CoinGecko's own coin id for this token, as reported by GeckoTerminal. */
  coingeckoCoinId: string | null
  priceUsd: number | null
  volume24hUsd: number | null
  reserveUsd: number | null
  name: string | null
  symbol: string | null
  /** https image URL, or null. */
  imageUrl: string | null
  /** Token-level market cap as GeckoTerminal reports it; null when it does not have a real one (common for memes). */
  marketCapUsd: number | null
  fdvUsd: number | null
  /** True when GeckoTerminal reports `launchpad_details` (born on a launchpad). */
  launchpad: boolean
  /** Who supplied the figures; absent = GeckoTerminal. Set by the DexScreener fill-in (see dexscreener.ts). */
  source?: RowSource
  /** 24h change in percent of the token's main pair (DexScreener only; GeckoTerminal does not supply it here). */
  change24h?: number | null
  /** DexScreener page of the token's main pair, when DexScreener supplied anything. */
  dexscreenerUrl?: string | null
  /** With `source: 'mixed'`: the fields DexScreener filled in. */
  dexscreenerFields?: string[]
}

export type PoolStats = {
  address: string
  baseMint: string | null
  quoteMint: string | null
  volume24hUsd: number | null
  reserveUsd: number | null
  /** 24h price change in percent of the BASE token in this pool, or null. */
  baseChange24h: number | null
  dex: string | null
  /** Who supplied the figures; absent = GeckoTerminal. */
  source?: RowSource
  /** DexScreener page of the pair, when DexScreener supplied anything. */
  dexscreenerUrl?: string | null
  /** With `source: 'mixed'`: the fields DexScreener filled in. */
  dexscreenerFields?: string[]
}

/** One hourly candle: unix seconds (bucket start), close in USD, volume in USD. */
export type Candle = { ts: number; open?: number | null; close: number | null; volumeUsd: number }

const SOLANA = 'solana'
const positive = (n: number | null): number | null => (n !== null && n > 0 ? n : null)
const httpsUrl = (v: unknown): string | null => {
  if (typeof v !== 'string') return null
  try {
    return new URL(v).protocol === 'https:' ? v : null
  } catch {
    return null
  }
}
const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/

/** GeckoTerminal sends numbers as decimal strings. Anything else, or non-finite, is "unavailable". */
const dec = (v: unknown): number | null => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null
  if (typeof v !== 'string' || v.trim() === '') return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

function dataArray(raw: unknown, what: string): Record<string, unknown>[] {
  const data = (raw as { data?: unknown } | null)?.data
  if (!Array.isArray(data)) throw new UpstreamError(`geckoterminal: ${what} has no data array`, 200, what)
  return data.filter((x): x is Record<string, unknown> => typeof x === 'object' && x !== null)
}

const stripNetwork = (id: unknown): string | null =>
  typeof id === 'string' && id.startsWith(`${SOLANA}_`) ? id.slice(SOLANA.length + 1) : null

export function parseTokens(raw: unknown): TokenStats[] {
  return dataArray(raw, 'tokens/multi').flatMap((item) => {
    const a = (item.attributes ?? {}) as Record<string, unknown>
    if (typeof a.address !== 'string') return []
    return [
      {
        mint: a.address,
        coingeckoCoinId: typeof a.coingecko_coin_id === 'string' ? a.coingecko_coin_id : null,
        priceUsd: dec(a.price_usd),
        volume24hUsd: dec((a.volume_usd as { h24?: unknown } | undefined)?.h24),
        reserveUsd: dec(a.total_reserve_in_usd),
        name: typeof a.name === 'string' ? a.name : null,
        symbol: typeof a.symbol === 'string' ? a.symbol : null,
        imageUrl: httpsUrl(a.image_url),
        marketCapUsd: positive(dec(a.market_cap_usd)),
        fdvUsd: positive(dec(a.fdv_usd)),
        launchpad: typeof a.launchpad_details === 'object' && a.launchpad_details !== null,
      },
    ]
  })
}

/** Hourly OHLCV: `[ts, open, high, low, close, volume]` rows, newest first. Unparseable rows are dropped. */
export function parseOhlcv(raw: unknown): Candle[] {
  const list = (raw as { data?: { attributes?: { ohlcv_list?: unknown } } } | null)?.data?.attributes?.ohlcv_list
  if (!Array.isArray(list)) throw new UpstreamError('geckoterminal: ohlcv has no ohlcv_list', 200, 'ohlcv')
  const out: Candle[] = []
  for (const row of list) {
    if (!Array.isArray(row)) continue
    const ts = dec(row[0])
    const close = dec(row[4])
    const volume = dec(row[5])
    if (ts === null || volume === null) continue
    out.push({ ts, open: positive(dec(row[1])), close: close !== null && close > 0 ? close : null, volumeUsd: volume })
  }
  return out.sort((a, b) => a.ts - b.ts)
}

export function parsePools(raw: unknown, what = 'pools'): PoolStats[] {
  return dataArray(raw, what).flatMap((item) => {
    const a = (item.attributes ?? {}) as Record<string, unknown>
    const rel = (item.relationships ?? {}) as Record<string, { data?: { id?: unknown } } | undefined>
    if (typeof a.address !== 'string') return []
    return [
      {
        address: a.address,
        baseMint: stripNetwork(rel.base_token?.data?.id),
        quoteMint: stripNetwork(rel.quote_token?.data?.id),
        volume24hUsd: dec((a.volume_usd as { h24?: unknown } | undefined)?.h24),
        reserveUsd: dec(a.reserve_in_usd),
        baseChange24h: dec((a.price_change_percentage as { h24?: unknown } | undefined)?.h24),
        dex: typeof (rel.dex?.data as { id?: unknown } | undefined)?.id === 'string' ? ((rel.dex?.data as { id: string }).id) : null,
      },
    ]
  })
}

function assertAddresses(addresses: string[]): void {
  for (const a of addresses) if (!BASE58.test(a)) throw new Error(`refusing to put a non-address in a URL path: ${a}`)
}

export type GeckoTerminalClient = {
  /** <=30 mints per request; larger inputs are split. */
  tokensMulti(mints: string[]): Promise<TokenStats[]>
  /** Pools of one token, biggest 24h volume first. 20 per page; GeckoTerminal stops at page 10. */
  tokenPools(mint: string, page: number): Promise<PoolStats[]>
  /** Current stats for known pool addresses (<=30 per request). */
  poolsMulti(addresses: string[]): Promise<PoolStats[]>
  /**
   * Hourly candles of one pool, USD, priced in terms of `side` (the memecoin's side of the pool),
   * empty intervals included so quiet hours are zero-volume candles, not gaps. Oldest first.
   */
  poolHourlyOhlcv(pool: string, side: 'base' | 'quote', limit: number, beforeTimestamp?: number): Promise<Candle[]>
}

/**
 * Keyless: api.geckoterminal.com. With a CoinGecko key the same shapes are served by the
 * `/onchain` branch of the keyed CoinGecko host (D3 step 8), so the key is used there only.
 */
export function createGeckoTerminalClient(http: HttpClient, config: CoinGeckoConfig): GeckoTerminalClient {
  const keyed = coingeckoEndpoint(config)
  const base = config.apiKey ? `${keyed.baseUrl}/onchain` : GECKOTERMINAL_BASE
  const headers = keyed.headers
  const chunk = <T>(xs: T[], n: number) => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n))
  return {
    async tokensMulti(mints) {
      assertAddresses(mints)
      const out: TokenStats[] = []
      for (const part of chunk(mints, 30)) {
        out.push(...parseTokens(await http.getJson(`${base}/networks/${SOLANA}/tokens/multi/${part.join(',')}`, { headers })))
      }
      return out
    },
    async tokenPools(mint, page) {
      assertAddresses([mint])
      const query = new URLSearchParams({ page: String(page), sort: 'h24_volume_usd_desc' })
      return parsePools(await http.getJson(`${base}/networks/${SOLANA}/tokens/${mint}/pools?${query}`, { headers }))
    },
    async poolsMulti(addresses) {
      assertAddresses(addresses)
      const out: PoolStats[] = []
      for (const part of chunk(addresses, 30)) {
        out.push(...parsePools(await http.getJson(`${base}/networks/${SOLANA}/pools/multi/${part.join(',')}`, { headers }), 'pools/multi'))
      }
      return out
    },
    async poolHourlyOhlcv(pool, side, limit, beforeTimestamp) {
      assertAddresses([pool])
      const query = new URLSearchParams({
        aggregate: '1',
        limit: String(limit),
        currency: 'usd',
        token: side,
        include_empty_intervals: 'true',
      })
      if (beforeTimestamp !== undefined) query.set('before_timestamp', String(beforeTimestamp))
      return parseOhlcv(await http.getJson(`${base}/networks/${SOLANA}/pools/${pool}/ohlcv/hour?${query}`, { headers }))
    },
  }
}
