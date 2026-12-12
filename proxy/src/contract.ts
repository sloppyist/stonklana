/**
 * The Tokenized Stocks payload (spec §5.5, as revised by spike D3). A copy of the app's
 * `features/snapshot/types.ts` shapes so the proxy has no runtime dependency on the app tree;
 * `test/contract.test.ts` validates published envelopes with the app's own parser and checks the
 * types are mutually assignable, so drift fails CI.
 */
export type AssetRef = {
  slug: string
  name: string
  symbol: string
  logoUrl: string | null
  coingeckoUrl: string | null
}

/** A data supplier. Rows use `mixed` when both contributed a value (CoinGecko/GeckoTerminal preferred). */
export type DataSource = 'coingecko' | 'dexscreener'
export type RowSource = DataSource | 'mixed'

export type MarketSession = 'open' | 'closed' | 'halted' | 'unknown'

export type TokenizedStock = {
  token: AssetRef
  issuer: string
  mint: string
  underlyingPrice: number | null
  underlyingObservedAt: string | null
  marketSession: MarketSession
  price: number | null
  change24h: number | null
  /** ALL-CHAINS CoinGecko market cap (not Solana); null when 0/absent. */
  marketCap: number | null
  /** Solana-scoped GeckoTerminal token volume. */
  volume24h: number | null
  /** CoinGecko asset-wide hourly 7d series. */
  sparkline7d: number[]
  /** Optional (added with DexScreener): who supplied this row's market figures. Absent = coingecko. */
  source?: RowSource
  /** Optional: DexScreener page of the row's main pair; only when `source` includes dexscreener. */
  dexscreenerUrl?: string | null
}

export type StonksPayload = {
  stocks: {
    stock: AssetRef
    /** The stock's priced wrapper's 24h change (the wrapper the detail payload names). */
    change24h: number | null
    /** Sum of known TOKEN-level memecoin market caps; null when none is known. */
    memeMarketCap: number | null
    /** Paired-pool 24h volume (each paired memecoin's largest pool), not all-market activity. */
    volume24h: number | null
    /** Percent change of the paired pools' 24h volume vs 24h earlier, like-for-like; null until history exists. */
    volumeGrowth24h: number | null
    /** Paired-pool liquidity. */
    liquidity: number | null
    pairCount: number
    topMemes: AssetRef[]
    activity7d: number[] | null
  }[]
}

export type PriceWrapper = { token: AssetRef; mint: string; issuer: string }

export type StonkDetailPayload = {
  stock: AssetRef
  priceWrapper: PriceWrapper | null
  price: number | null
  change24h: number | null
  memeMarketCap: number | null
  volume24h: number | null
  liquidity: number | null
  totalPaired: number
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
    /** Optional (added with DexScreener): see TokenizedStock.source. */
    source?: RowSource
    /** Optional: DexScreener page of the coin's main pair. */
    dexscreenerUrl?: string | null
    /** Optional (added with swaps): the coin's SPL mint, so the app can offer Buy. */
    mint?: string
  }[]
}

export type TokenizedStocksPayload = {
  totals: {
    marketCap: number | null
    volume24h: number | null
    volumeCoverage: { tokensWithData: number; tokensTotal: number }
  }
  tokens: TokenizedStock[]
}

/** Only derived figures, revalidated on the way into review and out to the static renderer. */
export type WeeklyRecapPayload = import('zod').infer<typeof import('./recap/data.ts').weeklyRecap>
