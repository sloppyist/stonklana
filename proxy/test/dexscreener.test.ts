import { describe, expect, it } from 'vitest'
import { parseEnvelope, parseTokenizedStocksPayload } from '../../app/features/snapshot/parse.ts'
import { loadConfig, parseDataSources } from '../src/config.ts'
import { emptyMembershipState, MembershipStore, type MembershipEntry } from '../src/jobs/pairing.ts'
import { HistoryStore } from '../src/jobs/pairing-history.ts'
import { buildStonks } from '../src/jobs/stonks.ts'
import { buildTokenizedStocks, refreshTokenizedStocks } from '../src/jobs/tokenized-stocks.ts'
import { memoryLogger } from '../src/log.ts'
import { Publisher } from '../src/publish.ts'
import {
  createDexScreenerClient,
  createDexScreenerMarket,
  createMergedMarket,
  parsePairs,
  tokenStatsFromPairs,
  type DexScreenerClient,
  type DsPair,
} from '../src/upstream/dexscreener.ts'
import { createHttpClient } from '../src/upstream/http.ts'
import type { PoolStats } from '../src/upstream/geckoterminal.ts'
import { buildDeps, fixture, NOW, tempDir, TSLAX } from './helpers.ts'
import { addr, FakeGt, MINTS, pairingMap, pool, token } from './pairing-helpers.ts'

const TSLA_USDC_POOL = '8aDaBQkTrS6HVMjyc6EZebgdiaXhLYGriDWKWWp1NpFF'
const AAPLX = 'XsbEhLAtcf6HdfpFZ5xEMdqW8nfAvcsP5bdudRLJzJp'
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })

/** A DexScreener client replaying the recorded responses (see test/fixtures/ds-*.json). */
async function fakeDs() {
  const tokens = parsePairs(await fixture('ds-tokens-v1.json'), 'tokens')
  const tslaPairs = parsePairs(await fixture('ds-token-pairs-TSLAx.json'), 'token-pairs')
  const pairs = parsePairs(await fixture('ds-pairs.json'), 'pairs')
  const search = parsePairs(await fixture('ds-search-pump-TSLAx.json'), 'search')
  const calls = { tokens: 0, tokenPairs: 0, pairs: 0, search: 0 }
  const state = { fail: false }
  const guard = () => {
    if (state.fail) throw new Error('dexscreener down')
  }
  const client: DexScreenerClient = {
    async tokens(mints) {
      calls.tokens += 1
      guard()
      return tokens.filter((p) => mints.includes(p.baseMint))
    },
    async tokenPairs(mint) {
      calls.tokenPairs += 1
      guard()
      return mint === TSLAX ? tslaPairs : []
    },
    async pairs(addresses) {
      calls.pairs += 1
      guard()
      return pairs.filter((p) => addresses.includes(p.address))
    },
    async search() {
      calls.search += 1
      guard()
      return search
    },
  }
  return { client, calls, state, tokens, tslaPairs, pairs, search }
}

describe('DexScreener parsing (recorded responses)', () => {
  it('reads pairs into plain numbers, keeps Solana rows only, and tolerates "nothing found"', async () => {
    const { tokens, search } = await fakeDs()
    expect(tokens).toHaveLength(2)
    expect(tokens[0]).toMatchObject({ baseSymbol: 'TSLAx', quoteSymbol: 'USDC', dex: 'raydium' })
    expect(typeof tokens[0]!.priceUsd).toBe('number')
    expect(tokens[0]!.url).toMatch(/^https:\/\/dexscreener\.com\/solana\//)
    expect(search.every((p) => p.quoteMint === TSLAX)).toBe(true)
    expect(parsePairs({ schemaVersion: '1.0.0', pairs: null }, 'x')).toEqual([])
    expect(parsePairs([{ chainId: 'ethereum', pairAddress: 'a', baseToken: { address: 'b' } }], 'x')).toEqual([])
    expect(() => parsePairs({ pairs: 'nope' }, 'x')).toThrow(/not a pair list/)
  })

  it('token stats: single-pair mode withholds volume, aggregate mode sums every pair', async () => {
    const { tokens, tslaPairs } = await fakeDs()
    const single = tokenStatsFromPairs(TSLAX, tokens, false)!
    expect(single).toMatchObject({ source: 'dexscreener', volume24hUsd: null, symbol: 'TSLAx', coingeckoCoinId: null })
    expect(single.priceUsd).toBeGreaterThan(0)
    const total = tokenStatsFromPairs(TSLAX, tslaPairs, true)!
    const expected = tslaPairs.reduce((s, p) => s + (p.volume24hUsd ?? 0), 0)
    expect(total.volume24hUsd).toBeCloseTo(expected, 4)
    expect(total.reserveUsd).toBeCloseTo(tslaPairs.reduce((s, p) => s + (p.liquidityUsd ?? 0), 0), 4)
    expect(tokenStatsFromPairs('Zz'.padEnd(44, 'z'), tokens, true)).toBeNull()
  })

  it('derives a quote-side token price from the pair price', () => {
    const pair: DsPair = {
      address: 'P', dex: null, url: null, baseMint: 'B', baseName: null, baseSymbol: 'B', quoteMint: 'Q', quoteSymbol: 'Q',
      priceUsd: 2, priceNative: 0.01, volume24hUsd: 5, liquidityUsd: 9, change24h: 1, marketCapUsd: null, fdvUsd: null, imageUrl: null,
    }
    expect(tokenStatsFromPairs('Q', [pair], false)?.priceUsd).toBe(200)
  })
})

describe('DexScreener client: URLs and rate-limit spacing', () => {
  it('splits 31 mints into two /tokens/v1 requests of at most 30 and spaces their starts by the minimum interval', async () => {
    let clock = 0
    const sleeps: number[] = []
    const urls: string[] = []
    const http = createHttpClient({
      name: 'dexscreener',
      minIntervalMs: 250,
      now: () => clock,
      sleep: async (ms) => {
        sleeps.push(ms)
        clock += ms
      },
      fetch: (async (u: string) => (urls.push(u), json([]))) as unknown as typeof fetch,
    })
    const ds = createDexScreenerClient(http)
    const letters = 'abcdefghijkmnopqrstuvwxyz' // base58 has no l
    const mints = Array.from({ length: 31 }, (_, i) => addr(`Tk${letters[i % 25]}${letters[Math.floor(i / 25)]}`, 1))
    await ds.tokens(mints)
    await ds.tokenPairs(mints[0]!)
    await ds.search('pump/TSLAx')
    expect(urls[0]).toMatch(/^https:\/\/api\.dexscreener\.com\/tokens\/v1\/solana\/[^/]+$/)
    expect(urls[0]!.split('/').pop()!.split(',')).toHaveLength(30)
    expect(urls[1]!.split('/').pop()!.split(',')).toHaveLength(1)
    expect(urls[2]).toContain('/token-pairs/v1/solana/')
    expect(urls[3]).toBe('https://api.dexscreener.com/latest/dex/search?q=pump%2FTSLAx')
    expect(sleeps).toEqual([250, 250, 250]) // 4 requests, each started >= 250 ms after the last
    await expect(ds.tokens(['not/an address'])).rejects.toThrow(/non-address/)
  })
})

describe('config', () => {
  it('DATA_SOURCES defaults to both, accepts either alone, and rejects anything else', () => {
    expect(loadConfig({}).dataSources).toEqual(['coingecko', 'dexscreener'])
    expect(parseDataSources('dexscreener')).toEqual(['dexscreener'])
    expect(parseDataSources(' CoinGecko ')).toEqual(['coingecko'])
    expect(parseDataSources('dexscreener,coingecko,dexscreener')).toEqual(['coingecko', 'dexscreener'])
    expect(() => parseDataSources('birdeye')).toThrow(/DATA_SOURCES/)
    expect(() => parseDataSources('coingecko,')).toThrow(/DATA_SOURCES/)
  })
  it('DS_MIN_INTERVAL_MS defaults inside the documented 300 requests/minute and validates like the others', () => {
    expect(loadConfig({}).dsMinIntervalMs).toBeGreaterThanOrEqual(200)
    expect(loadConfig({ DS_MIN_INTERVAL_MS: '500' }).dsMinIntervalMs).toBe(500)
    expect(() => loadConfig({ DS_MIN_INTERVAL_MS: 'fast' })).toThrow(/DS_MIN_INTERVAL_MS/)
  })
  it('without CoinGecko the cadence is not limited by its free tier', () => {
    expect(loadConfig({ DATA_SOURCES: 'dexscreener' }).tokenizedIntervalMs).toBe(120_000)
    expect(loadConfig({}).tokenizedIntervalMs).toBe(600_000)
  })
})

describe('merging DexScreener over GeckoTerminal', () => {
  const POOL_A = addr('Pa', 1) // GeckoTerminal has everything
  const POOL_B = addr('Pb', 1) // GeckoTerminal has the pool but no volume
  const memeA = addr('Ma', 1)

  it('keeps GeckoTerminal values, fills gaps from DexScreener, adds pools GeckoTerminal lacks, dedupes by address', async () => {
    const ds = await fakeDs()
    const gt = new FakeGt()
    // POOL_B reuses a DexScreener pair address so DexScreener can fill its missing volume.
    gt.add(pool(POOL_A, memeA, MINTS.NVDAX, 9_000, 700))
    gt.add({ ...pool(TSLA_USDC_POOL, TSLAX, MINTS.USDC, 111, null), volume24hUsd: null })
    const merged = createMergedMarket(gt, ds.client)
    const out = await merged.poolsMulti([POOL_A, TSLA_USDC_POOL, 'CKwJZwm7oj3nu4653N1EpDrqXbXAYXoPFiPeEnLouF8y'])
    const byAddress = new Map(out.map((p) => [p.address, p]))
    expect(out).toHaveLength(3)
    // Untouched: GeckoTerminal whole, so DexScreener was not even asked about it.
    expect(byAddress.get(POOL_A)).toMatchObject({ reserveUsd: 9_000, volume24hUsd: 700 })
    expect(byAddress.get(POOL_A)?.source).toBeUndefined()
    // Gap filled: GeckoTerminal's reserve (111) wins, DexScreener supplies the volume.
    const filled = byAddress.get(TSLA_USDC_POOL)!
    expect(filled.reserveUsd).toBe(111)
    expect(filled.volume24hUsd).toBeGreaterThan(1_000_000)
    expect(filled).toMatchObject({ source: 'mixed', dexscreenerFields: expect.arrayContaining(['volume24hUsd']) })
    expect(filled.dexscreenerUrl).toMatch(/dexscreener\.com/)
    // Missing from GeckoTerminal: wholly DexScreener's.
    expect(byAddress.get('CKwJZwm7oj3nu4653N1EpDrqXbXAYXoPFiPeEnLouF8y')?.source).toBe('dexscreener')
    expect(ds.calls.pairs).toBe(1)
  })

  it('does not call DexScreener when GeckoTerminal has no gaps', async () => {
    const ds = await fakeDs()
    const gt = new FakeGt()
    gt.add(pool(POOL_A, memeA, MINTS.NVDAX, 9_000, 700))
    gt.tokens.set(memeA, token(memeA, { marketCapUsd: 5_000_000 }))
    const merged = createMergedMarket(gt, ds.client)
    await merged.poolsMulti([POOL_A])
    await merged.tokensMulti([memeA])
    expect(ds.calls).toEqual({ tokens: 0, tokenPairs: 0, pairs: 0, search: 0 })
  })

  it('fills a memecoin market cap GeckoTerminal does not have, and flags the row as mixed', async () => {
    const ds = await fakeDs()
    const gt = new FakeGt()
    gt.tokens.set(TSLAX, token(TSLAX, { priceUsd: 380, marketCapUsd: null, volume24hUsd: 5 }))
    const [row] = await createMergedMarket(gt, ds.client).tokensMulti([TSLAX])
    expect(row).toMatchObject({ priceUsd: 380, volume24hUsd: 5, source: 'mixed', dexscreenerFields: expect.arrayContaining(['marketCapUsd']) })
  })

  it('a DexScreener failure never fails the call; a GeckoTerminal failure falls back to DexScreener; both failing throws', async () => {
    const ds = await fakeDs()
    const gt = new FakeGt()
    gt.add(pool(TSLA_USDC_POOL, TSLAX, MINTS.USDC, 111, null))
    const log = memoryLogger()
    const merged = createMergedMarket(gt, ds.client, { log })
    ds.state.fail = true
    const kept = await merged.poolsMulti([TSLA_USDC_POOL])
    expect(kept).toHaveLength(1)
    expect(kept[0]!.source).toBeUndefined()
    expect(log.entries.some((e) => e.event === 'dexscreener.supplement_failed')).toBe(true)
    ds.state.fail = false
    gt.failPoolsMulti = new Error('gt down')
    const fallback = await merged.poolsMulti([TSLA_USDC_POOL])
    expect(fallback[0]).toMatchObject({ address: TSLA_USDC_POOL, source: 'dexscreener' })
    ds.state.fail = true
    await expect(merged.poolsMulti([TSLA_USDC_POOL])).rejects.toThrow('dexscreener down')
  })

  it('pool listings gain DexScreener-only pairs once, and paging stops after the short GeckoTerminal page', async () => {
    const ds = await fakeDs()
    const gt = new FakeGt()
    gt.add(pool(addr('Pg', 1), memeA, TSLAX, 20_000, 10)) // also reported by DexScreener? no: unique to GT
    const merged = createMergedMarket(gt, ds.client, { searchSymbols: new Map([[TSLAX, 'TSLAx']]) })
    const page1 = await merged.tokenPools(TSLAX, 1)
    const addresses = page1.map((p) => p.address)
    expect(new Set(addresses).size).toBe(addresses.length)
    expect(addresses).toContain(addr('Pg', 1))
    expect(addresses.length).toBeGreaterThan(1)
    expect(page1.find((p) => p.address === addr('Pg', 1))?.source).toBeUndefined()
    expect(page1.filter((p) => p.source === 'dexscreener').length).toBe(addresses.length - 1)
    const before = gt.calls.tokenPools
    expect(await merged.tokenPools(TSLAX, 2)).toEqual([])
    expect(gt.calls.tokenPools).toBe(before) // no wasted GeckoTerminal request
  })
})

describe('DexScreener-only mode', () => {
  it('serves the GeckoTerminal interface from DexScreener: pairs, discovery by search, no candles', async () => {
    const ds = await fakeDs()
    const market = createDexScreenerMarket(ds.client, { aggregateMints: new Set([TSLAX]), searchSymbols: new Map([[TSLAX, 'TSLAx']]) })
    const pools = await market.tokenPools(TSLAX, 1)
    const addresses = pools.map((p) => p.address)
    expect(new Set(addresses).size).toBe(addresses.length) // token-pairs and search overlap is deduped
    expect(pools.every((p) => p.source === 'dexscreener')).toBe(true)
    expect(pools.some((p) => p.quoteMint === TSLAX)).toBe(true) // quote-side memecoin pairs found by search
    expect(ds.calls.search).toBe(3)
    expect(await market.tokenPools(TSLAX, 2)).toEqual([])
    expect(await market.poolHourlyOhlcv('p', 'base', 10)).toEqual([])
    const [stats] = await market.tokensMulti([TSLAX])
    expect(stats!.volume24hUsd).toBeGreaterThan(0) // wrappers are aggregated over all their pairs
    const [plain] = await market.tokensMulti([AAPLX])
    expect(plain).toMatchObject({ source: 'dexscreener', volume24hUsd: null })
  })

  it('Tokenized Stocks builds without CoinGecko: DexScreener price and volume, no market cap, honest sources', async () => {
    const ds = await fakeDs()
    const market = createDexScreenerMarket(ds.client, { aggregateMints: new Set([TSLAX]) })
    const { deps, dir } = await buildDeps({ coingecko: null, geckoTerminal: market, dexscreener: true })
    await refreshTokenizedStocks(deps)
    const { readFile } = await import('node:fs/promises')
    const raw = JSON.parse(await readFile(`${dir}/tokenized-stocks.json`, 'utf8')) as { sources?: string[] }
    const env = parseEnvelope(raw, parseTokenizedStocksPayload)
    expect(raw.sources).toEqual(['dexscreener'])
    const tsla = env.data.tokens.find((t) => t.mint === TSLAX) as (typeof env.data.tokens)[number] & { source?: string; dexscreenerUrl?: string }
    const rawTsla = (raw as unknown as { data: { tokens: { mint: string; source?: string; dexscreenerUrl?: string }[] } }).data.tokens.find((t) => t.mint === TSLAX)!
    expect(tsla.price).toBeGreaterThan(0)
    expect(tsla.marketCap).toBeNull()
    expect(tsla.volume24h).toBeGreaterThan(0)
    expect(rawTsla.source).toBe('dexscreener')
    expect(rawTsla.dexscreenerUrl).toMatch(/^https:\/\/dexscreener\.com\//)
    const unlisted = (raw as unknown as { data: { tokens: { mint: string; price: number | null; source?: string }[] } }).data.tokens.filter((t) => t.mint !== TSLAX)
    expect(unlisted.every((t) => t.price === null && t.source === undefined)).toBe(true)
    expect(env.coverage.notes.join(' ')).toMatch(/CoinGecko is not an enabled data source/)
  })

  it('with CoinGecko present DexScreener changes nothing it already supplies, and rescues a CoinGecko outage', async () => {
    const ds = await fakeDs()
    const withCg = await buildDeps({ dexscreener: true })
    const merged = createMergedMarket(withCg.up.geckoTerminal, ds.client, { aggregateMints: new Set([TSLAX]) })
    const plain = await buildTokenizedStocks((await buildDeps()).deps)
    const both = await buildTokenizedStocks({ ...withCg.deps, geckoTerminal: merged })
    const strip = (rows: typeof plain.data.tokens) => rows.map(({ source: _s, dexscreenerUrl: _u, ...r }) => r)
    expect(strip(both.data.tokens).map((r) => [r.mint, r.price, r.marketCap])).toEqual(strip(plain.data.tokens).map((r) => [r.mint, r.price, r.marketCap]))
    expect(both.sources).toEqual(['coingecko'])
    expect(both.data.tokens.every((t) => t.source === undefined || t.source === 'coingecko')).toBe(true)

    withCg.up.state.marketsError = new Error('cg 500')
    await expect(buildTokenizedStocks({ ...withCg.deps, dexscreener: false })).rejects.toThrow('cg 500') // unchanged without DexScreener
    const rescued = await buildTokenizedStocks({ ...withCg.deps, geckoTerminal: createDexScreenerMarket(ds.client, { aggregateMints: new Set([TSLAX]) }) })
    expect(rescued.data.tokens.find((t) => t.mint === TSLAX)?.price).toBeGreaterThan(0)
    expect(rescued.sources).toEqual(['dexscreener'])
    expect(rescued.coverage.notes.join(' ')).toMatch(/CoinGecko unavailable/)
    void NOW
  })
})

describe('Stonks rows record their supplier', () => {
  it('labels each coin coingecko, mixed or dexscreener, links DexScreener only where it supplied data, and lists the sources', async () => {
    const dir = await tempDir()
    const publisher = new Publisher(dir, memoryLogger(), () => NOW)
    const gt = new FakeGt()
    const [m1, m2, m3] = [addr('Mm', 1), addr('Mm', 2), addr('Mm', 3)] as const
    const p1 = addr('Pq', 1)
    const p2 = addr('Pq', 2)
    const p3 = addr('Pq', 3)
    const entry = (mint: string, poolAddress: string): MembershipEntry => ({
      mint, symbol: 'M', name: 'Meme', logoUrl: null, coingeckoUrl: null, coingeckoId: null, stockSlug: 'spacex',
      wrapperMint: MINTS.SPCXX, poolAddress, candidateSide: 'base', verifiedReserveUsd: 20_000, verifiedAt: NOW.toISOString(),
    })
    gt.add(pool(p1, m1, MINTS.SPCXX, 30_000, 9_000))
    gt.add(pool(p2, m2, MINTS.SPCXX, 20_000, 4_000))
    gt.add(pool(p3, m3, MINTS.SPCXX, 10_000, 1_000))
    gt.poolOverrides.set(p2, { source: 'mixed', dexscreenerFields: ['baseChange24h'], dexscreenerUrl: 'https://dexscreener.com/solana/p2' } as Partial<PoolStats>)
    gt.poolOverrides.set(p3, { source: 'dexscreener', dexscreenerUrl: 'https://dexscreener.com/solana/p3' } as Partial<PoolStats>)
    gt.tokens.set(m1, token(m1, { marketCapUsd: 1_000_000 }))
    gt.tokens.set(m2, token(m2, { marketCapUsd: 900_000 }))
    gt.tokens.set(m3, token(m3, { source: 'dexscreener', dexscreenerUrl: 'https://dexscreener.com/solana/p3', marketCapUsd: 800_000 }))
    const membership = new MembershipStore()
    const base = emptyMembershipState()
    await membership.set({
      ...base,
      computedAt: NOW.toISOString(),
      classification: { categoriesAvailable: true, categoriesTruncated: false, coingeckoDisabled: true },
      wrapperReserves: { [MINTS.SPCXX]: 2_000_000 },
      entries: [entry(m1, p1), entry(m2, p2), entry(m3, p3)],
    })
    const built = await buildStonks({ map: pairingMap(), gt, membership, history: new HistoryStore(`${dir}/h.json`), publisher, now: () => NOW })
    const detail = built!.details.get('spacex')!
    const coins = detail.data.coins
    const byPool = new Map(coins.map((c) => [c.coin.slug, c]))
    expect(byPool.get(m1)).toMatchObject({ source: 'coingecko' })
    expect(byPool.get(m1)?.dexscreenerUrl).toBeUndefined()
    expect(byPool.get(m2)).toMatchObject({ source: 'mixed' })
    expect(byPool.get(m3)).toMatchObject({ source: 'dexscreener', dexscreenerUrl: 'https://dexscreener.com/solana/p3' })
    expect(detail.sources).toEqual(['coingecko', 'dexscreener'])
    expect(built!.list.sources).toEqual(['coingecko', 'dexscreener'])
    expect(detail.coverage.notes.join(' ')).toMatch(/CoinGecko is not an enabled data source/)
  })
})
