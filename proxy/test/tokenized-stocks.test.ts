import { describe, expect, it } from 'vitest'
import { parseEnvelope, parseTokenizedStocksPayload } from '../../app/features/snapshot/parse.ts'
import type { TokenizedStocksPayload as AppPayload } from '../../app/features/snapshot/types.ts'
import type { TokenizedStocksPayload } from '../src/contract.ts'
import { buildTokenizedStocks, dedupedVolume, refreshTokenizedStocks } from '../src/jobs/tokenized-stocks.ts'
import { parseMintMap } from '../src/mint-map.ts'
import { createYahooPythFeed } from '../src/underlying.ts'
import { parseMarketHours } from '../src/upstream/pyth.ts'
import { parseYahooChart } from '../src/upstream/yahoo.ts'
import { buildDeps, fixture, NOW, NVDAX, SHARED_POOL, TSLAX } from './helpers.ts'

// The proxy's own copy of the payload type must stay assignable both ways to the app's.
const _toApp = (p: TokenizedStocksPayload): AppPayload => p
const _fromApp = (p: AppPayload): TokenizedStocksPayload => p
void _toApp
void _fromApp

const parseApp = (raw: unknown) => parseEnvelope(raw, parseTokenizedStocksPayload)

async function published(dir: string) {
  const { readFile } = await import('node:fs/promises')
  return JSON.parse(await readFile(`${dir}/tokenized-stocks.json`, 'utf8')) as unknown
}

describe('Tokenized Stocks build over recorded upstream responses', () => {
  it('publishes an envelope the app parser accepts', async () => {
    const { deps, dir } = await buildDeps()
    await refreshTokenizedStocks(deps)
    const env = parseApp(await published(dir))
    expect(env.data.tokens).toHaveLength(9)
    expect(env.snapshotId).toMatch(/^[0-9a-f]{16}$/)
    expect(env.generatedAt).toBe(NOW.toISOString())
    expect(env.coverage.complete).toBe(false) // there are disclosed gaps in the fixture (see below)
    expect(env.coverage.notes.length).toBeGreaterThan(0)
  })

  it('counts a pool shared between two wrappers once in the volume total', async () => {
    const { deps, up } = await buildDeps()
    const built = await buildTokenizedStocks(deps)
    const inMap = new Set((await deps.map.stocks.flatMap((s) => s.wrappers)).map((w) => w.mint))
    const naive = up.tokens.filter((t) => inMap.has(t.mint)).reduce((sum, t) => sum + (t.volume24hUsd ?? 0), 0)
    // The fresh pool volume (8182.55...) comes from pools/multi, not the stale 8000 in the store.
    expect(built.data.totals.volume24h).toBeCloseTo(naive - 8182.5535670384, 4)
    expect(built.data.totals.volume24h).toBeLessThan(naive)
    expect(up.calls.poolsMulti).toBe(1)
  })

  it('totals cover the whole universe, not a sum of what a page shows', async () => {
    const { deps, up } = await buildDeps()
    const built = await buildTokenizedStocks(deps)
    // Market cap: distinct CoinGecko ids with a fresh, non-zero market cap, all chains.
    const ids = ['nvidia-xstock', 'tesla-xstock', 'circle-xstock', 'microstrategy-xstock', 'spacex-xstocks', 'nvidia-ondo-tokenized-stock']
    const expected = ids.reduce((s, id) => s + (up.markets.find((m) => m.id === id)?.marketCap ?? 0), 0)
    expect(built.data.totals.marketCap).toBe(expected)
    // Not the sum of a truncated list: dropping rows from the payload does not change the totals.
    const rowsSum = built.data.tokens.reduce((s, t) => s + (t.marketCap ?? 0), 0)
    expect(built.data.totals.marketCap).toBe(rowsSum) // same universe here...
    const firstTwo = built.data.tokens.slice(0, 2).reduce((s, t) => s + (t.marketCap ?? 0), 0)
    expect(built.data.totals.marketCap).not.toBe(firstTwo) // ...and clearly not a page sum
    expect(built.data.totals.volumeCoverage).toEqual({ tokensWithData: 5, tokensTotal: 9 })
  })

  it('publishes unavailable fields as null with coverage recorded, never zero or substituted', async () => {
    const { deps, dir } = await buildDeps()
    await refreshTokenizedStocks(deps)
    const raw = (await published(dir)) as { data: TokenizedStocksPayload; coverage: { notes: string[] } }
    const by = (symbol: string) => raw.data.tokens.find((t) => t.token.symbol === symbol)!
    const kraq = by('KRAQx')
    expect(kraq.price).toBeNull() // stale CoinGecko row (2026-09-10)
    expect(kraq.change24h).toBeNull()
    expect(kraq.marketCap).toBeNull()
    expect(kraq.sparkline7d).toEqual([])
    expect(Object.keys(kraq)).toContain('volume24h') // present and null, not omitted
    expect(kraq.volume24h).toBeNull() // GeckoTerminal returned nothing for it
    expect(by('MUx').marketCap).toBeNull() // CoinGecko reports market_cap 0 -> null, not 0
    expect(by('MUx').price).not.toBeNull()
    expect(by('COINx').price).toBeNull() // no CoinGecko id in the map: nothing guessed
    expect(by('NVDAx').underlyingPrice).toBeNull() // feed is off by default
    expect(by('NVDAx').marketSession).toBe('unknown')
    expect(raw.coverage.notes.join('\n')).toMatch(/covers 5 of 9 tokens/)
    expect(raw.coverage.notes.join('\n')).toMatch(/stale|missing/)
    expect(raw.coverage.notes.join('\n')).toMatch(/no CoinGecko listing/)
    // Nothing in the whole payload is NaN/Infinity/string-number.
    expect(JSON.stringify(raw)).not.toMatch(/NaN|Infinity/)
  })

  it('withholds price when GeckoTerminal and CoinGecko disagree by more than 5%', async () => {
    const { deps, up } = await buildDeps()
    const nvda = up.tokens.find((t) => t.mint === NVDAX)!
    nvda.priceUsd = 400 // CoinGecko says ~218
    const built = await buildTokenizedStocks(deps)
    const row = built.data.tokens.find((t) => t.mint === NVDAX)!
    expect(row.price).toBeNull()
    expect(row.change24h).toBeNull()
    expect(row.sparkline7d).toEqual([])
    expect(row.volume24h).not.toBeNull() // volume is a separate source and unaffected
  })

  it('observedFrom is the oldest market observation, ignoring stale rows it did not use', async () => {
    const { deps } = await buildDeps()
    const built = await buildTokenizedStocks(deps)
    expect(built.observedFrom).toBe('2026-10-22T05:29:55.000Z')
  })

  it('a failed GeckoTerminal fetch publishes volumes as null with the shortfall disclosed', async () => {
    const { deps, up } = await buildDeps()
    up.state.gtError = new Error('429')
    const built = await buildTokenizedStocks(deps)
    expect(built.data.totals.volume24h).toBeNull()
    expect(built.data.totals.volumeCoverage.tokensWithData).toBe(0)
    expect(built.data.tokens.every((t) => t.volume24h === null)).toBe(true)
    expect(built.coverage.notes.join(' ')).toMatch(/volume source unavailable/)
    expect(built.data.totals.marketCap).not.toBeNull()
  })

  it('discloses incomplete shared-pool discovery', async () => {
    const { deps } = await buildDeps()
    await deps.sharedPools.set({ discoveredAt: null, wrappersEligible: 0, wrappersScanned: 0, pools: [] })
    const built = await buildTokenizedStocks(deps)
    expect(built.coverage.notes.join(' ')).toMatch(/Shared-pool discovery has not completed/)
  })
})

describe('refresh outcomes', () => {
  it('a failed build leaves the published envelope byte-identical and logs refresh.failed', async () => {
    const { deps, up, publisher, log } = await buildDeps()
    await refreshTokenizedStocks(deps)
    const before = await publisher.readRaw('tokenized-stocks')
    expect(before).not.toBeNull()

    up.state.marketsError = new Error('CoinGecko HTTP 429')
    await expect(refreshTokenizedStocks({ ...deps, now: () => new Date(NOW.getTime() + 600_000) })).rejects.toThrow(/429/)

    const after = await publisher.readRaw('tokenized-stocks')
    expect(after!.equals(before!)).toBe(true)
    const env = parseApp(JSON.parse(after!.toString()))
    expect(env.generatedAt).toBe(NOW.toISOString()) // original, so staleness keeps advancing
    expect(env.observedFrom).toBe('2026-10-22T05:29:55.000Z')
    expect(log.entries.some((e) => e.event === 'refresh.failed' && e.level === 'error')).toBe(true)
    expect(log.entries.filter((e) => e.event === 'refresh.empty')).toHaveLength(0)
    // The failure is logged server-side, not written into the served snapshot.
    expect(after!.toString()).not.toContain('CoinGecko HTTP')
    expect(JSON.stringify(env.coverage.notes)).not.toMatch(/fail|error/i)
  })

  it('a failed build with nothing published yet publishes nothing', async () => {
    const { deps, up, publisher } = await buildDeps()
    up.state.marketsError = new Error('boom')
    await expect(refreshTokenizedStocks(deps)).rejects.toThrow()
    expect(await publisher.readRaw('tokenized-stocks')).toBeNull()
  })

  it('a valid empty universe is published and logged as refresh.empty, not as a failure', async () => {
    const { deps, publisher, log } = await buildDeps({ map: parseMintMap({ version: 1, updatedAt: '', notes: '', stocks: [] }) })
    await refreshTokenizedStocks(deps)
    const env = parseApp(JSON.parse((await publisher.readRaw('tokenized-stocks'))!.toString()))
    expect(env.data.tokens).toEqual([])
    expect(env.data.totals).toEqual({ marketCap: null, volume24h: null, volumeCoverage: { tokensWithData: 0, tokensTotal: 0 } })
    expect(env.coverage.complete).toBe(true)
    expect(log.entries.map((e) => e.event)).toContain('refresh.empty')
    expect(log.entries.map((e) => e.event)).not.toContain('refresh.failed')
  })

  it('a rebuild with identical content keeps the same file, snapshotId and generatedAt', async () => {
    const { deps, publisher } = await buildDeps()
    await refreshTokenizedStocks(deps)
    const first = await publisher.readRaw('tokenized-stocks')
    await refreshTokenizedStocks({ ...deps, now: () => new Date(NOW.getTime() + 60_000) })
    // Same inputs => same content hash, so nothing new is published.
    expect((await publisher.readRaw('tokenized-stocks'))!.equals(first!)).toBe(true)
  })

  it('snapshotId changes when content changes', async () => {
    const { deps, up, publisher } = await buildDeps()
    await refreshTokenizedStocks(deps)
    const a = (await publisher.readEnvelope('tokenized-stocks'))!.snapshotId
    up.tokens.find((t) => t.mint === NVDAX)!.volume24hUsd = 123
    await refreshTokenizedStocks(deps)
    expect((await publisher.readEnvelope('tokenized-stocks'))!.snapshotId).not.toBe(a)
  })
})

describe('outbound URLs', () => {
  it('only come from ids the API returned and the mint map names', async () => {
    const { deps, up } = await buildDeps()
    const built = await buildTokenizedStocks(deps)
    const returned = new Set(up.markets.map((m) => m.id))
    for (const t of built.data.tokens) {
      if (t.token.coingeckoUrl === null) continue
      const slug = t.token.coingeckoUrl.replace('https://www.coingecko.com/en/coins/', '')
      expect(returned.has(slug)).toBe(true)
      expect(deps.map.stocks.flatMap((s) => s.wrappers).some((w) => w.coingeckoId === slug && w.mint === t.mint)).toBe(true)
    }
    const by = (s: string) => built.data.tokens.find((t) => t.token.symbol === s)!
    expect(by('NVDAx').token.coingeckoUrl).toBe('https://www.coingecko.com/en/coins/nvidia-xstock')
    expect(by('COINx').token.coingeckoUrl).toBeNull() // no id in the map
  })

  it('are null when the API did not return the id (never guessed)', async () => {
    const { deps, up } = await buildDeps()
    const i = up.markets.findIndex((m) => m.id === 'tesla-xstock')
    up.markets.splice(i, 1)
    const built = await buildTokenizedStocks(deps)
    expect(built.data.tokens.find((t) => t.mint === TSLAX)!.token.coingeckoUrl).toBeNull()
  })

  it('are null when GeckoTerminal names a different coin id for the mint', async () => {
    const { deps, up } = await buildDeps()
    up.tokens.find((t) => t.mint === NVDAX)!.coingeckoCoinId = 'some-other-coin'
    const built = await buildTokenizedStocks(deps)
    expect(built.data.tokens.find((t) => t.mint === NVDAX)!.token.coingeckoUrl).toBeNull()
  })

  it('use the web_slug CoinGecko reports when it differs from the id', async () => {
    const { deps, up } = await buildDeps()
    up.markets.find((m) => m.id === 'nvidia-xstock')!.webSlug = 'nvidia-xstock-renamed'
    const built = await buildTokenizedStocks(deps)
    expect(built.data.tokens.find((t) => t.mint === NVDAX)!.token.coingeckoUrl).toBe(
      'https://www.coingecko.com/en/coins/nvidia-xstock-renamed',
    )
  })
})

describe('dedupedVolume', () => {
  const pool = (mints: string[], v: number | null) => ({ address: mints.join('-'), mints, volume24hUsd: v })

  it('subtracts a two-wrapper pool once and a three-wrapper pool twice', () => {
    const vols = new Map<string, number | null>([['a', 100], ['b', 200], ['c', 300]])
    expect(dedupedVolume(vols, [pool(['a', 'b'], 10)]).total).toBe(590)
    expect(dedupedVolume(vols, [pool(['a', 'b', 'c'], 10)]).total).toBe(580)
  })

  it('does not subtract for a wrapper whose volume was never added', () => {
    const vols = new Map<string, number | null>([['a', 100], ['b', null]])
    expect(dedupedVolume(vols, [pool(['a', 'b'], 10)]).total).toBe(100)
  })

  it('is null with no data and never negative', () => {
    expect(dedupedVolume(new Map([['a', null]]), []).total).toBeNull()
    expect(dedupedVolume(new Map([['a', 1], ['b', 1]]), [pool(['a', 'b'], 50)]).total).toBe(0)
  })
})

describe('underlying feed', () => {
  it('parses Yahoo chart price + regularMarketTime and Pyth market hours from recordings', async () => {
    const quote = parseYahooChart(await fixture('yahoo-chart-nvda.json'))
    expect(quote).toEqual({ price: 221.97, observedAt: '2026-10-21T20:00:00.000Z' })
    const hours = parseMarketHours(await fixture('pyth-price-feeds.json'))
    expect(hours.get('NVDA')).toEqual({ isOpen: false, nextOpen: 1792675800, nextClose: 1792699200 })
    expect(parseYahooChart({ chart: { result: null } })).toBeNull()
  })

  it('when enabled, fills underlyingPrice, observation time and session; unknown symbols stay null', async () => {
    const quote = parseYahooChart(await fixture('yahoo-chart-nvda.json'))!
    const hours = parseMarketHours(await fixture('pyth-price-feeds.json'))
    const feed = createYahooPythFeed({
      yahoo: { quote: async (symbol) => (symbol === 'NVDA' ? quote : null) },
      pyth: { marketHours: async () => hours },
      now: () => NOW.getTime(),
    })
    const { deps } = await buildDeps({ underlying: feed })
    const built = await buildTokenizedStocks(deps)
    const nvda = built.data.tokens.find((t) => t.mint === NVDAX)!
    expect(nvda.underlyingPrice).toBe(221.97)
    expect(nvda.underlyingObservedAt).toBe('2026-10-21T20:00:00.000Z')
    expect(nvda.marketSession).toBe('closed')
    const tsla = built.data.tokens.find((t) => t.mint === TSLAX)!
    expect(tsla.underlyingPrice).toBeNull() // Yahoo returned nothing
    expect(tsla.marketSession).toBe('unknown') // not in the Pyth fixture
    // The underlying's own (old) time does not drag the whole page's observedFrom back.
    expect(built.observedFrom).toBe('2026-10-22T05:29:55.000Z')
  })

  it('treats a session reading as unknown once the recorded next transition has passed', async () => {
    const hours = parseMarketHours(await fixture('pyth-price-feeds.json'))
    let t = NOW.getTime()
    const feed = createYahooPythFeed({ yahoo: { quote: async () => null }, pyth: { marketHours: async () => hours }, now: () => t })
    expect((await feed.fetch(['NVDA'])).readings.get('NVDA')?.session).toBe('closed')
    t = 1792675800 * 1000 + 1
    const again = await feed.fetch(['NVDA']) // list refetched (same recording => still says next_open in the past)
    expect(again.readings.get('NVDA')?.session).toBe('unknown')
  })
})

void SHARED_POOL
