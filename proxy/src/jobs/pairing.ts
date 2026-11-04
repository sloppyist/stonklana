import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { coingeckoUrl, verifyCoinPage } from '../links.ts'
import { errorMessage, silentLogger, type Logger } from '../log.ts'
import { wrapperRows, type MintMap } from '../mint-map.ts'
import type { CoinGeckoClient } from '../upstream/coingecko.ts'
import type { GeckoTerminalClient, PoolStats, TokenStats } from '../upstream/geckoterminal.ts'

/**
 * The slow loop of the pairing job (spec §5.2 / spike D1-D2 fallback): find every memecoin whose
 * largest Solana pool by USD liquidity has a tokenized-stock wrapper on either side, and persist
 * the membership (coin -> stock, winning pool) for the fast loop to refresh.
 */

export type PairingConfig = {
  /** A candidate needs a wrapper pool with at least this much liquidity (spec §5.2 eligibility floor). */
  minLiquidityUsd: number
  /** Scan only the N most liquid wrappers; 0 = all. Keyless runs use a small N (see proxy/README.md). */
  wrapperLimit: number
  /** Pool-list pages per wrapper (20 pools per page; GeckoTerminal keyless stops at 10). */
  discoveryPages: number
  /** Pool-list pages per candidate for the competing-pool lookup (cap 10). */
  verifyPages: number
  /** Parallel competing-pool lookups (the HTTP client still spaces request starts). */
  concurrency: number
  /** Pages (250 coins each) read from each CoinGecko meme category. */
  categoryPages: number
  /** Reserve-outlier guard: a pool with at least this much reserve ... */
  outlierMinReserveUsd: number
  /** ... and 24h volume below reserve * this ratio is implausible and ignored. */
  outlierMaxTurnover: number
}

export const defaultPairingConfig: PairingConfig = {
  minLiquidityUsd: 5_000,
  wrapperLimit: 0,
  discoveryPages: 10,
  verifyPages: 10,
  concurrency: 1,
  categoryPages: 10,
  outlierMinReserveUsd: 100_000,
  outlierMaxTurnover: 1e-4,
}

/** GeckoTerminal's per-listing page size, and the page after which keyless/non-Analyst access stops. */
export const POOL_PAGE_SIZE = 20
export const POOL_PAGE_CAP = 10

export const MEME_CATEGORIES = ['meme-token', 'solana-meme-coins'] as const

/**
 * Canonical mints that are never memecoins: matched on MINT, never symbol (spike D2: 32 lookalike
 * "USDC" tokens exist). Best effort; CoinGecko-listed assets outside the meme categories are also
 * excluded by the classification rule, which catches most of what is missing here.
 */
export const CANONICAL_DENYLIST: Readonly<Record<string, string>> = {
  So11111111111111111111111111111111111111112: 'wSOL',
  EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v: 'USDC',
  Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB: 'USDT',
  '2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo': 'PYUSD',
  USDSwr9ApdHk5bvJKMjzff41FfuX8bSxdKcR81vTwcA: 'USDS',
  '2u1tszSeqZ3qBWF3uNGPFc8TzMk2tdiwknnRMWGWjGWH': 'USDG',
  USD1ttGY1N17NEEHLmELoaybftRBUSErhqYiQzvEmuB: 'USD1',
  HzwqbKZw8HxMN6bF2yFZNrht3c2iXXzpKcFu7uBEDKtr: 'EURC',
  mSoLzYCxHdYgdzU16g5QSh3i5K3z3KZK7ytfqcJm7So: 'mSOL',
  J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn: 'JitoSOL',
  bSo13r4TkiE4KumL71LsHTPpL2euBYLFx6h9HP3piy1: 'bSOL',
  jupSoLaHXQiZZTSfEWMTRRgpnyFm8f6sZdosWBjx93v: 'JupSOL',
  '5oVNBeEEQvYi1cX3ir8Dx5n1P7pdxydbGF2X4TxVusJm': 'INF',
  '3NZ9JMVBmGAqocybic2c7LQCJScmgsAZ6vQqTDzcqmJh': 'WBTC',
  cbbtcf3aa214zXHbiAZQwf4122FBYbraNdFqgw4iMij: 'cbBTC',
  '7vfCXTUXx5WJV5JADk17DUJ4ksgau7utNKj4b963voxs': 'WETH',
  '27G8MtK7VtTcCHkpASjSDdkWWYfoqT6ggEuKidVJidD4': 'JLP',
  '6DNSN2BJsaPFdFFc1zP37kkeNe4Usc1Sqkzr9C9vPWcU': 'tBTC',
}

/**
 * Symbols a memecoin cannot use: canonical assets are identified by mint, so a token carrying one
 * of these symbols on any OTHER mint is an impersonator (spike D2: 32 lookalike "USDC" tokens) and
 * is excluded, not paired. Case-insensitive; the denylist's own symbols plus SOL / WSOL.
 */
export const IMPERSONATED_SYMBOLS: ReadonlySet<string> = new Set(
  [...Object.values(CANONICAL_DENYLIST), 'SOL', 'WSOL'].map((symbol) => symbol.toLowerCase()),
)

export function impersonatesCanonical(mint: string, symbol: string | null): boolean {
  return symbol !== null && !(mint in CANONICAL_DENYLIST) && IMPERSONATED_SYMBOLS.has(symbol.trim().toLowerCase())
}

/** A pool with a huge reserve and next to no volume: reserve figures like that are artefacts, not liquidity. */
export function isSuspectPool(pool: Pick<PoolStats, 'reserveUsd' | 'volume24hUsd'>, cfg: PairingConfig): boolean {
  if (pool.reserveUsd === null || pool.volume24hUsd === null) return false
  return pool.reserveUsd >= cfg.outlierMinReserveUsd && pool.volume24hUsd < pool.reserveUsd * cfg.outlierMaxTurnover
}

// --- pure steps -----------------------------------------------------------------------------

export type Candidate = { mint: string; bestWrapperReserveUsd: number }

export type DiscoveryResult = {
  candidates: Candidate[]
  counterparties: number
  belowFloor: number
  denylisted: number
  wrapperVsWrapperPools: number
  outlierPools: number
}

/**
 * Step 3: counterparties of wrapper pools (wrapper on EITHER side), minus wrapper-versus-wrapper
 * pools, denylisted mints and outlier pools; kept only when the best wrapper pool meets the floor.
 */
export function findCandidates(pools: Iterable<PoolStats>, wrapperMints: ReadonlySet<string>, cfg: PairingConfig): DiscoveryResult {
  const best = new Map<string, number>()
  const seenCounterparty = new Set<string>()
  let denylisted = 0
  let wrapperVsWrapperPools = 0
  let outlierPools = 0
  const seenPools = new Set<string>()
  for (const pool of pools) {
    if (seenPools.has(pool.address)) continue
    seenPools.add(pool.address)
    const baseIsWrapper = pool.baseMint !== null && wrapperMints.has(pool.baseMint)
    const quoteIsWrapper = pool.quoteMint !== null && wrapperMints.has(pool.quoteMint)
    if (baseIsWrapper && quoteIsWrapper) {
      wrapperVsWrapperPools += 1
      continue
    }
    if (!baseIsWrapper && !quoteIsWrapper) continue
    const other = baseIsWrapper ? pool.quoteMint : pool.baseMint
    if (other === null) continue
    if (isSuspectPool(pool, cfg)) {
      outlierPools += 1
      continue
    }
    if (other in CANONICAL_DENYLIST) {
      if (!seenCounterparty.has(other)) denylisted += 1
      seenCounterparty.add(other)
      continue
    }
    seenCounterparty.add(other)
    if (pool.reserveUsd !== null && pool.reserveUsd > (best.get(other) ?? -1)) best.set(other, pool.reserveUsd)
    else if (!best.has(other)) best.set(other, -1)
  }
  const candidates: Candidate[] = []
  let belowFloor = 0
  for (const [mint, reserve] of best) {
    if (reserve >= cfg.minLiquidityUsd) candidates.push({ mint, bestWrapperReserveUsd: reserve })
    else belowFloor += 1
  }
  candidates.sort((a, b) => b.bestWrapperReserveUsd - a.bestWrapperReserveUsd || a.mint.localeCompare(b.mint))
  return { candidates, counterparties: seenCounterparty.size, belowFloor, denylisted, wrapperVsWrapperPools, outlierPools }
}

export type Judgement =
  | { status: 'qualified'; winner: PoolStats; wrapperMint: string; candidateSide: 'base' | 'quote' }
  | { status: 'lost'; winner: PoolStats }
  /** The largest-pool test cannot be settled (listing incomplete or empty): excluded, counted, disclosed. */
  | { status: 'unverified'; reason: 'incomplete-coverage' | 'no-usable-pools' }

/**
 * The §5.2 test. `complete` says the pool listing is known to be whole (it ended on a short page,
 * before the page cap). The largest pool by USD reserve wins; equal reserves go to the lowest pool
 * address. Outlier pools and pools without a reserve figure are ignored. The candidate qualifies
 * iff the winner's other side is a supported wrapper (wrapper-versus-wrapper cannot arise: the
 * candidate is not a wrapper).
 */
export function judgeCandidate(
  mint: string,
  pools: readonly PoolStats[],
  complete: boolean,
  wrapperMints: ReadonlySet<string>,
  cfg: PairingConfig,
): Judgement {
  if (!complete) return { status: 'unverified', reason: 'incomplete-coverage' }
  const usable = new Map<string, PoolStats>()
  for (const pool of pools) {
    if (pool.reserveUsd === null || isSuspectPool(pool, cfg)) continue
    if (pool.baseMint !== mint && pool.quoteMint !== mint) continue
    usable.set(pool.address, pool)
  }
  let winner: PoolStats | null = null
  for (const pool of usable.values()) {
    if (
      winner === null ||
      (pool.reserveUsd as number) > (winner.reserveUsd as number) ||
      (pool.reserveUsd === winner.reserveUsd && pool.address < winner.address)
    ) {
      winner = pool
    }
  }
  if (winner === null) return { status: 'unverified', reason: 'no-usable-pools' }
  const candidateSide = winner.baseMint === mint ? 'base' : 'quote'
  const other = candidateSide === 'base' ? winner.quoteMint : winner.baseMint
  if (other !== null && wrapperMints.has(other)) return { status: 'qualified', winner, wrapperMint: other, candidateSide }
  return { status: 'lost', winner }
}

// --- persisted state ------------------------------------------------------------------------

export type MembershipEntry = {
  mint: string
  symbol: string
  name: string
  logoUrl: string | null
  /** Verified CoinGecko page, or null (most memes have no CoinGecko listing). */
  coingeckoUrl: string | null
  /** CoinGecko id when GeckoTerminal reports one AND CoinGecko's own category row confirmed it. */
  coingeckoId: string | null
  stockSlug: string
  wrapperMint: string
  poolAddress: string
  candidateSide: 'base' | 'quote'
  /** Winning pool's liquidity when the largest-pool test ran. */
  verifiedReserveUsd: number
  verifiedAt: string
}

export type MembershipState = {
  computedAt: string | null
  durationMs: number
  requests: { geckoterminal: number; coingecko: number }
  wrappers: {
    universe: number
    /** Wrappers with Solana liquidity (the scan population). */
    eligible: number
    limit: number
    scanned: number
    /** Scanned wrappers that filled GeckoTerminal's page cap, so pools beyond it were not seen. */
    truncated: string[]
    failed: string[]
    /** Mints of the wrappers whose pools were actually read (so a stock with none scanned is "unknown", not "zero"). */
    scannedMints: string[]
  }
  candidates: {
    counterparties: number
    floorUsd: number
    aboveFloor: number
    denylisted: number
    outlierPoolsIgnored: number
    classifiedOut: number
    /** Counterparties excluded for carrying a canonical asset's symbol on a different mint. */
    impersonators: number
    noTokenRecord: number
    verified: number
    lostLargestPool: number
    unverified: number
    qualified: number
  }
  classification: { categoriesAvailable: boolean; categoriesTruncated: boolean; coingeckoDisabled?: boolean }
  /** Solana reserve per mapped wrapper mint (USD): ranks the "most liquid wrapper" for pricing. */
  wrapperReserves: Record<string, number>
  /** CoinGecko meme-category ids -> web slug, cached to avoid re-reading ~25 pages every run. */
  memeCategoryCache: { fetchedAt: string; truncated: boolean; ids: Record<string, string | null> } | null
  entries: MembershipEntry[]
}

export const emptyMembershipState = (): MembershipState => ({
  computedAt: null,
  durationMs: 0,
  requests: { geckoterminal: 0, coingecko: 0 },
  wrappers: { universe: 0, eligible: 0, limit: 0, scanned: 0, truncated: [], failed: [], scannedMints: [] },
  candidates: {
    counterparties: 0,
    floorUsd: 0,
    aboveFloor: 0,
    denylisted: 0,
    outlierPoolsIgnored: 0,
    classifiedOut: 0,
    impersonators: 0,
    noTokenRecord: 0,
    verified: 0,
    lostLargestPool: 0,
    unverified: 0,
    qualified: 0,
  },
  classification: { categoriesAvailable: false, categoriesTruncated: false },
  wrapperReserves: {},
  memeCategoryCache: null,
  entries: [],
})

export class MembershipStore {
  private state: MembershipState = emptyMembershipState()
  constructor(private readonly file: string | null = null) {}

  get(): MembershipState {
    return this.state
  }

  async load(): Promise<void> {
    if (!this.file) return
    try {
      this.state = { ...emptyMembershipState(), ...(JSON.parse(await readFile(this.file, 'utf8')) as MembershipState) }
    } catch {
      /* no cache yet */
    }
  }

  async set(state: MembershipState): Promise<void> {
    this.state = state
    if (!this.file) return
    await mkdir(dirname(this.file), { recursive: true })
    const temp = `${this.file}.tmp`
    await writeFile(temp, JSON.stringify(state))
    await rename(temp, this.file)
  }
}

// --- the slow loop --------------------------------------------------------------------------

export type MembershipDeps = {
  map: MintMap
  gt: GeckoTerminalClient
  /** `null` when CoinGecko is not an enabled data source: no meme-category classification is possible. */
  coingecko: CoinGeckoClient | null
  store: MembershipStore
  config?: Partial<PairingConfig>
  now?: () => Date
  log?: Logger
  /** Reuse the meme-category cache if younger than this. */
  categoryMaxAgeMs?: number
}

async function mapConcurrent<T, R>(items: readonly T[], concurrency: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length)
  let next = 0
  const worker = async () => {
    while (next < items.length) {
      const i = next
      next += 1
      out[i] = await fn(items[i] as T)
    }
  }
  await Promise.all(Array.from({ length: Math.max(1, Math.min(concurrency, items.length)) }, worker))
  return out
}

/** All pages of one token's pool listing. `complete` is false when the listing ended at the page cap or a page failed. */
async function listAllPools(
  gt: GeckoTerminalClient,
  mint: string,
  maxPages: number,
  count: () => void,
): Promise<{ pools: PoolStats[]; complete: boolean; failed: boolean }> {
  const pools: PoolStats[] = []
  const cap = Math.min(maxPages, POOL_PAGE_CAP)
  for (let page = 1; page <= cap; page += 1) {
    count()
    let batch: PoolStats[]
    try {
      batch = await gt.tokenPools(mint, page)
    } catch {
      return { pools, complete: false, failed: true }
    }
    pools.push(...batch)
    if (batch.length < POOL_PAGE_SIZE) return { pools, complete: true, failed: false }
  }
  return { pools, complete: false, failed: false } // filled every page we may read: more may exist
}

async function loadMemeCategories(
  coingecko: CoinGeckoClient,
  pagesPerCategory: number,
  count: () => void,
): Promise<{ ids: Record<string, string | null>; truncated: boolean }> {
  const ids: Record<string, string | null> = {}
  let truncated = false
  for (const category of MEME_CATEGORIES) {
    for (let page = 1; page <= pagesPerCategory; page += 1) {
      count()
      const rows = await coingecko.categoryMarkets(category, page)
      for (const row of rows) ids[row.id] = row.webSlug
      if (rows.length < 250) break
      if (page === pagesPerCategory) truncated = true
    }
  }
  return { ids, truncated }
}

/**
 * Discovery + classification + competing-pool verification (spike D2 steps 2-7). Throws when it
 * cannot produce a trustworthy membership (nothing scanned, no token data): the previous
 * membership then stays in force. Partial shortfalls are recorded in the state and disclosed.
 */
export async function runMembership(deps: MembershipDeps): Promise<MembershipState> {
  const log = deps.log ?? silentLogger
  const now = deps.now ?? (() => new Date())
  const cfg: PairingConfig = { ...defaultPairingConfig, ...deps.config }
  const startedMs = now().getTime()
  const requests = { geckoterminal: 0, coingecko: 0 }
  const countGt = () => {
    requests.geckoterminal += 1
  }
  const countCg = () => {
    requests.coingecko += 1
  }

  const rows = wrapperRows(deps.map)
  const wrapperMints = new Set(rows.map((r) => r.wrapper.mint))
  const stockByWrapper = new Map(rows.map((r) => [r.wrapper.mint, r.stock.slug]))
  const symbolByWrapper = new Map(rows.map((r) => [r.wrapper.mint, r.wrapper.symbol]))

  // 1. Which wrappers have Solana liquidity at all, most liquid first.
  const allMints = [...wrapperMints]
  for (let i = 0; i < allMints.length; i += 30) countGt()
  const wrapperTokens = await deps.gt.tokensMulti(allMints)
  const wrapperReserves: Record<string, number> = {}
  for (const t of wrapperTokens) if (wrapperMints.has(t.mint) && (t.reserveUsd ?? 0) > 0) wrapperReserves[t.mint] = t.reserveUsd as number
  const eligible = Object.keys(wrapperReserves).sort((a, b) => (wrapperReserves[b] as number) - (wrapperReserves[a] as number) || a.localeCompare(b))
  const toScan = cfg.wrapperLimit > 0 ? eligible.slice(0, cfg.wrapperLimit) : eligible

  // 2. Discover pools of each scanned wrapper, with pagination.
  const discovered = new Map<string, PoolStats>()
  const truncated: string[] = []
  const failed: string[] = []
  const scannedMints: string[] = []
  let scanned = 0
  for (const mint of toScan) {
    const listing = await listAllPools(deps.gt, mint, cfg.discoveryPages, countGt)
    for (const pool of listing.pools) discovered.set(pool.address, pool)
    if (listing.failed) {
      failed.push(symbolByWrapper.get(mint) ?? mint)
      log.warn('membership.wrapper_scan_failed', { wrapper: symbolByWrapper.get(mint), pools: listing.pools.length })
      continue
    }
    scanned += 1
    scannedMints.push(mint)
    if (!listing.complete) truncated.push(symbolByWrapper.get(mint) ?? mint)
    log.info('membership.wrapper_scanned', { wrapper: symbolByWrapper.get(mint), pools: listing.pools.length, complete: listing.complete })
  }
  if (toScan.length > 0 && scanned === 0) throw new Error('membership: no wrapper could be scanned')

  // 3. Candidates.
  const found = findCandidates(discovered.values(), wrapperMints, cfg)

  // 4. Token metadata + classification.
  const tokenByMint = new Map<string, TokenStats>()
  const candidateMints = found.candidates.map((c) => c.mint)
  for (let i = 0; i < candidateMints.length; i += 30) countGt()
  if (candidateMints.length > 0) for (const t of await deps.gt.tokensMulti(candidateMints)) tokenByMint.set(t.mint, t)

  const needsCategories = deps.coingecko !== null && found.candidates.some((c) => tokenByMint.get(c.mint)?.coingeckoCoinId)
  let memeIds: Record<string, string | null> | null = null
  let categoriesTruncated = false
  let categoryCache = deps.store.get().memeCategoryCache
  if (needsCategories) {
    const maxAge = deps.categoryMaxAgeMs ?? 24 * 3_600_000
    if (categoryCache && now().getTime() - Date.parse(categoryCache.fetchedAt) <= maxAge) {
      memeIds = categoryCache.ids
      categoriesTruncated = categoryCache.truncated
    } else {
      try {
        const loaded = await loadMemeCategories(deps.coingecko as CoinGeckoClient, cfg.categoryPages, countCg)
        memeIds = loaded.ids
        categoriesTruncated = loaded.truncated
        categoryCache = { fetchedAt: now().toISOString(), truncated: loaded.truncated, ids: loaded.ids }
      } catch (error) {
        log.warn('membership.categories_failed', { error: errorMessage(error) })
        memeIds = categoryCache?.ids ?? null // an old list beats none
        categoriesTruncated = categoryCache?.truncated ?? false
      }
    }
  }

  let classifiedOut = 0
  let impersonators = 0
  let noTokenRecord = 0
  const toVerify: Candidate[] = []
  for (const candidate of found.candidates) {
    const token = tokenByMint.get(candidate.mint)
    if (!token) {
      noTokenRecord += 1
      continue
    }
    if (impersonatesCanonical(candidate.mint, token.symbol)) {
      impersonators += 1
      continue
    }
    // Rule 3: no CoinGecko id, or the id is in a meme category. If the category list is unavailable
    // every CoinGecko-listed token is treated as an established asset (conservative).
    if (token.coingeckoCoinId && !(memeIds && token.coingeckoCoinId in memeIds)) {
      classifiedOut += 1
      continue
    }
    toVerify.push(candidate)
  }

  // 5-6. Competing pools across the chain, then the largest-pool test; each mint at most once.
  const verifiedAt = now().toISOString()
  let verifiedSoFar = 0
  const results = await mapConcurrent(toVerify, cfg.concurrency, async (candidate) => {
    verifiedSoFar += 1
    if (verifiedSoFar % 10 === 0) log.info('membership.verifying', { done: verifiedSoFar, of: toVerify.length })
    const listing = await listAllPools(deps.gt, candidate.mint, cfg.verifyPages, countGt)
    const complete = listing.complete && !listing.failed
    return {
      candidate,
      judgement: judgeCandidate(candidate.mint, listing.pools, complete, wrapperMints, cfg),
      outliers: listing.pools.filter((p) => isSuspectPool(p, cfg)).length,
    }
  })

  const entries = new Map<string, MembershipEntry>()
  let lost = 0
  let unverified = 0
  let outlierPools = found.outlierPools
  for (const { candidate, judgement, outliers } of results) {
    outlierPools += outliers
    if (judgement.status === 'unverified') unverified += 1
    else if (judgement.status === 'lost') lost += 1
    else {
      const token = tokenByMint.get(candidate.mint) as TokenStats
      const stockSlug = stockByWrapper.get(judgement.wrapperMint)
      if (!stockSlug) continue
      const confirmedId = token.coingeckoCoinId && memeIds && token.coingeckoCoinId in memeIds ? token.coingeckoCoinId : null
      const page = confirmedId
        ? verifyCoinPage({ mapId: confirmedId, apiId: confirmedId, apiWebSlug: memeIds?.[confirmedId] ?? null, gtCoinId: token.coingeckoCoinId })
        : null
      const existing = entries.get(candidate.mint)
      if (existing && existing.poolAddress < judgement.winner.address) continue // single assignment, ties by address
      entries.set(candidate.mint, {
        mint: candidate.mint,
        symbol: token.symbol ?? candidate.mint.slice(0, 4),
        name: token.name ?? token.symbol ?? candidate.mint.slice(0, 4),
        logoUrl: token.imageUrl,
        coingeckoUrl: page ? coingeckoUrl(page) : null,
        coingeckoId: confirmedId,
        stockSlug,
        wrapperMint: judgement.wrapperMint,
        poolAddress: judgement.winner.address,
        candidateSide: judgement.candidateSide,
        verifiedReserveUsd: judgement.winner.reserveUsd as number,
        verifiedAt,
      })
    }
  }
  const finishedAt = now()
  const state: MembershipState = {
    computedAt: finishedAt.toISOString(),
    durationMs: finishedAt.getTime() - startedMs,
    requests,
    wrappers: { universe: rows.length, eligible: eligible.length, limit: cfg.wrapperLimit, scanned, truncated, failed, scannedMints },
    candidates: {
      counterparties: found.counterparties,
      floorUsd: cfg.minLiquidityUsd,
      aboveFloor: found.candidates.length,
      denylisted: found.denylisted,
      outlierPoolsIgnored: outlierPools,
      classifiedOut,
      impersonators,
      noTokenRecord,
      verified: toVerify.length - unverified,
      lostLargestPool: lost,
      unverified,
      qualified: entries.size,
    },
    classification: {
      categoriesAvailable: needsCategories ? memeIds !== null : true,
      categoriesTruncated,
      ...(deps.coingecko === null ? { coingeckoDisabled: true } : {}),
    },
    wrapperReserves,
    memeCategoryCache: categoryCache,
    entries: [...entries.values()].sort((a, b) => a.mint.localeCompare(b.mint)),
  }
  await deps.store.set(state)
  log.info('membership.done', {
    wrappersEligible: eligible.length,
    wrappersScanned: scanned,
    truncated: truncated.length,
    candidates: found.candidates.length,
    verified: state.candidates.verified,
    qualified: state.candidates.qualified,
    lost,
    unverified,
    classifiedOut,
    impersonators,
    requests,
    durationMs: state.durationMs,
  })
  return state
}
