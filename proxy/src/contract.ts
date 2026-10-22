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
}

export type TokenizedStocksPayload = {
  totals: {
    marketCap: number | null
    volume24h: number | null
    volumeCoverage: { tokensWithData: number; tokensTotal: number }
  }
  tokens: TokenizedStock[]
}
