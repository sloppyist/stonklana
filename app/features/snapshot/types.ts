/**
 * Snapshot contract types (spec §5.5). Every metric is `number | null`: `null` means unavailable
 * and is never coerced to zero. Keep this file and the spec in step.
 */

export type Coverage = {
  complete: boolean
  notes: string[]
  /** Candidates excluded under §5.2's incomplete-coverage rule. */
  unverifiedPairings: number
}

/** Who supplied market data. Rows say `mixed` when both did (CoinGecko/GeckoTerminal values preferred). */
export type DataSource = 'coingecko' | 'dexscreener'
export type RowSource = DataSource | 'mixed'

export type Envelope<T> = {
  /** Opaque; changes only when content changes. */
  snapshotId: string
  /** ISO 8601 UTC — when the job published this snapshot. */
  generatedAt: string
  /** ISO 8601 UTC — OLDEST source observation in the payload; `null` when the age is unknown. */
  observedFrom: string | null
  coverage: Coverage
  /** Suppliers whose data is in the payload. Absent on snapshots from older proxies: treat as CoinGecko. */
  sources?: DataSource[]
  /**
   * How often the proxy refreshes this snapshot, in ms. The data is stale once older than twice
   * this. Absent on snapshots from older proxies: the app falls back to a fixed age.
   */
  refreshIntervalMs?: number
  data: T
}

export type AssetRef = {
  slug: string
  name: string
  symbol: string
  logoUrl: string | null
  coingeckoUrl: string | null
}

export type MarketSession = 'open' | 'closed' | 'halted' | 'unknown'

export type StonksPayload = {
  stocks: {
    stock: AssetRef
    /** Tokenized wrapper price change over 24h (market feed), drawn beside the volume. */
    change24h: number | null
    memeMarketCap: number | null
    volume24h: number | null
    /** HISTORICAL: paired-meme volume of the last 24h vs the 24h before it, in percent. */
    volumeGrowth24h: number | null
    liquidity: number | null
    pairCount: number
    topMemes: AssetRef[]
    /** HISTORICAL: 7d paired-meme activity series (see StonkDetailPayload). `null` = unobtainable. */
    activity7d: number[] | null
  }[]
}

export type PriceWrapper = {
  token: AssetRef
  mint: string
  issuer: string
}

export type StonkDetailPayload = {
  stock: AssetRef
  /** Which wrapper `price` and `change24h` come from. `null` when the stock has no priced wrapper. */
  priceWrapper: PriceWrapper | null
  price: number | null
  change24h: number | null
  memeMarketCap: number | null
  volume24h: number | null
  liquidity: number | null
  /** Full paired count, even when `coins` is capped. */
  totalPaired: number
  /**
   * HISTORICAL: stock-level 7d paired-meme activity — aggregate 24h volume of the paired set,
   * sampled at equal intervals, oldest first, at least two points. `null` = unobtainable.
   */
  activity7d: number[] | null
  coins: {
    coin: AssetRef
    price: number | null
    change24h: number | null
    volume24h: number | null
    liquidity: number | null
    holders: number | null
    marketCap: number | null
    /** 7d price change in percent from 169 uninterrupted completed hourly closes. */
    weekMove?: number | null
    sparkline7d: number[]
    /** Who supplied this coin's figures. Absent on older snapshots. */
    source?: RowSource
    /** DexScreener page of the coin's main pair; present only when DexScreener supplied data. */
    dexscreenerUrl?: string | null
    /** The coin's SPL mint; absent on older snapshots (then no Buy button). */
    mint?: string
  }[]
}

export type TokenizedStock = {
  token: AssetRef
  issuer: string
  mint: string
  underlyingPrice: number | null
  underlyingObservedAt: string | null
  marketSession: MarketSession
  price: number | null
  change24h: number | null
  /** ALL-CHAINS CoinGecko market cap (D3); not a Solana figure. `null` when 0/absent. */
  marketCap: number | null
  /** Solana-scoped GeckoTerminal token volume. */
  volume24h: number | null
  /** CoinGecko asset-wide hourly 7d series (D3). */
  sparkline7d: number[]
  /** Who supplied this row's market figures. Absent on older snapshots. */
  source?: RowSource
  /** DexScreener page of the token's main pair; present only when DexScreener supplied data. */
  dexscreenerUrl?: string | null
}

export type TokenizedStocksPayload = {
  /** Whole universe per §5.1, NOT a sum of `tokens`. */
  totals: {
    /** ALL-CHAINS (CoinGecko asset-wide), never a Solana figure (D3). */
    marketCap: number | null
    /** Solana-scoped; pools trading two supported wrappers are counted once. */
    volume24h: number | null
    /** How many wrappers contributed to `volume24h` (D3): partial coverage is disclosed, not hidden. */
    volumeCoverage: { tokensWithData: number; tokensTotal: number }
  }
  tokens: TokenizedStock[]
}
