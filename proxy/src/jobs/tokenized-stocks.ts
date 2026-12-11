import type { AssetRef, DataSource, MarketSession, RowSource, TokenizedStock, TokenizedStocksPayload } from '../contract.ts'
import { coingeckoUrl, verifyCoinPage } from '../links.ts'
import { errorMessage, silentLogger, type Logger } from '../log.ts'
import { wrapperRows, type MintMap } from '../mint-map.ts'
import type { BuiltSnapshot, Publisher } from '../publish.ts'
import type { UnderlyingFeed, UnderlyingReading } from '../underlying.ts'
import type { CoinGeckoClient, CoinMarket } from '../upstream/coingecko.ts'
import { fromDexScreener } from '../upstream/dexscreener.ts'
import type { GeckoTerminalClient, TokenStats } from '../upstream/geckoterminal.ts'
import type { SharedPool, SharedPoolStore } from './shared-pools.ts'

export const TOKENIZED_STOCKS_SNAPSHOT = 'tokenized-stocks'

export type TokenizedStocksDeps = {
  map: MintMap
  /** `null` when CoinGecko is not an enabled data source (DexScreener-only). */
  coingecko: CoinGeckoClient | null
  geckoTerminal: GeckoTerminalClient
  /** DexScreener is an enabled data source: it fills prices CoinGecko has no listing for, and may stand in for CoinGecko. */
  dexscreener?: boolean
  underlying: UnderlyingFeed
  sharedPools: SharedPoolStore
  now?: () => Date
  log?: Logger
  /** A CoinGecko row older than this is "stale": price, change, market cap and series are null. */
  maxQuoteAgeMs?: number
  /** Wrapper price is withheld when GeckoTerminal's differs from CoinGecko's by more than this fraction. */
  priceDivergenceMax?: number
  /** This job's cadence, published as the snapshot's `refreshIntervalMs`. */
  refreshIntervalMs?: number
}

const DEFAULT_MAX_QUOTE_AGE_MS = 60 * 60_000
const DEFAULT_DIVERGENCE = 0.05

/**
 * Header volume: the sum of per-token Solana volumes, minus the volume of each pool that trades
 * two or more supported wrappers once for every extra wrapper (spec §5.1: counted once). Only
 * wrappers that actually have volume data count toward a pool's multiplicity, so a pool is never
 * subtracted more times than it was added. Returns null when no token has data.
 */
export function dedupedVolume(
  volumes: ReadonlyMap<string, number | null>,
  sharedPools: readonly SharedPool[],
): { total: number | null; overlap: number } {
  let sum = 0
  let withData = 0
  for (const v of volumes.values()) {
    if (v !== null) {
      sum += v
      withData += 1
    }
  }
  if (withData === 0) return { total: null, overlap: 0 }
  let overlap = 0
  for (const pool of sharedPools) {
    if (pool.volume24hUsd === null) continue
    const counted = pool.mints.filter((m) => volumes.get(m) != null).length
    if (counted > 1) overlap += pool.volume24hUsd * (counted - 1)
  }
  return { total: Math.max(0, sum - overlap), overlap }
}

function chunkUnique<T>(items: T[]): T[] {
  return [...new Set(items)]
}

/** Build one snapshot. Throws if the primary source (CoinGecko markets) fails: nothing is published then. */
export async function buildTokenizedStocks(deps: TokenizedStocksDeps): Promise<BuiltSnapshot<TokenizedStocksPayload>> {
  const log = deps.log ?? silentLogger
  const now = (deps.now ?? (() => new Date()))()
  const maxAge = deps.maxQuoteAgeMs ?? DEFAULT_MAX_QUOTE_AGE_MS
  const divergenceMax = deps.priceDivergenceMax ?? DEFAULT_DIVERGENCE
  const rows = wrapperRows(deps.map)
  const notes: string[] = []

  if (rows.length === 0) {
    // A valid empty universe: published as such (the caller logs refresh.empty).
    return {
      observedFrom: null,
      coverage: { complete: true, notes: [], unverifiedPairings: 0 },
      data: { totals: { marketCap: null, volume24h: null, volumeCoverage: { tokensWithData: 0, tokensTotal: 0 } }, tokens: [] },
    }
  }

  // 1. CoinGecko markets: price, change, market cap, series, logo. The primary source; failure aborts the build.
  const ids = chunkUnique(rows.flatMap((r) => (r.wrapper.coingeckoId ? [r.wrapper.coingeckoId] : [])))
  const markets = new Map<string, CoinMarket>()
  const dexscreener = deps.dexscreener === true
  if (ids.length > 0 && deps.coingecko) {
    try {
      for (const m of await deps.coingecko.coinsMarkets(ids)) markets.set(m.id, m)
    } catch (error) {
      if (!dexscreener) throw error // CoinGecko is the only price source: nothing is published
      log.warn('build.coingecko_failed', { error: errorMessage(error) })
      notes.push('CoinGecko unavailable: prices, market caps and 7d series come from DexScreener only where it lists the token.')
    }
  }

  // 2. GeckoTerminal token stats (Solana volume, price cross-check). Failure => volume null, disclosed.
  const mints = rows.map((r) => r.wrapper.mint)
  const gt = new Map<string, TokenStats>()
  let gtObservedAt: string | null = null
  try {
    for (const t of await deps.geckoTerminal.tokensMulti(mints)) gt.set(t.mint, t)
    gtObservedAt = now.toISOString()
  } catch (error) {
    log.warn('build.geckoterminal_failed', { error: errorMessage(error) })
    notes.push('Solana volume source unavailable: volumes are not published.')
  }

  // 3. Underlying equity reference (off by default).
  const symbols = chunkUnique(rows.flatMap((r) => (r.stock.equitySymbol ? [r.stock.equitySymbol] : [])))
  let readings = new Map<string, UnderlyingReading>()
  if (symbols.length > 0) {
    try {
      const result = await deps.underlying.fetch(symbols)
      readings = result.readings
      notes.push(...result.notes)
    } catch (error) {
      log.warn('build.underlying_failed', { feed: deps.underlying.name, error: errorMessage(error) })
      notes.push('Underlying equity feed unavailable.')
    }
  }

  // 4. Shared pools: refresh their volume, fall back to the discovery-time figure.
  const state = deps.sharedPools.get()
  let sharedPools = state.pools
  if (state.pools.length > 0 && gt.size > 0) {
    try {
      const fresh = new Map((await deps.geckoTerminal.poolsMulti(state.pools.map((p) => p.address))).map((p) => [p.address, p]))
      sharedPools = state.pools.map((p) => ({ ...p, volume24hUsd: fresh.get(p.address)?.volume24hUsd ?? p.volume24hUsd }))
    } catch (error) {
      log.warn('build.shared_pool_refresh_failed', { error: errorMessage(error) })
      notes.push('Shared-pool volumes are from the last discovery run, not refreshed.')
    }
  }

  // 5. Assemble rows.
  let staleOrDiverging = 0
  let noCoinId = 0
  const observations: number[] = []
  const usedMarketCaps = new Map<string, number>() // distinct CoinGecko ids -> market cap
  const volumes = new Map<string, number | null>()
  const usedSources = new Set<DataSource>()

  const tokens: TokenizedStock[] = rows.map(({ stock, wrapper }) => {
    const market = wrapper.coingeckoId ? markets.get(wrapper.coingeckoId) : undefined
    const stats = gt.get(wrapper.mint)
    if (!wrapper.coingeckoId && deps.coingecko) noCoinId += 1

    const lastUpdated = market?.lastUpdated ? Date.parse(market.lastUpdated) : NaN
    const fresh = market !== undefined && Number.isFinite(lastUpdated) && now.getTime() - lastUpdated <= maxAge
    const diverges =
      fresh &&
      market.currentPrice !== null &&
      market.currentPrice > 0 &&
      stats?.priceUsd != null &&
      stats.priceUsd > 0 &&
      Math.abs(stats.priceUsd / market.currentPrice - 1) > divergenceMax
    if (deps.coingecko && ((market && (!fresh || diverges)) || (!market && wrapper.coingeckoId))) staleOrDiverging += 1
    const usable = fresh && !diverges && market !== undefined
    if (fresh) observations.push(lastUpdated)

    const marketCap = fresh && market.marketCap !== null && market.marketCap > 0 ? market.marketCap : null
    if (marketCap !== null && wrapper.coingeckoId) usedMarketCaps.set(wrapper.coingeckoId, marketCap)

    const volume = stats?.volume24hUsd ?? null
    volumes.set(wrapper.mint, volume)

    // DexScreener fills the price/change of a token CoinGecko has no usable row for (never over a
    // stale or diverging CoinGecko row, which is withheld on purpose).
    const dsPrice = !market && dexscreener && fromDexScreener(stats, 'priceUsd') ? (stats?.priceUsd ?? null) : null
    const dsChange = dsPrice !== null && fromDexScreener(stats, 'change24h') ? (stats?.change24h ?? null) : null
    const cgUsed = usable || marketCap !== null || (volume !== null && !fromDexScreener(stats, 'volume24hUsd'))
    const dsUsed = dsPrice !== null || (volume !== null && fromDexScreener(stats, 'volume24hUsd'))
    const source: RowSource | undefined = cgUsed && dsUsed ? 'mixed' : dsUsed ? 'dexscreener' : cgUsed ? 'coingecko' : undefined
    if (cgUsed) usedSources.add('coingecko')
    if (dsUsed) usedSources.add('dexscreener')

    const reading = stock.equitySymbol ? readings.get(stock.equitySymbol) : undefined
    const session: MarketSession = reading?.session ?? 'unknown'

    const page = verifyCoinPage({
      mapId: wrapper.coingeckoId,
      apiId: market?.id ?? null,
      apiWebSlug: market?.webSlug ?? null,
      gtCoinId: stats?.coingeckoCoinId ?? null,
    })
    const token: AssetRef = {
      slug: wrapper.coingeckoId ?? wrapper.symbol.toLowerCase(),
      name: market?.name ?? stock.name,
      symbol: wrapper.symbol,
      // Without a CoinGecko row the logo can still come from DexScreener's token info.
      logoUrl: market?.image ?? (dexscreener ? (stats?.imageUrl ?? null) : null),
      coingeckoUrl: page ? coingeckoUrl(page) : null,
    }
    return {
      token,
      issuer: wrapper.issuer,
      mint: wrapper.mint,
      underlyingPrice: reading?.price ?? null,
      underlyingObservedAt: reading?.price != null ? (reading.observedAt ?? null) : null,
      marketSession: session,
      price: usable ? market.currentPrice : dsPrice,
      change24h: usable ? market.change24h : dsChange,
      marketCap,
      volume24h: volume,
      sparkline7d: usable ? market.sparkline7d : [],
      ...(source ? { source } : {}),
      ...(dsUsed && stats?.dexscreenerUrl ? { dexscreenerUrl: stats.dexscreenerUrl } : {}),
    }
  })

  // 6. Totals over the whole universe (not a sum of anything the client paged).
  const caps = [...usedMarketCaps.values()]
  const { total: volumeTotal } = dedupedVolume(volumes, sharedPools)
  const tokensWithData = [...volumes.values()].filter((v) => v !== null).length
  const tokensTotal = rows.length

  if (gt.size > 0 && tokensWithData < tokensTotal) {
    notes.push(`Solana 24h volume covers ${tokensWithData} of ${tokensTotal} tokens; tokens without Solana pool data are not counted.`)
  }
  if (staleOrDiverging > 0) {
    notes.push(`${staleOrDiverging} token${staleOrDiverging === 1 ? '' : 's'} with missing, stale or inconsistent price data show no price or 24h change.`)
  }
  if (noCoinId > 0) {
    notes.push(
      `${noCoinId} token${noCoinId === 1 ? ' has' : 's have'} no CoinGecko listing: market cap unavailable${dexscreener ? '; price only where DexScreener lists the token' : ' and price unavailable'}.`,
    )
  }
  if (!deps.coingecko) {
    notes.push('CoinGecko is not an enabled data source: market caps and 7d price series are not published, and prices come from DexScreener.')
  }
  if (gt.size > 0) {
    if (state.discoveredAt === null) {
      notes.push('Shared-pool discovery has not completed: pools trading two wrappers may be counted twice in the volume total.')
    } else if (state.wrappersScanned < state.wrappersEligible) {
      notes.push(
        `Shared-pool discovery covered ${state.wrappersScanned} of ${state.wrappersEligible} active tokens: the volume total may still count some two-wrapper pools twice.`,
      )
    }
  }

  tokens.sort(
    (a, b) =>
      (b.marketCap ?? -1) - (a.marketCap ?? -1) || a.token.symbol.localeCompare(b.token.symbol) || a.mint.localeCompare(b.mint),
  )

  const oldest = [gtObservedAt ? Date.parse(gtObservedAt) : NaN, ...observations].filter(Number.isFinite)
  // observedFrom = oldest market observation. The underlying equity's own time is carried per row
  // (underlyingObservedAt): a closed market is legitimately old and must not make the whole page look stale.
  const observedFrom = oldest.length > 0 ? new Date(Math.min(...oldest)).toISOString() : null

  return {
    observedFrom,
    coverage: { complete: notes.length === 0, notes, unverifiedPairings: 0 },
    ...(usedSources.size > 0 ? { sources: (['coingecko', 'dexscreener'] as const).filter((x) => usedSources.has(x)) } : {}),
    data: {
      totals: {
        marketCap: caps.length > 0 ? caps.reduce((a, b) => a + b, 0) : null,
        volume24h: volumeTotal,
        volumeCoverage: { tokensWithData, tokensTotal },
      },
      tokens,
    },
  }
}

/**
 * One scheduled refresh: build, then publish. A throw from the build is a FAILED refresh: logged
 * as `refresh.failed`, nothing is written, the last published envelope keeps being served as is.
 * A build that succeeds with no tokens is a VALID EMPTY result: published and logged `refresh.empty`.
 */
export async function refreshTokenizedStocks(deps: TokenizedStocksDeps & { publisher: Publisher }): Promise<void> {
  const log = deps.log ?? silentLogger
  const started = Date.now()
  let built: BuiltSnapshot<TokenizedStocksPayload>
  try {
    built = await buildTokenizedStocks(deps)
  } catch (error) {
    log.error('refresh.failed', { snapshot: TOKENIZED_STOCKS_SNAPSHOT, error: errorMessage(error), durationMs: Date.now() - started })
    throw error
  }
  const result = await deps.publisher.publish(
    TOKENIZED_STOCKS_SNAPSHOT,
    deps.refreshIntervalMs ? { ...built, refreshIntervalMs: deps.refreshIntervalMs } : built,
  )
  const fields = {
    snapshot: TOKENIZED_STOCKS_SNAPSHOT,
    status: result.status,
    snapshotId: result.snapshotId,
    tokens: built.data.tokens.length,
    complete: built.coverage.complete,
    notes: built.coverage.notes.length,
    durationMs: Date.now() - started,
  }
  if (built.data.tokens.length === 0) log.info('refresh.empty', fields)
  else log.info('refresh.ok', fields)
}
