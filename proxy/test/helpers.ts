import { mkdtemp, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseMintMap, type MintMap } from '../src/mint-map.ts'
import { parseCoinMarkets, type CoinGeckoClient } from '../src/upstream/coingecko.ts'
import { parsePools, parseTokens, type GeckoTerminalClient } from '../src/upstream/geckoterminal.ts'
import { SharedPoolStore } from '../src/jobs/shared-pools.ts'
import type { TokenizedStocksDeps } from '../src/jobs/tokenized-stocks.ts'
import { memoryLogger } from '../src/log.ts'
import { Publisher } from '../src/publish.ts'
import { noUnderlyingFeed } from '../src/underlying.ts'

export const FIXTURES = new URL('./fixtures/', import.meta.url)

export async function fixture<T = unknown>(name: string): Promise<T> {
  return JSON.parse(await readFile(new URL(name, FIXTURES), 'utf8')) as T
}

/** Fixed clock: half an hour after the recorded CoinGecko observations (05:29:55 UTC). */
export const NOW = new Date('2026-10-22T06:00:00.000Z')

export const NVDAX = 'Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh'
export const TSLAX = 'XsDoVfqeBukxuZHWhdvWHBhgEHjGNst4MLodqsJHzoB'
export const SHARED_POOL = '8is7SBzMYLUTUtVU5H4QEPkgeQP7WaM7rQ6QPxXTa4PB'

export async function testMap(): Promise<MintMap> {
  return parseMintMap(await fixture('mint-map.json'))
}

/** Fake upstream clients replaying the recorded responses, with call counters and overridable failures. */
export async function fakeUpstreams() {
  const markets = parseCoinMarkets(await fixture('cg-markets.json'))
  const tokens = parseTokens(await fixture('gt-tokens-multi.json'))
  const pools = parsePools(await fixture('gt-pools-multi.json'))
  const calls = { coinsMarkets: 0, tokensMulti: 0, poolsMulti: 0 }
  const state = { marketsError: null as Error | null, gtError: null as Error | null, poolsError: null as Error | null }
  const coingecko: CoinGeckoClient = {
    async coinsMarkets(ids) {
      calls.coinsMarkets += 1
      if (state.marketsError) throw state.marketsError
      return markets.filter((m) => ids.includes(m.id))
    },
    async categoryMarkets() {
      return []
    },
  }
  const geckoTerminal: GeckoTerminalClient = {
    async tokensMulti(mints) {
      calls.tokensMulti += 1
      if (state.gtError) throw state.gtError
      return tokens.filter((t) => mints.includes(t.mint))
    },
    async tokenPools() {
      return []
    },
    async poolsMulti(addresses) {
      calls.poolsMulti += 1
      if (state.poolsError) throw state.poolsError
      return pools.filter((p) => addresses.includes(p.address))
    },
    async poolHourlyOhlcv() {
      return []
    },
  }
  return { markets, tokens, pools, calls, state, coingecko, geckoTerminal }
}

export async function tempDir(): Promise<string> {
  return mkdtemp(join(tmpdir(), 'stonklana-proxy-'))
}

export async function buildDeps(overrides: Partial<TokenizedStocksDeps> = {}) {
  const up = await fakeUpstreams()
  const log = memoryLogger()
  const dir = await tempDir()
  const publisher = new Publisher(dir, log, () => NOW)
  const sharedPools = new SharedPoolStore()
  await sharedPools.set({
    discoveredAt: NOW.toISOString(),
    wrappersEligible: 5,
    wrappersScanned: 5,
    pools: [{ address: SHARED_POOL, mints: [NVDAX, TSLAX].sort(), volume24hUsd: 8000 }],
  })
  const deps = {
    map: await testMap(),
    coingecko: up.coingecko,
    geckoTerminal: up.geckoTerminal,
    underlying: noUnderlyingFeed,
    sharedPools,
    now: () => NOW,
    log,
    publisher,
    ...overrides,
  }
  return { deps, up, log, publisher, dir }
}
