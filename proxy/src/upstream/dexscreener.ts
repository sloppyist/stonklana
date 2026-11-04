import { errorMessage, silentLogger, type Logger } from '../log.ts'
import type { RowSource } from '../contract.ts'
import { UpstreamError, type HttpClient } from './http.ts'
import type { GeckoTerminalClient, PoolStats, TokenStats } from './geckoterminal.ts'

/**
 * DexScreener public API (https://docs.dexscreener.com/api/reference, OpenAPI spec at
 * openapi.gitbook.com/o/F3EJQhITOlKtqJoq3nND/spec/dex-screener-api.yaml). Keyless. Endpoints used,
 * all "rate-limit 300 requests per minute" per the spec:
 *   GET /tokens/v1/solana/{a,b,...}      up to 30 token addresses; the best pair of each token
 *   GET /token-pairs/v1/solana/{token}   the token's pairs (observed: capped at 30)
 *   GET /latest/dex/pairs/solana/{a,b}   pairs by pair address (up to 30)
 *   GET /latest/dex/search?q=            pairs matching a query (observed: capped at 30)
 * The docs state no 429 handling; `createHttpClient` honours Retry-After and backs off anyway.
 * Terms: commercial use allowed, no reselling of the API itself (docs.dexscreener.com/api/api-terms-and-conditions).
 */
export const DEXSCREENER_BASE = 'https://api.dexscreener.com'
const SOLANA = 'solana'
const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/
/** Documented batch size of /tokens/v1 and /latest/dex/pairs. */
export const DS_BATCH = 30

/** A DexScreener pair, narrowed to what we use (no raw passthrough). Numbers are real numbers. */
export type DsPair = {
  address: string
  dex: string | null
  url: string | null
  baseMint: string
  baseName: string | null
  baseSymbol: string | null
  quoteMint: string | null
  quoteSymbol: string | null
  priceUsd: number | null
  priceNative: number | null
  volume24hUsd: number | null
  liquidityUsd: number | null
  /** 24h change in percent of the BASE token. */
  change24h: number | null
  marketCapUsd: number | null
  fdvUsd: number | null
  imageUrl: string | null
}

const finite = (v: unknown): number | null => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null
  if (typeof v !== 'string' || v.trim() === '') return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}
const positive = (n: number | null): number | null => (n !== null && n > 0 ? n : null)
const httpsUrl = (v: unknown): string | null => {
  if (typeof v !== 'string') return null
  try {
    return new URL(v).protocol === 'https:' ? v : null
  } catch {
    return null
  }
}
const text = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null)

/** Solana pairs of a DexScreener response (a bare array, or `{ pairs }` for pairs/search). Bad rows are dropped. */
export function parsePairs(raw: unknown, what: string): DsPair[] {
  const list = Array.isArray(raw) ? raw : (raw as { pairs?: unknown } | null)?.pairs
  if (list === null || list === undefined) return [] // DexScreener answers `pairs: null` for "nothing found"
  if (!Array.isArray(list)) throw new UpstreamError(`dexscreener: ${what} is not a pair list`, 200, what)
  const out: DsPair[] = []
  for (const item of list) {
    const p = (item ?? {}) as Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
    if (p.chainId !== SOLANA || typeof p.pairAddress !== 'string' || typeof p.baseToken?.address !== 'string') continue
    out.push({
      address: p.pairAddress,
      dex: text(p.dexId),
      url: httpsUrl(p.url),
      baseMint: p.baseToken.address,
      baseName: text(p.baseToken.name),
      baseSymbol: text(p.baseToken.symbol),
      quoteMint: text(p.quoteToken?.address),
      quoteSymbol: text(p.quoteToken?.symbol),
      priceUsd: positive(finite(p.priceUsd)),
      priceNative: positive(finite(p.priceNative)),
      volume24hUsd: finite(p.volume?.h24),
      liquidityUsd: finite(p.liquidity?.usd),
      change24h: finite(p.priceChange?.h24),
      marketCapUsd: positive(finite(p.marketCap)),
      fdvUsd: positive(finite(p.fdv)),
      imageUrl: httpsUrl(p.info?.imageUrl),
    })
  }
  return out
}

export function pairToPool(pair: DsPair): PoolStats {
  return {
    address: pair.address,
    baseMint: pair.baseMint,
    quoteMint: pair.quoteMint,
    volume24hUsd: pair.volume24hUsd,
    reserveUsd: pair.liquidityUsd,
    baseChange24h: pair.change24h,
    dex: pair.dex,
    source: 'dexscreener',
    dexscreenerUrl: pair.url,
  }
}

/**
 * Token-level stats of `mint` from the pairs that include it. `aggregate` sums volume and liquidity
 * over every pair given (the token's Solana-wide figures, only as complete as the pair list is);
 * otherwise only the main pair's values are used and volume is withheld, because /tokens/v1 returns
 * one pair per token and a single pair's volume is not the token's.
 */
export function tokenStatsFromPairs(mint: string, pairs: DsPair[], aggregate: boolean): TokenStats | null {
  const mine = pairs.filter((p) => p.baseMint === mint || p.quoteMint === mint)
  if (mine.length === 0) return null
  const byLiquidity = [...mine].sort(
    (a, b) => (b.liquidityUsd ?? -1) - (a.liquidityUsd ?? -1) || a.address.localeCompare(b.address),
  )
  const asBase = byLiquidity.find((p) => p.baseMint === mint)
  const main = byLiquidity[0] as DsPair
  // Price: the main base-side pair's USD price; on the quote side, USD price / native price.
  let price = asBase?.priceUsd ?? null
  if (price === null) {
    const q = byLiquidity.find((p) => p.quoteMint === mint && p.priceUsd !== null && p.priceNative !== null)
    price = q ? (q.priceUsd as number) / (q.priceNative as number) : null
  }
  const sum = (pick: (p: DsPair) => number | null): number | null => {
    const known = mine.map(pick).filter((v): v is number => v !== null)
    return known.length === 0 ? null : known.reduce((a, b) => a + b, 0)
  }
  const named = asBase ?? null
  const quoteSide = byLiquidity.find((p) => p.quoteMint === mint)
  return {
    mint,
    coingeckoCoinId: null,
    priceUsd: price,
    volume24hUsd: aggregate ? sum((p) => p.volume24hUsd) : null,
    reserveUsd: aggregate ? sum((p) => p.liquidityUsd) : main.liquidityUsd,
    name: named?.baseName ?? null,
    symbol: named?.baseSymbol ?? quoteSide?.quoteSymbol ?? null,
    imageUrl: named?.imageUrl ?? null,
    marketCapUsd: named?.marketCapUsd ?? null,
    fdvUsd: named?.fdvUsd ?? null,
    launchpad: false,
    source: 'dexscreener',
    change24h: named?.change24h ?? null,
    dexscreenerUrl: (asBase ?? main).url,
  }
}

function assertAddresses(addresses: string[]): void {
  for (const a of addresses) if (!BASE58.test(a)) throw new Error(`refusing to put a non-address in a URL path: ${a}`)
}
const chunk = <T>(xs: T[], n: number) => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n))

export type DexScreenerClient = {
  /** Best pair of each token (<=30 per request; larger inputs are split). */
  tokens(mints: string[]): Promise<DsPair[]>
  /** The token's pairs: one call, the API returns at most 30. */
  tokenPairs(mint: string): Promise<DsPair[]>
  /** Current data for known pair addresses (<=30 per request). */
  pairs(addresses: string[]): Promise<DsPair[]>
  /** Free-text search, Solana rows only, at most 30 per call. */
  search(query: string): Promise<DsPair[]>
}

export function createDexScreenerClient(http: HttpClient, base = DEXSCREENER_BASE): DexScreenerClient {
  return {
    async tokens(mints) {
      assertAddresses(mints)
      const out: DsPair[] = []
      for (const part of chunk(mints, DS_BATCH)) out.push(...parsePairs(await http.getJson(`${base}/tokens/v1/${SOLANA}/${part.join(',')}`), 'tokens/v1'))
      return out
    },
    async tokenPairs(mint) {
      assertAddresses([mint])
      return parsePairs(await http.getJson(`${base}/token-pairs/v1/${SOLANA}/${mint}`), 'token-pairs/v1')
    },
    async pairs(addresses) {
      assertAddresses(addresses)
      const out: DsPair[] = []
      for (const part of chunk(addresses, DS_BATCH)) out.push(...parsePairs(await http.getJson(`${base}/latest/dex/pairs/${SOLANA}/${part.join(',')}`), 'pairs'))
      return out
    },
    async search(query) {
      return parsePairs(await http.getJson(`${base}/latest/dex/search?${new URLSearchParams({ q: query })}`), 'search')
    },
  }
}

// --- GeckoTerminal-shaped facades ------------------------------------------------------------
// The jobs speak `GeckoTerminalClient`. Rather than fork every job, DexScreener is offered behind
// the same interface, alone (`dexscreener` source only) or merged over GeckoTerminal.

export type DsMarketOptions = {
  /** Mints whose token stats must be Solana-wide totals (the tokenized wrappers): read from the full pair list. */
  aggregateMints?: ReadonlySet<string>
  /** mint -> symbol, to widen pair discovery with search queries (token-pairs returns at most 30 pairs). */
  searchSymbols?: ReadonlyMap<string, string>
  log?: Logger
}

/** Search templates run per mint for discovery; `{}` is the symbol. The `pump/` form surfaces pairs quoted in the token. */
export const DISCOVERY_QUERIES = ['{}', 'pump/{}', '{}/SOL'] as const

/**
 * DexScreener behind the GeckoTerminal interface. Limits that follow from the API: no candles
 * (`poolHourlyOhlcv` returns [], so 7d sparklines and activity stay empty), pool discovery is
 * best-effort (<=30 pairs per call), and token stats are single-pair unless the mint is aggregated.
 */
export function createDexScreenerMarket(ds: DexScreenerClient, options: DsMarketOptions = {}): GeckoTerminalClient {
  const aggregate = options.aggregateMints ?? new Set<string>()
  return {
    async tokensMulti(mints) {
      const wanted = mints.filter((m) => !aggregate.has(m))
      const out: TokenStats[] = []
      if (wanted.length > 0) {
        const pairs = await ds.tokens(wanted)
        for (const mint of wanted) {
          const stats = tokenStatsFromPairs(mint, pairs, false)
          if (stats) out.push(stats)
        }
      }
      for (const mint of mints.filter((m) => aggregate.has(m))) {
        const stats = tokenStatsFromPairs(mint, await ds.tokenPairs(mint), true)
        if (stats) out.push(stats)
      }
      return out
    },
    async tokenPools(mint, page) {
      if (page > 1) return [] // one call returns everything DexScreener offers: there is no page 2
      const found = new Map<string, DsPair>()
      for (const pair of await ds.tokenPairs(mint)) found.set(pair.address, pair)
      const symbol = options.searchSymbols?.get(mint)
      if (symbol) {
        for (const template of DISCOVERY_QUERIES) {
          try {
            for (const pair of await ds.search(template.replace('{}', symbol))) {
              if (pair.baseMint === mint || pair.quoteMint === mint) if (!found.has(pair.address)) found.set(pair.address, pair)
            }
          } catch (error) {
            (options.log ?? silentLogger).warn('dexscreener.search_failed', { query: template, error: errorMessage(error) })
          }
        }
      }
      return [...found.values()].map(pairToPool)
    },
    async poolsMulti(addresses) {
      return (await ds.pairs(addresses)).map(pairToPool)
    },
    async poolHourlyOhlcv() {
      return []
    },
  }
}

// --- merge ------------------------------------------------------------------------------------

type Mergeable = { source?: RowSource; dexscreenerUrl?: string | null; dexscreenerFields?: string[] }

/** True when DexScreener supplied this row's `field` (a DexScreener-only row, or a gap it filled). */
export function fromDexScreener(row: Mergeable | undefined, field: string): boolean {
  return row?.source === 'dexscreener' || (row?.source === 'mixed' && (row.dexscreenerFields ?? []).includes(field))
}

/**
 * Field-wise merge: the primary's value wins whenever it has one; a null is filled from the
 * secondary. `source` says who contributed: primary only (absent), the secondary only, or `mixed`
 * when the secondary filled a numeric field. Names/images are filled silently (not data supply).
 */
function mergeRow<T extends Mergeable>(primary: T, secondary: T, numeric: (keyof T)[], textual: (keyof T)[]): T {
  const out = { ...primary }
  const filled: string[] = []
  for (const key of numeric) {
    if (out[key] == null && secondary[key] != null) {
      out[key] = secondary[key]
      filled.push(String(key))
    }
  }
  for (const key of textual) if (out[key] == null && secondary[key] != null) out[key] = secondary[key]
  if (filled.length > 0) {
    out.source = 'mixed'
    out.dexscreenerFields = filled
    out.dexscreenerUrl = secondary.dexscreenerUrl ?? null
  }
  return out
}

const POOL_NUMERIC: (keyof PoolStats)[] = ['volume24hUsd', 'reserveUsd', 'baseChange24h']
const TOKEN_NUMERIC: (keyof TokenStats)[] = ['priceUsd', 'volume24hUsd', 'reserveUsd', 'marketCapUsd', 'fdvUsd', 'change24h']
const TOKEN_TEXT: (keyof TokenStats)[] = ['name', 'symbol', 'imageUrl']

/**
 * DexScreener as the supplement to GeckoTerminal. Per pool/token the GeckoTerminal row is kept
 * and only its gaps are filled; rows GeckoTerminal does not have come entirely from DexScreener.
 * DexScreener is queried only for what is missing (so it costs little when GeckoTerminal is whole),
 * and a DexScreener failure never fails a build. If GeckoTerminal itself fails, DexScreener's
 * answer is used instead; only if both fail does the call throw.
 */
export function createMergedMarket(primary: GeckoTerminalClient, ds: DexScreenerClient, options: DsMarketOptions = {}): GeckoTerminalClient {
  const log = options.log ?? silentLogger
  const secondary = createDexScreenerMarket(ds, options)
  const aggregate = options.aggregateMints ?? new Set<string>()
  /** mint -> last page of its primary listing, once a short page showed the listing ended. */
  const ended = new Map<string, number>()

  const supplement = async <R>(what: string, call: () => Promise<R[]>): Promise<R[]> => {
    try {
      return await call()
    } catch (error) {
      log.warn('dexscreener.supplement_failed', { what, error: errorMessage(error) })
      return []
    }
  }

  return {
    async tokensMulti(mints) {
      let base: TokenStats[]
      try {
        base = await primary.tokensMulti(mints)
      } catch (error) {
        log.warn('dexscreener.primary_failed', { what: 'tokens', error: errorMessage(error) })
        return secondary.tokensMulti(mints) // both failing throws
      }
      const byMint = new Map(base.map((t) => [t.mint, t]))
      const gaps = mints.filter((m) => {
        const t = byMint.get(m)
        return !t || t.priceUsd === null || (aggregate.has(m) ? t.volume24hUsd === null : t.marketCapUsd === null)
      })
      if (gaps.length === 0) return base
      const extra = new Map((await supplement('tokens', () => secondary.tokensMulti(gaps))).map((t) => [t.mint, t]))
      const merged = new Map<string, TokenStats>()
      for (const mint of mints) {
        const p = byMint.get(mint)
        const s = extra.get(mint)
        if (p && s) merged.set(mint, mergeRow(p, s, TOKEN_NUMERIC, TOKEN_TEXT))
        else if (p) merged.set(mint, p)
        else if (s) merged.set(mint, s)
      }
      return [...merged.values()]
    },
    async tokenPools(mint, page) {
      const last = ended.get(mint)
      if (last !== undefined && page > last) return []
      let mine: PoolStats[]
      try {
        mine = await primary.tokenPools(mint, page)
      } catch (error) {
        if (page > 1) throw error
        log.warn('dexscreener.primary_failed', { what: 'tokenPools', error: errorMessage(error) })
        ended.set(mint, 1)
        return secondary.tokenPools(mint, 1)
      }
      if (mine.length < 20) ended.set(mint, page) // GeckoTerminal's page size: a short page is the last one
      if (page > 1) return mine
      // Page 1 also carries DexScreener's pairs that GeckoTerminal's listing lacks; downstream
      // dedupes by address, so repeats of pairs found on later pages are harmless.
      const known = new Set(mine.map((p) => p.address))
      const extra = await supplement('tokenPools', () => secondary.tokenPools(mint, 1))
      // Appended rows can make a short (last) page reach 20; `ended` stops the caller paging on.
      return [...mine, ...extra.filter((p) => !known.has(p.address))]
    },
    async poolsMulti(addresses) {
      let base: PoolStats[]
      try {
        base = await primary.poolsMulti(addresses)
      } catch (error) {
        log.warn('dexscreener.primary_failed', { what: 'pools', error: errorMessage(error) })
        return secondary.poolsMulti(addresses)
      }
      const byAddress = new Map(base.map((p) => [p.address, p]))
      const gaps = addresses.filter((a) => {
        const p = byAddress.get(a)
        return !p || p.volume24hUsd === null || p.reserveUsd === null || p.baseChange24h === null
      })
      if (gaps.length === 0) return base
      const extra = new Map((await supplement('pools', () => secondary.poolsMulti(gaps))).map((p) => [p.address, p]))
      const out: PoolStats[] = []
      for (const address of addresses) {
        const p = byAddress.get(address)
        const s = extra.get(address)
        if (p && s) out.push(mergeRow(p, s, POOL_NUMERIC, ['baseMint', 'quoteMint', 'dex']))
        else if (p) out.push(p)
        else if (s) out.push(s)
      }
      return out
    },
    poolHourlyOhlcv: (pool, side, limit) => primary.poolHourlyOhlcv(pool, side, limit),
  }
}
