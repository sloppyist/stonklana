import { sumKnown } from '@/features/market/numbers'
import { pairedCoins, stocks, stockTokens, type Stock, type StockToken } from '@/features/market/sample-data'
import type {
  AssetRef,
  Envelope,
  StonkDetailPayload,
  StonksPayload,
  TokenizedStocksPayload,
  TokenizedStock,
} from './types'

/**
 * Fixture envelopes built from the prototype sample data. The fixture transport serves these; they
 * survive as test material once every screen reads through the contract.
 */

const ref = (slug: string, name: string, symbol: string): AssetRef => ({
  slug,
  name,
  symbol,
  logoUrl: null,
  coingeckoUrl: null,
})

const slugify = (text: string) => text.toLowerCase().replaceAll(/[^a-z0-9]+/g, '-')

/**
 * Equity reference prices and sessions for the sample wrappers. Alphabet has no reference price
 * so the deviation figure's unavailable path is exercised; Apple trades below its reference.
 */
const reference: Record<string, Pick<TokenizedStock, 'underlyingPrice' | 'marketSession'>> = {
  'nvidia-xstocks': { underlyingPrice: 182.9, marketSession: 'open' },
  'tesla-xstocks': { underlyingPrice: 340.55, marketSession: 'open' },
  'apple-xstocks': { underlyingPrice: 238.02, marketSession: 'closed' },
  'google-ondo': { underlyingPrice: null, marketSession: 'unknown' },
  'microsoft-xstocks': { underlyingPrice: 513.1, marketSession: 'closed' },
  'coinbase-ondo': { underlyingPrice: 305.4, marketSession: 'open' },
  'robinhood-xstocks': { underlyingPrice: 108.73, marketSession: 'halted' },
}

function tokenRow(token: StockToken, observedAt: string): TokenizedStock {
  const ref_ = reference[token.id] ?? { underlyingPrice: null, marketSession: 'unknown' as const }
  return {
    token: ref(token.id, token.name, token.symbol),
    issuer: token.issuer ?? 'Unknown issuer',
    mint: `fixture-mint-${token.id}`,
    underlyingPrice: ref_.underlyingPrice,
    underlyingObservedAt: ref_.underlyingPrice === null ? null : observedAt,
    marketSession: ref_.marketSession,
    price: token.price,
    change24h: token.change,
    marketCap: token.marketCap,
    volume24h: token.volume,
    sparkline7d: token.trend,
  }
}

export function tokenizedStocksPayload(observedAt: string): TokenizedStocksPayload {
  return {
    // The sample universe is exactly these rows, so the totals equal their sums. Tests that need
    // totals to differ from the rows build their own payload.
    totals: {
      marketCap: sumKnown(stockTokens.map((token) => token.marketCap)),
      volume24h: sumKnown(stockTokens.map((token) => token.volume)),
    },
    tokens: stockTokens.map((token) => tokenRow(token, observedAt)),
  }
}

const stockRef = (stock: Stock) => ref(stock.slug, stock.name, stock.ticker)

export function stonksPayload(): StonksPayload {
  return {
    stocks: stocks.map((stock) => ({
      stock: stockRef(stock),
      change24h: stock.change,
      memeMarketCap: stock.marketCap,
      volume24h: stock.volume,
      volumeGrowth24h: stock.change,
      liquidity: stock.liquidity,
      pairCount: stock.pairCount ?? 0,
      topMemes: stock.memes.map((name) => ref(slugify(name), name, name.replaceAll(' ', '').toUpperCase())),
      activity7d: stock.trend,
    })),
  }
}

export function stonkDetailPayload(slug: string): StonkDetailPayload | null {
  const stock = stocks.find((entry) => entry.slug === slug)
  if (!stock) return null
  const wrapper = stockTokens.find((token) => token.id.startsWith(`${stock.slug}-`))
  const coins = pairedCoins(stock)
  return {
    stock: stockRef(stock),
    priceWrapper: {
      token: wrapper
        ? ref(wrapper.id, wrapper.name, wrapper.symbol)
        : ref(`${stock.slug}-xstocks`, stock.name, `${stock.ticker}x`),
      mint: `fixture-mint-${wrapper?.id ?? `${stock.slug}-xstocks`}`,
      issuer: wrapper?.issuer ?? 'xStocks',
    },
    price: stock.price,
    change24h: stock.change,
    memeMarketCap: stock.marketCap,
    volume24h: stock.volume,
    liquidity: stock.liquidity,
    totalPaired: stock.pairCount ?? coins.length,
    activity7d: stock.trend,
    coins: coins.map((coin) => ({
      coin: ref(slugify(coin.name), coin.name, coin.symbol),
      price: coin.price,
      change24h: coin.change,
      volume24h: coin.volume,
      liquidity: coin.liquidity,
      holders: coin.holders,
      marketCap: coin.marketCap,
      sparkline7d: coin.trend,
    })),
  }
}

export const stonkSlugs = stocks.map((stock) => stock.slug)

export function envelope<T>(
  path: string,
  data: T,
  { generatedAt, observedFrom }: { generatedAt: string; observedFrom: string | null },
): Envelope<T> {
  return {
    snapshotId: `fixture:${path}`,
    generatedAt,
    observedFrom,
    coverage: { complete: true, notes: [], unverifiedPairings: 0 },
    data,
  }
}
