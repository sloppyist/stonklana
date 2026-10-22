import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { errorMessage, type Logger, silentLogger } from '../log.ts'
import type { GeckoTerminalClient, PoolStats } from '../upstream/geckoterminal.ts'

/** A pool that trades two or more supported wrappers; its volume is inside each token's volume. */
export type SharedPool = {
  address: string
  /** Distinct supported wrapper mints in the pool (base and/or quote). Always >= 2. */
  mints: string[]
  /** Volume as of the last time the pool was read (discovery or the build's refresh). */
  volume24hUsd: number | null
}

export type SharedPoolState = {
  discoveredAt: string | null
  /** Wrappers with 24h volume > 0 (the only ones that can carry a double-counted pool). */
  wrappersEligible: number
  /** Eligible wrappers whose pools were actually scanned before the call budget ran out. */
  wrappersScanned: number
  pools: SharedPool[]
}

export const emptySharedPoolState = (): SharedPoolState => ({
  discoveredAt: null,
  wrappersEligible: 0,
  wrappersScanned: 0,
  pools: [],
})

/** In-memory with optional file persistence so a restart does not lose the last discovery. */
export class SharedPoolStore {
  private state: SharedPoolState = emptySharedPoolState()
  constructor(private readonly file: string | null = null) {}

  get(): SharedPoolState {
    return this.state
  }

  async load(): Promise<void> {
    if (!this.file) return
    try {
      this.state = JSON.parse(await readFile(this.file, 'utf8')) as SharedPoolState
    } catch {
      /* no cache yet */
    }
  }

  async set(state: SharedPoolState): Promise<void> {
    this.state = state
    if (!this.file) return
    await mkdir(dirname(this.file), { recursive: true })
    const temp = `${this.file}.tmp`
    await writeFile(temp, JSON.stringify(state))
    await rename(temp, this.file)
  }
}

/** Pools whose base and quote are two different supported wrappers. Keyed by address (pages overlap under live updates). */
export function findSharedPools(pools: Iterable<PoolStats>, supportedMints: ReadonlySet<string>): SharedPool[] {
  const byAddress = new Map<string, SharedPool>()
  for (const pool of pools) {
    const mints = [...new Set([pool.baseMint, pool.quoteMint].filter((m): m is string => !!m && supportedMints.has(m)))]
    if (mints.length < 2) continue
    byAddress.set(pool.address, { address: pool.address, mints: mints.sort(), volume24hUsd: pool.volume24hUsd })
  }
  return [...byAddress.values()].sort((a, b) => a.address.localeCompare(b.address))
}

export type DiscoveryOptions = {
  gt: GeckoTerminalClient
  mints: string[]
  /** Pages (20 pools each, biggest first) to read per wrapper. */
  pagesPerWrapper: number
  /** Hard cap on pool-list requests per run, so a run's cost is bounded. */
  maxCalls: number
  store: SharedPoolStore
  now?: () => Date
  log?: Logger
}

/**
 * The slow job (D3 step 5): find pools that trade two supported wrappers so the fast build can
 * count their volume once. Only wrappers with 24h volume are scanned, biggest first. A wrapper
 * not reached within `maxCalls` is reported through `wrappersScanned < wrappersEligible`; the
 * Tokenized Stocks build then discloses that in `coverage.notes`.
 */
export async function discoverSharedPools(options: DiscoveryOptions): Promise<SharedPoolState> {
  const log = options.log ?? silentLogger
  const now = options.now ?? (() => new Date())
  const supported = new Set(options.mints)
  const tokens = await options.gt.tokensMulti(options.mints)
  const eligible = tokens
    .filter((t) => supported.has(t.mint) && (t.volume24hUsd ?? 0) > 0)
    .sort((a, b) => (b.volume24hUsd ?? 0) - (a.volume24hUsd ?? 0) || a.mint.localeCompare(b.mint))

  const seen = new Map<string, PoolStats>()
  let calls = 0
  let scanned = 0
  outer: for (const token of eligible) {
    for (let page = 1; page <= options.pagesPerWrapper; page += 1) {
      if (calls >= options.maxCalls) break outer
      calls += 1
      let pools: PoolStats[]
      try {
        pools = await options.gt.tokenPools(token.mint, page)
      } catch (error) {
        log.warn('discovery.pool_page_failed', { mint: token.mint, page, error: errorMessage(error) })
        continue outer // this wrapper stays "not scanned"
      }
      for (const pool of pools) seen.set(pool.address, pool)
      if (pools.length < 20) break
    }
    scanned += 1
  }
  const state: SharedPoolState = {
    discoveredAt: now().toISOString(),
    wrappersEligible: eligible.length,
    wrappersScanned: scanned,
    pools: findSharedPools(seen.values(), supported),
  }
  await options.store.set(state)
  log.info('discovery.done', {
    eligible: eligible.length,
    scanned,
    sharedPools: state.pools.length,
    calls: calls + Math.ceil(options.mints.length / 30),
  })
  return state
}
