import { describe, expect, it } from 'vitest'
import { snapshotEndpoints } from './client'
import { createFixtureTransport } from './fixture-transport'
import { parseEnvelope, parseTokenizedStocksPayload, SnapshotParseError } from './parse'

const transport = createFixtureTransport()

type Json = Record<string, any>

async function raw(path: string) {
  return (await transport.fetchSnapshot(path)) as Json
}

describe('envelope parsing', () => {
  it('parses a valid envelope for every endpoint', async () => {
    const stonks = snapshotEndpoints.stonks.parse(await raw('/v1/stonks'))
    expect(stonks.data.stocks.length).toBeGreaterThan(0)
    const detail = snapshotEndpoints.stonkDetail.parse(await raw('/v1/stonks/nvidia'))
    expect(detail.data.priceWrapper?.issuer).toBe('xStocks')
    expect(detail.data.priceWrapper?.mint).toBeTruthy()
    expect(detail.data.coins[0].volume24h).not.toBeNull()
    const tokenized = snapshotEndpoints.tokenizedStocks.parse(await raw('/v1/tokenized-stocks'))
    expect(tokenized.data.tokens).toHaveLength(7)
    expect(tokenized.observedFrom).not.toBeNull()
  })

  it('rejects malformed input rather than returning garbage', async () => {
    const good = await raw('/v1/tokenized-stocks')
    const bad = (mutate: (copy: Json) => void) => {
      const copy = structuredClone(good)
      mutate(copy)
      return () => snapshotEndpoints.tokenizedStocks.parse(copy)
    }
    expect(() => snapshotEndpoints.tokenizedStocks.parse('nope')).toThrow(SnapshotParseError)
    expect(() => snapshotEndpoints.tokenizedStocks.parse(null)).toThrow(SnapshotParseError)
    expect(bad((c) => delete c.snapshotId)).toThrow(/snapshotId/)
    expect(bad((c) => (c.generatedAt = 'yesterday'))).toThrow(/generatedAt/)
    expect(bad((c) => delete c.observedFrom)).toThrow(/observedFrom/)
    expect(bad((c) => (c.data.tokens[2].price = '183.4'))).toThrow(/tokens\[2\]\.price/)
    expect(bad((c) => (c.data.tokens[0].marketSession = 'pre-market'))).toThrow(/marketSession/)
    expect(bad((c) => delete c.data.tokens[0].issuer)).toThrow(/issuer/)
    expect(bad((c) => (c.data.tokens = {}))).toThrow(/tokens/)
    expect(bad((c) => delete c.data.totals)).toThrow(/totals/)
    expect(bad((c) => (c.data.tokens[1].sparkline7d = [1, null]))).toThrow(/sparkline7d/)
  })

  it('rejects an envelope whose payload belongs to another endpoint', async () => {
    const tokenized = await raw('/v1/tokenized-stocks')
    expect(() => snapshotEndpoints.stonks.parse(tokenized)).toThrow(SnapshotParseError)
    expect(() => parseEnvelope({}, parseTokenizedStocksPayload)).toThrow(SnapshotParseError)
  })
})

describe('null passthrough', () => {
  it('keeps unavailable metrics as null and never turns them into zero', async () => {
    const source = await raw('/v1/tokenized-stocks')
    Object.assign(source.data.tokens[0], {
      price: null,
      change24h: null,
      marketCap: null,
      volume24h: null,
      underlyingPrice: null,
      underlyingObservedAt: null,
      sparkline7d: [],
    })
    source.data.totals = { marketCap: null, volume24h: null, volumeCoverage: { tokensWithData: 0, tokensTotal: 0 } }
    source.observedFrom = null
    const parsed = snapshotEndpoints.tokenizedStocks.parse(source)
    expect(parsed.observedFrom).toBeNull()
    expect(parsed.data.totals).toEqual({
      marketCap: null,
      volume24h: null,
      volumeCoverage: { tokensWithData: 0, tokensTotal: 0 },
    })
    expect(parsed.data.tokens[0]).toMatchObject({
      price: null,
      change24h: null,
      marketCap: null,
      volume24h: null,
      underlyingPrice: null,
      underlyingObservedAt: null,
      sparkline7d: [],
    })
  })

  it('keeps a genuine zero as zero and null historical figures as null', async () => {
    const source = await raw('/v1/stonks')
    source.data.stocks[0].volume24h = 0
    source.data.stocks[0].volumeGrowth24h = null
    source.data.stocks[0].activity7d = null
    const stock = snapshotEndpoints.stonks.parse(source).data.stocks[0]
    expect(stock.volume24h).toBe(0)
    expect(stock.volumeGrowth24h).toBeNull()
    expect(stock.activity7d).toBeNull()
  })

  it('accepts a detail payload with no price wrapper', async () => {
    const source = await raw('/v1/stonks/nvidia')
    source.data.priceWrapper = null
    source.data.price = null
    expect(snapshotEndpoints.stonkDetail.parse(source).data.priceWrapper).toBeNull()
  })
})

describe('optional DexScreener fields', () => {
  it('parses old snapshots (no sources, no row source) unchanged and new ones with the optional fields', async () => {
    const old = await raw('/v1/tokenized-stocks')
    const parsed = snapshotEndpoints.tokenizedStocks.parse(old)
    expect(parsed.sources).toBeUndefined()
    expect(parsed.data.tokens[0]).not.toHaveProperty('source')

    const next = structuredClone(old)
    next.sources = ['coingecko', 'dexscreener']
    next.data.tokens[0].source = 'mixed'
    next.data.tokens[0].dexscreenerUrl = 'https://dexscreener.com/solana/abc'
    next.data.tokens[1].source = 'dexscreener'
    next.data.tokens[1].dexscreenerUrl = null
    const withSources = snapshotEndpoints.tokenizedStocks.parse(next)
    expect(withSources.sources).toEqual(['coingecko', 'dexscreener'])
    expect(withSources.data.tokens[0]).toMatchObject({
      source: 'mixed',
      dexscreenerUrl: 'https://dexscreener.com/solana/abc',
    })
    expect(withSources.data.tokens[1].dexscreenerUrl).toBeNull()

    const detail = await raw('/v1/stonks/nvidia')
    detail.data.coins[0].source = 'dexscreener'
    detail.data.coins[0].dexscreenerUrl = 'https://dexscreener.com/solana/def'
    detail.data.coins[0].mint = 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263'
    expect(snapshotEndpoints.stonkDetail.parse(detail).data.coins[0]).toMatchObject({
      source: 'dexscreener',
      mint: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263',
    })
    expect(snapshotEndpoints.stonkDetail.parse(await raw('/v1/stonks/nvidia')).data.coins[0].mint).toBeUndefined()
  })

  it('rejects malformed values for them', async () => {
    const good = await raw('/v1/tokenized-stocks')
    const bad = (mutate: (copy: Json) => void) => {
      const copy = structuredClone(good)
      mutate(copy)
      return () => snapshotEndpoints.tokenizedStocks.parse(copy)
    }
    expect(bad((c) => (c.sources = ['birdeye']))).toThrow(/sources\[0\]/)
    expect(bad((c) => (c.sources = 'dexscreener'))).toThrow(/sources/)
    expect(bad((c) => (c.data.tokens[0].source = 'binance'))).toThrow(/tokens\[0\]\.source/)
    expect(bad((c) => (c.data.tokens[0].dexscreenerUrl = 5))).toThrow(/dexscreenerUrl/)
  })
})

describe('optional refresh interval', () => {
  it('is absent on older snapshots, kept when present, and must be a positive number', async () => {
    const old = await raw('/v1/tokenized-stocks')
    expect(snapshotEndpoints.tokenizedStocks.parse(old).refreshIntervalMs).toBeUndefined()
    expect(snapshotEndpoints.tokenizedStocks.parse({ ...old, refreshIntervalMs: 600_000 }).refreshIntervalMs).toBe(
      600_000,
    )
    expect(() => snapshotEndpoints.tokenizedStocks.parse({ ...old, refreshIntervalMs: 0 })).toThrow(/refreshIntervalMs/)
    expect(() => snapshotEndpoints.tokenizedStocks.parse({ ...old, refreshIntervalMs: '600000' })).toThrow(
      /refreshIntervalMs/,
    )
  })
})
