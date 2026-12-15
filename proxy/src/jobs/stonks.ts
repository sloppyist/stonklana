import type { AssetRef, DataSource, RowSource, StonkDetailPayload, StonksPayload, TokenizedStocksPayload } from '../contract.ts'
import { errorMessage, silentLogger, type Logger } from '../log.ts'
import type { MintMap, MintMapStock } from '../mint-map.ts'
import type { BuiltSnapshot, Publisher } from '../publish.ts'
import { fromDexScreener } from '../upstream/dexscreener.ts'
import type { GeckoTerminalClient, PoolStats, TokenStats } from '../upstream/geckoterminal.ts'
import { isSuspectPool, defaultPairingConfig, type MembershipEntry, type MembershipState, type MembershipStore, type PairingConfig } from './pairing.ts'
import { toSeries, type HistoryStore } from './pairing-history.ts'
import { TOKENIZED_STOCKS_SNAPSHOT } from './tokenized-stocks.ts'

export const STONKS_SNAPSHOT = 'stonks'
export const stonkSnapshotName = (slug: string) => `stonks/${slug}`

/** The detail list is capped at this many coins (top by market cap); `totalPaired` carries the full count. */
export const DETAIL_COIN_CAP = 50
const TOP_MEMES = 4
/** Hourly candles per OHLCV call: 8 days, so the oldest 24h window of the 7-point series is covered. */
const OHLCV_LIMIT = 200

export type StonksDeps = {
  map: MintMap
  gt: GeckoTerminalClient
  membership: MembershipStore
  history: HistoryStore
  publisher: Publisher
  config?: Partial<PairingConfig>
  now?: () => Date
  log?: Logger
  /** Slow-loop cadence, quoted in the coverage notes. */
  membershipIntervalMs?: number
  /** Refresh a pool's OHLCV series when older than this. */
  ohlcvRefreshMs?: number
  /** Upper bound on OHLCV calls in one run, so the fast loop stays fast. */
  ohlcvMaxPerRun?: number
  /**
   * Published as each snapshot's `refreshIntervalMs`: the longest cadence among the jobs whose data
   * the snapshots carry (this loop, and the Tokenized Stocks prices folded into `observedFrom`).
   */
  refreshIntervalMs?: number
}

type PairedPool = {
  entry: MembershipEntry
  pool: PoolStats | null
  suspect: boolean
}

const sumKnown = (values: (number | null)[]): number | null => {
  const known = values.filter((v): v is number => v !== null)
  return known.length === 0 ? null : known.reduce((a, b) => a + b, 0)
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
const usd = (n: number) => `$${n.toLocaleString('en-US')}`

export type BuiltStonks = {
  list: BuiltSnapshot<StonksPayload>
  details: Map<string, BuiltSnapshot<StonkDetailPayload>>
  stats: { stocks: number; pairs: number; poolsRefreshed: number; requests: number; ohlcvCalls: number }
}

/**
 * Fast loop (spec §5.3): refresh the qualified pools and tokens, update history, and build the
 * list snapshot plus one detail snapshot per mapped stock. Returns null while no membership has
 * been computed. A throw means nothing is published (the last good snapshots keep being served).
 */
export async function buildStonks(deps: StonksDeps): Promise<BuiltStonks | null> {
  const log = deps.log ?? silentLogger
  const now = (deps.now ?? (() => new Date()))()
  const cfg: PairingConfig = { ...defaultPairingConfig, ...deps.config }
  const member: MembershipState = deps.membership.get()
  if (member.computedAt === null) return null
  let requests = 0

  // 1. Live pool metrics for every winning pool. The primary source: failure aborts the build.
  const addresses = member.entries.map((e) => e.poolAddress)
  requests += Math.ceil(addresses.length / 30)
  const poolMap = new Map<string, PoolStats>()
  if (addresses.length > 0) for (const p of await deps.gt.poolsMulti(addresses)) poolMap.set(p.address, p)
  const observedAt = (deps.now ?? (() => new Date()))()

  // 2. Token-level price and market cap. Failure => those fields are null, disclosed.
  const notes: string[] = []
  const tokenMap = new Map<string, TokenStats>()
  let tokensOk = true
  if (member.entries.length > 0) {
    requests += Math.ceil(member.entries.length / 30)
    try {
      for (const t of await deps.gt.tokensMulti(member.entries.map((e) => e.mint))) tokenMap.set(t.mint, t)
    } catch (error) {
      tokensOk = false
      log.warn('build.tokens_failed', { error: errorMessage(error) })
    }
  }

  const paired: PairedPool[] = member.entries.map((entry) => {
    const pool = poolMap.get(entry.poolAddress) ?? null
    return { entry, pool, suspect: pool !== null && isSuspectPool(pool, cfg) }
  })
  const usable = paired.filter((p) => p.pool !== null && !p.suspect)
  const liveVolumes = new Map<string, number>()
  for (const p of usable) if (p.pool?.volume24hUsd != null) liveVolumes.set(p.entry.poolAddress, p.pool.volume24hUsd)

  // 3. History: stored volume snapshots (growth) and rarely-refreshed hourly OHLCV (activity, sparklines).
  const memberAddresses = new Set(addresses)
  deps.history.keepOnly(memberAddresses)
  const snapshotStored = deps.history.recordSnapshot(now, liveVolumes)
  let ohlcvCalls = 0
  const wanted = deps.history.stale(
    usable.map((p) => p.entry.poolAddress),
    now,
    deps.ohlcvRefreshMs ?? 6 * 3_600_000,
    deps.ohlcvMaxPerRun ?? 20,
  )
  const byPool = new Map(paired.map((p) => [p.entry.poolAddress, p]))
  for (const address of wanted) {
    const candidateSide = (byPool.get(address) as PairedPool).entry.candidateSide
    ohlcvCalls += 1
    try {
      const series = toSeries(await deps.gt.poolHourlyOhlcv(address, candidateSide, OHLCV_LIMIT), now.toISOString())
      if (series) deps.history.setSeries(address, series)
    } catch (error) {
      log.warn('build.ohlcv_failed', { pool: address, error: errorMessage(error) })
    }
  }
  requests += ohlcvCalls
  if (snapshotStored || ohlcvCalls > 0) await deps.history.save()

  // 4. The wrapper price/change: read from the published Tokenized Stocks snapshot (same guards:
  //    staleness and GeckoTerminal/CoinGecko divergence), so this loop spends no CoinGecko call on it.
  const tokenized = await deps.publisher.readEnvelope<TokenizedStocksPayload>(TOKENIZED_STOCKS_SNAPSHOT).catch(() => null)
  const wrapperRows = new Map((tokenized?.data.tokens ?? []).map((t) => [t.mint, t]))
  if (!tokenized) notes.push('Tokenized-stock prices are not available yet: stock price and 24h change are unavailable.')

  // 5. Per stock.
  const stocks = new Map<string, MembershipEntry[]>()
  for (const e of member.entries) stocks.set(e.stockSlug, [...(stocks.get(e.stockSlug) ?? []), e])

  const unknownMcap = { n: 0, of: 0 }
  const changeUnavailable = { n: 0 }
  const missingPools = paired.filter((p) => p.pool === null).length
  const suspectPools = paired.filter((p) => p.suspect).length
  let growthCompared = 0
  let growthJoined = 0
  let activityMissing = 0
  const observations: number[] = [observedAt.getTime()]
  const reserveOf = (mint: string) => member.wrapperReserves[mint] ?? 0

  const details = new Map<string, BuiltSnapshot<StonkDetailPayload>>()
  const listRows: StonksPayload['stocks'] = []

  const buildStock = (stock: MintMapStock) => {
    const mine = paired.filter((p) => p.entry.stockSlug === stock.slug)
    const stockNotes: string[] = []

    // Priced wrapper: the most liquid wrapper (by Solana reserve) that has a usable price.
    const ranked = stock.wrappers
      .map((w) => ({ w, row: wrapperRows.get(w.mint) }))
      .sort((a, b) => reserveOf(b.w.mint) - reserveOf(a.w.mint) || a.w.mint.localeCompare(b.w.mint))
    const chosen = ranked.find((x) => x.row && x.row.price !== null)
    const priceWrapper = chosen
      ? { token: chosen.row!.token, mint: chosen.w.mint, issuer: chosen.w.issuer }
      : null
    const stockRef: AssetRef = {
      slug: stock.slug,
      name: stock.name,
      symbol: stock.ticker,
      logoUrl: chosen?.row?.token.logoUrl ?? null,
      coingeckoUrl: chosen?.row?.token.coingeckoUrl ?? null,
    }
    if (!priceWrapper && tokenized) stockNotes.push(`No priced ${stock.ticker} wrapper: price and 24h change are unavailable.`)

    const stockSources = new Set<DataSource>()
    const addSources = (source: RowSource | undefined) => {
      if (source === undefined) return
      if (source !== 'dexscreener') stockSources.add('coingecko')
      if (source !== 'coingecko') stockSources.add('dexscreener')
    }
    addSources(chosen?.row?.source)

    const coins = mine.map((p) => {
      const token = tokenMap.get(p.entry.mint)
      const ok = p.pool !== null && !p.suspect
      const marketCap = token?.marketCapUsd ?? null
      unknownMcap.of += 1
      if (marketCap === null) unknownMcap.n += 1
      const closes = deps.history.closes(p.entry.poolAddress)
      const price = token?.priceUsd ?? null
      let change: number | null = null
      if (ok && p.entry.candidateSide === 'base') change = p.pool?.baseChange24h ?? null
      if (change === null) changeUnavailable.n += 1
      // Which supplier(s) the published figures came from. Only values that are actually shown count.
      const shown = [
        { value: price, row: token, field: 'priceUsd' },
        { value: marketCap, row: token, field: 'marketCapUsd' },
        { value: change, row: p.pool, field: 'baseChange24h' },
        { value: ok ? (p.pool?.volume24hUsd ?? null) : null, row: p.pool, field: 'volume24hUsd' },
        { value: ok ? (p.pool?.reserveUsd ?? null) : null, row: p.pool, field: 'reserveUsd' },
      ].filter((x) => x.value !== null)
      const dsUsed = shown.some((x) => fromDexScreener(x.row ?? undefined, x.field))
      const cgUsed = shown.some((x) => !fromDexScreener(x.row ?? undefined, x.field))
      const source: RowSource | undefined = cgUsed && dsUsed ? 'mixed' : dsUsed ? 'dexscreener' : cgUsed ? 'coingecko' : undefined
      addSources(source)
      const dexscreenerUrl = dsUsed ? (fromDexScreener(p.pool ?? undefined, 'reserveUsd') ? p.pool?.dexscreenerUrl : token?.dexscreenerUrl) : null
      return {
        coin: {
          slug: p.entry.coingeckoId ?? p.entry.mint,
          name: p.entry.name,
          symbol: p.entry.symbol,
          logoUrl: p.entry.logoUrl,
          coingeckoUrl: p.entry.coingeckoUrl,
        } satisfies AssetRef,
        price,
        change24h: change,
        volume24h: ok ? (p.pool?.volume24hUsd ?? null) : null,
        liquidity: ok ? (p.pool?.reserveUsd ?? null) : null,
        holders: null,
        marketCap,
        weekMove: ok ? deps.history.weekMove(p.entry.poolAddress, now) : null,
        sparkline7d: closes && closes.length >= 2 ? (price !== null ? [...closes, price] : closes) : [],
        mint: p.entry.mint,
        ...(source ? { source } : {}),
        ...(dexscreenerUrl ? { dexscreenerUrl } : {}),
      }
    })
    coins.sort(
      (a, b) =>
        (b.marketCap ?? -1) - (a.marketCap ?? -1) ||
        (b.volume24h ?? -1) - (a.volume24h ?? -1) ||
        a.coin.slug.localeCompare(b.coin.slug),
    )

    const okPools = mine.filter((p) => p.pool !== null && !p.suspect)
    const volume24h = sumKnown(okPools.map((p) => p.pool?.volume24hUsd ?? null))
    const liquidity = sumKnown(okPools.map((p) => p.pool?.reserveUsd ?? null))
    const memeMarketCap = sumKnown(mine.map((p) => tokenMap.get(p.entry.mint)?.marketCapUsd ?? null))

    const poolList = okPools.map((p) => p.entry.poolAddress)
    const growth = deps.history.growth(poolList, liveVolumes, now)
    growthCompared += growth.compared
    growthJoined += growth.joined
    const activity7d = mine.length > 0 && okPools.length === mine.length ? deps.history.activity7d(poolList, liveVolumes, now) : null
    if (mine.length > 0 && activity7d === null) activityMissing += 1

    return {
      mine,
      stockNotes,
      stockRef,
      priceWrapper,
      price: chosen?.row?.price ?? null,
      change24h: chosen?.row?.change24h ?? null,
      memeMarketCap,
      volume24h,
      liquidity,
      growth,
      activity7d,
      coins,
      sources: stockSources,
    }
  }

  const built = new Map(deps.map.stocks.map((s) => [s.slug, buildStock(s)]))

  // 6. Coverage.
  if (member.wrappers.eligible > member.wrappers.scanned || member.wrappers.limit > 0) {
    if (member.wrappers.scanned < member.wrappers.eligible) {
      notes.push(
        `Pairings were computed from ${member.wrappers.scanned} of ${member.wrappers.eligible} wrappers with Solana liquidity: memecoins whose main pool is quoted in an unscanned wrapper are not listed.`,
      )
    }
  }
  if (member.wrappers.failed.length > 0) {
    notes.push(`Pool scans failed for ${member.wrappers.failed.join(', ')}: their pairings are missing from this refresh.`)
  }
  if (member.wrappers.truncated.length > 0) {
    notes.push(
      `GeckoTerminal lists at most 200 pools per token; ${member.wrappers.truncated.join(', ')} filled that cap, so some pairs against ${member.wrappers.truncated.length === 1 ? 'it' : 'them'} may be missing.`,
    )
  }
  notes.push(
    `Only memecoins with at least ${usd(member.candidates.floorUsd)} of liquidity in a wrapper pool are considered. Stablecoins, SOL, liquid staking tokens, BTC/ETH wrappers and CoinGecko-listed assets outside CoinGecko's meme categories are not counted.`,
  )
  if (member.classification.coingeckoDisabled) {
    notes.push(
      'CoinGecko is not an enabled data source, so established assets outside the meme categories cannot be told apart from memecoins: only stablecoins, SOL, staking tokens and BTC/ETH wrappers are excluded. Pair discovery uses DexScreener (at most 30 pairs per query), so some pairs may be missing, and 7d charts are unavailable.',
    )
  } else if (!member.classification.categoriesAvailable) {
    notes.push('CoinGecko meme categories were unavailable: every CoinGecko-listed token was treated as a non-meme.')
  } else if (member.classification.categoriesTruncated) {
    notes.push('CoinGecko meme-category lists were read only in part: a few memes with a CoinGecko listing may be excluded.')
  }
  if (member.candidates.unverified > 0) {
    notes.push(
      `${plural(member.candidates.unverified, 'candidate')} excluded: the largest-pool test could not be verified (more than 200 pools, or the pool listing failed).`,
    )
  }
  const impersonators = member.candidates.impersonators ?? 0 // absent in membership files written before this rule
  if (impersonators > 0) {
    notes.push(
      `${plural(impersonators, 'token')} excluded for carrying the symbol of a canonical asset (USDC, SOL and similar) on a different mint.`,
    )
  }
  const outliers = suspectPools + member.candidates.outlierPoolsIgnored
  if (outliers > 0) {
    notes.push(
      `${plural(outliers, 'pool')} with implausible liquidity (at least ${usd(cfg.outlierMinReserveUsd)} reserve and almost no volume) ${outliers === 1 ? 'was' : 'were'} ignored.`,
    )
  }
  if (missingPools > 0) notes.push(`${plural(missingPools, 'paired pool')} returned no data this refresh: volume and liquidity exclude ${missingPools === 1 ? 'it' : 'them'}.`)
  if (unknownMcap.n > 0) {
    notes.push(
      `Token market cap is unknown for ${unknownMcap.n} of ${unknownMcap.of} paired memecoins and is never substituted: market cap sums cover known values only.`,
    )
  }
  if (!tokensOk) notes.push('Token price and market cap source unavailable: memecoin prices and market caps are not published this refresh.')
  if (changeUnavailable.n > 0) {
    notes.push(
      `24h price change is unavailable for ${changeUnavailable.n} paired memecoins whose main pool lists the wrapper as the base token.`,
    )
  }
  if (!deps.history.hasComparisonSnapshot(now)) {
    notes.push('24h volume growth needs a stored snapshot about 24 hours old, so it is unavailable until the proxy has run that long.')
  } else if (growthJoined > 0) {
    notes.push(`24h volume growth compares ${plural(growthCompared, 'pool')} present in both windows; ${plural(growthJoined, 'newly paired pool')} left out.`)
  }
  if (member.entries.length > 0) {
    notes.push(
      activityMissing > 0 && wanted.length > 0
        ? `7d activity is filling in (${plural(activityMissing, 'stock')} still loading pool history). It shows the 7-day volume of today's paired pools, not of pairs as they were then.`
        : activityMissing > 0
          ? "7d activity is shown where paired pools have complete 7-day hourly history. It reflects the 7-day volume of today's paired pools, not historical pairings."
          : "7d activity shows the 7-day volume of today's paired pools, not of pairs as they were then.",
    )
  }
  notes.push(
    `Volume and liquidity are those of each memecoin's main pool (paired-pool metrics), not all-market activity. Pairings were last computed ${member.computedAt} and are re-checked about every ${Math.round((deps.membershipIntervalMs ?? 1_800_000) / 60_000)} minutes.`,
  )

  const sourcesOf = (set: ReadonlySet<DataSource>) => {
    const list = (['coingecko', 'dexscreener'] as const).filter((x) => set.has(x))
    return list.length > 0 ? { sources: list } : {}
  }
  const allSources = new Set<DataSource>()
  for (const b of built.values()) if (b.mine.length > 0) for (const x of b.sources) allSources.add(x)

  const coverageFor = (extra: string[]) => ({
    complete: false, // always has at least the paired-pool and floor disclosures
    notes: [...notes, ...extra],
    unverifiedPairings: member.candidates.unverified,
  })

  const observedFor = (b: ReturnType<typeof buildStock>) => {
    const times = [observedAt.getTime()]
    if (b.priceWrapper && tokenized?.observedFrom) times.push(Date.parse(tokenized.observedFrom))
    return new Date(Math.min(...times.filter(Number.isFinite))).toISOString()
  }

  let pairs = 0
  for (const stock of deps.map.stocks) {
    const b = built.get(stock.slug)!
    pairs += b.mine.length
    if (b.mine.length > 0) {
      if (b.priceWrapper && tokenized?.observedFrom) observations.push(Date.parse(tokenized.observedFrom))
      listRows.push({
        stock: b.stockRef,
        change24h: b.change24h,
        memeMarketCap: b.memeMarketCap,
        volume24h: b.volume24h,
        volumeGrowth24h: b.growth.percent,
        liquidity: b.liquidity,
        pairCount: b.mine.length,
        topMemes: b.coins.slice(0, TOP_MEMES).map((c) => c.coin),
        activity7d: b.activity7d,
      })
    }
    const extra = [...b.stockNotes]
    if (b.mine.length === 0) {
      // Zero is only a finding for a stock whose liquid wrappers were all scanned.
      const scanned = new Set(member.wrappers.scannedMints ?? [])
      const liquid = stock.wrappers.filter((w) => (member.wrapperReserves[w.mint] ?? 0) > 0)
      const unscanned = liquid.filter((w) => !scanned.has(w.mint))
      if (unscanned.length > 0) {
        extra.push(
          `${unscanned.map((w) => w.symbol).join(', ')} ${unscanned.length === 1 ? 'was' : 'were'} not scanned for pairings: the paired count of 0 means unknown, not none.`,
        )
      } else {
        extra.push(`No memecoin currently pairs to ${stock.ticker}.`)
      }
    }
    details.set(stock.slug, {
      observedFrom: observedFor(b),
      coverage: coverageFor(extra),
      ...sourcesOf(b.sources),
      data: {
        stock: b.stockRef,
        priceWrapper: b.priceWrapper,
        price: b.price,
        change24h: b.change24h,
        memeMarketCap: b.memeMarketCap,
        volume24h: b.volume24h,
        liquidity: b.liquidity,
        totalPaired: b.mine.length,
        activity7d: b.activity7d,
        coins: b.coins.slice(0, DETAIL_COIN_CAP),
      },
    })
  }
  listRows.sort(
    (a, b) => (b.volume24h ?? -1) - (a.volume24h ?? -1) || (b.liquidity ?? -1) - (a.liquidity ?? -1) || a.stock.slug.localeCompare(b.stock.slug),
  )

  const observedFrom = new Date(Math.min(...observations.filter(Number.isFinite))).toISOString()
  return {
    list: { observedFrom, coverage: coverageFor([]), ...sourcesOf(allSources), data: { stocks: listRows } },
    details,
    stats: { stocks: listRows.length, pairs, poolsRefreshed: poolMap.size, requests, ohlcvCalls },
  }
}

/**
 * One fast-loop run: build everything first, then publish the details and finally the list. A
 * build that throws publishes nothing (`refresh.failed`); no membership yet is `refresh.waiting`.
 * A valid empty result (membership computed, no memecoin pairs) is published (`refresh.empty`).
 */
export async function refreshStonks(deps: StonksDeps): Promise<void> {
  const log = deps.log ?? silentLogger
  const started = Date.now()
  let built: BuiltStonks | null
  try {
    built = await buildStonks(deps)
  } catch (error) {
    log.error('refresh.failed', { snapshot: STONKS_SNAPSHOT, error: errorMessage(error), durationMs: Date.now() - started })
    throw error
  }
  if (!built) {
    log.info('refresh.waiting', { snapshot: STONKS_SNAPSHOT, reason: 'pairing membership not computed yet' })
    return
  }
  const cadence = deps.refreshIntervalMs ? { refreshIntervalMs: deps.refreshIntervalMs } : {}
  let published = 0
  for (const [slug, snapshot] of built.details) {
    if ((await deps.publisher.publish(stonkSnapshotName(slug), { ...snapshot, ...cadence })).status === 'published') published += 1
  }
  const result = await deps.publisher.publish(STONKS_SNAPSHOT, { ...built.list, ...cadence })
  const fields = {
    snapshot: STONKS_SNAPSHOT,
    status: result.status,
    snapshotId: result.snapshotId,
    stocks: built.stats.stocks,
    pairs: built.stats.pairs,
    detailsPublished: published,
    requests: built.stats.requests,
    ohlcvCalls: built.stats.ohlcvCalls,
    notes: built.list.coverage.notes.length,
    durationMs: Date.now() - started,
  }
  if (built.stats.stocks === 0) log.info('refresh.empty', fields)
  else log.info('refresh.ok', fields)
}
