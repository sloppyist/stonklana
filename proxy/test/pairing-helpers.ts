import { parseMintMap, type MintMap } from '../src/mint-map.ts'
import type { CoinGeckoClient, CoinMarket } from '../src/upstream/coingecko.ts'
import { parsePools, type Candle, type GeckoTerminalClient, type PoolStats, type TokenStats } from '../src/upstream/geckoterminal.ts'

export const MINTS = {
  SPCXX: 'Xs3oZwbHvqis4NYcf4YKWmEia2eC84wSiVrcYcTqpH8',
  METAX: 'Xsa62P5mvPszXL1krVUnU5ar38bBSVcWAB6fmPCo5Zu',
  SPYX: 'XsoCS1TfEyfFhfvj8EtZ528L3CaKBDBRqRapnBbDF2W',
  CRCLX: 'XsueG8BtpquVJX9LVLLEGuViXUungE6WmK5YZ3p3bd1',
  NVDAX: 'Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh',
  NVDAON: 'gEGtLT3pHJb1HGTijY2tvBVb1Dsm6kVxGQXQUMk6ondo',
  MSTRX: 'XsP7xzNPvEHS1m6qfanPUGjNmdnmsLKEoNAnHjdxxyZ',
  USDC: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
  SOL: 'So11111111111111111111111111111111111111112',
} as const

const wrapper = (mint: string, symbol: string, issuer: string, coingeckoId: string | null) => ({
  mint,
  symbol,
  issuer,
  coingeckoId,
  verifiedBy: ['test'],
})

/** A map with real mint addresses: SpaceX (xStocks), Meta, S&P 500, Circle, NVIDIA (xStocks + Ondo), Strategy. */
export function pairingMap(): MintMap {
  return parseMintMap({
    version: 1,
    updatedAt: '2026-10-22',
    notes: '',
    stocks: [
      { slug: 'spacex', name: 'SpaceX', ticker: 'SPCX', equitySymbol: null, wrappers: [wrapper(MINTS.SPCXX, 'SPCXx', 'xStocks', 'spacex-xstocks')] },
      { slug: 'meta', name: 'Meta', ticker: 'META', equitySymbol: 'META', wrappers: [wrapper(MINTS.METAX, 'METAx', 'xStocks', 'meta-xstock')] },
      { slug: 'sp500', name: 'S&P 500', ticker: 'SPY', equitySymbol: 'SPY', wrappers: [wrapper(MINTS.SPYX, 'SPYx', 'xStocks', 'spyx')] },
      { slug: 'circle', name: 'Circle', ticker: 'CRCL', equitySymbol: 'CRCL', wrappers: [wrapper(MINTS.CRCLX, 'CRCLx', 'xStocks', 'circle-xstock')] },
      {
        slug: 'nvidia',
        name: 'NVIDIA',
        ticker: 'NVDA',
        equitySymbol: 'NVDA',
        wrappers: [wrapper(MINTS.NVDAX, 'NVDAx', 'xStocks', 'nvidia-xstock'), wrapper(MINTS.NVDAON, 'NVDAon', 'Ondo', 'nvidia-ondo-tokenized-stock')],
      },
      { slug: 'strategy', name: 'Strategy', ticker: 'MSTR', equitySymbol: 'MSTR', wrappers: [wrapper(MINTS.MSTRX, 'MSTRx', 'xStocks', 'microstrategy-xstock')] },
    ],
  })
}

/** A pool in GeckoTerminal's wire shape, run through the real parser. */
export function pool(
  address: string,
  base: string,
  quote: string,
  reserveUsd: number | string | null,
  volume24hUsd: number | string | null,
  extra: { change24h?: string; dex?: string } = {},
): PoolStats {
  const raw = {
    data: [
      {
        id: `solana_${address}`,
        type: 'pool',
        attributes: {
          address,
          reserve_in_usd: reserveUsd === null ? null : String(reserveUsd),
          volume_usd: { h24: volume24hUsd === null ? null : String(volume24hUsd) },
          price_change_percentage: { h24: extra.change24h ?? '1.5' },
        },
        relationships: {
          base_token: { data: { id: `solana_${base}`, type: 'token' } },
          quote_token: { data: { id: `solana_${quote}`, type: 'token' } },
          dex: { data: { id: extra.dex ?? 'raydium', type: 'dex' } },
        },
      },
    ],
  }
  return parsePools(raw)[0] as PoolStats
}

export function token(mint: string, o: Partial<TokenStats> = {}): TokenStats {
  return {
    mint,
    coingeckoCoinId: null,
    priceUsd: 0.01,
    volume24hUsd: 100,
    reserveUsd: 10_000,
    name: `Coin ${mint.slice(0, 4)}`,
    symbol: mint.slice(0, 4).toUpperCase(),
    imageUrl: null,
    marketCapUsd: null,
    fdvUsd: 1_000_000,
    launchpad: false,
    ...o,
  }
}

/** A deterministic base58-looking address for synthetic coins and pools. */
export function addr(prefix: string, n: number): string {
  return `${prefix}${String(n).padStart(8, '1')}`.padEnd(44, 'A')
}

/** GeckoTerminal fake: pool listings by token (served 20 per page), tokens, pools-multi and OHLCV. */
export class FakeGt implements GeckoTerminalClient {
  listings = new Map<string, PoolStats[]>()
  tokens = new Map<string, TokenStats>()
  poolOverrides = new Map<string, Partial<PoolStats>>()
  candles = new Map<string, Candle[]>()
  failPoolsMulti: Error | null = null
  failTokens: Error | null = null
  failListing = new Set<string>()
  calls = { tokensMulti: 0, tokenPools: 0, poolsMulti: 0, ohlcv: 0 }

  constructor(
    wrapperReserves: Record<string, number> = {},
  ) {
    for (const [mint, reserve] of Object.entries(wrapperReserves)) this.tokens.set(mint, token(mint, { reserveUsd: reserve, volume24hUsd: 1000 }))
  }

  /** Register a pool in the listing of both its tokens. */
  add(p: PoolStats): this {
    for (const mint of [p.baseMint, p.quoteMint]) {
      if (!mint) continue
      this.listings.set(mint, [...(this.listings.get(mint) ?? []), p])
    }
    return this
  }

  async tokensMulti(mints: string[]) {
    this.calls.tokensMulti += Math.ceil(mints.length / 30)
    if (this.failTokens) throw this.failTokens
    return mints.flatMap((m) => (this.tokens.has(m) ? [this.tokens.get(m) as TokenStats] : []))
  }

  async tokenPools(mint: string, page: number) {
    this.calls.tokenPools += 1
    if (this.failListing.has(mint)) throw new Error('listing failed')
    const all = [...(this.listings.get(mint) ?? [])].sort((a, b) => (b.volume24hUsd ?? 0) - (a.volume24hUsd ?? 0))
    return all.slice((page - 1) * 20, page * 20)
  }

  async poolsMulti(addresses: string[]) {
    this.calls.poolsMulti += Math.ceil(addresses.length / 30)
    if (this.failPoolsMulti) throw this.failPoolsMulti
    const byAddress = new Map<string, PoolStats>()
    for (const list of this.listings.values()) for (const p of list) byAddress.set(p.address, p)
    return addresses.flatMap((a) => {
      const p = byAddress.get(a)
      return p ? [{ ...p, ...this.poolOverrides.get(a) }] : []
    })
  }

  async poolHourlyOhlcv(address: string) {
    this.calls.ohlcv += 1
    return this.candles.get(address) ?? []
  }
}

export class FakeCg implements CoinGeckoClient {
  categories = new Map<string, CoinMarket[]>()
  calls = 0
  fail = false
  async coinsMarkets() {
    return []
  }
  async categoryMarkets(category: string, page: number) {
    this.calls += 1
    if (this.fail) throw new Error('categories down')
    return page === 1 ? (this.categories.get(category) ?? []) : []
  }
}

export const marketRow = (id: string, webSlug: string | null = null): CoinMarket => ({
  id,
  name: id,
  image: null,
  webSlug,
  currentPrice: 1,
  marketCap: 1,
  change24h: 0,
  lastUpdated: null,
  sparkline7d: [],
})
