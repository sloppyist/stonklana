import { mintMapStock, type MintMapWrapper } from '@/constants/mint-map'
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

/**
 * Logo and CoinGecko page for the sample assets that have one, keyed by slug. Each `coingeckoUrl`
 * is `/en/coins/<id>` for an `<id>` returned by the CoinGecko API's search and `/coins/{id}`
 * endpoints (never derived from our slug); logos are that response's `image.large`. Every other
 * fixture asset (SpaceX, GameStop, Google, Coinbase, all memecoins) deliberately has neither, so
 * the letter-mark and not-pressable paths stay exercised. A stock shares its xStock's page.
 */
const nvidia = {
  logoUrl:
    'https://coin-images.coingecko.com/coins/images/55633/large/Ticker_NVDA__Company_Name_NVIDIA_Corp__size_200x200_2x.png',
  coingeckoUrl: 'https://www.coingecko.com/en/coins/nvidia-xstock',
}
const tesla = {
  logoUrl:
    'https://coin-images.coingecko.com/coins/images/55638/large/Ticker_TSLA__Company_Name_Tesla_Inc.__size_200x200_2x.png',
  coingeckoUrl: 'https://www.coingecko.com/en/coins/tesla-xstock',
}
const apple = {
  logoUrl:
    'https://coin-images.coingecko.com/coins/images/55586/large/Ticker_AAPL__Company_Name_Apple_Inc.__size_200x200_2x.png',
  coingeckoUrl: 'https://www.coingecko.com/en/coins/apple-xstock',
}
const microsoft = {
  logoUrl:
    'https://coin-images.coingecko.com/coins/images/55630/large/Ticker_MSFT__Company_Name_Microsoft_Inc.__size_200x200_2x.png',
  coingeckoUrl: 'https://www.coingecko.com/en/coins/microsoft-xstock',
}
const robinhood = {
  logoUrl:
    'https://coin-images.coingecko.com/coins/images/55613/large/Ticker_HOOD__Company_Name_Robinhood__size_200x200_2x.png',
  coingeckoUrl: 'https://www.coingecko.com/en/coins/robinhood-xstock',
}
const verified: Record<string, Pick<AssetRef, 'logoUrl' | 'coingeckoUrl'>> = {
  nvidia,
  'nvidia-xstocks': nvidia,
  tesla,
  'tesla-xstocks': tesla,
  apple,
  'apple-xstocks': apple,
  'microsoft-xstocks': microsoft,
  robinhood,
  'robinhood-xstocks': robinhood,
}

const ref = (slug: string, name: string, symbol: string): AssetRef => ({
  slug,
  name,
  symbol,
  logoUrl: verified[slug]?.logoUrl ?? null,
  coingeckoUrl: verified[slug]?.coingeckoUrl ?? null,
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

/** Fixture token ids predate the mint map; this maps the one name that differs. */
const TOKEN_STOCK_SLUG: Record<string, string> = { google: 'alphabet' }

/** The real mint-map wrapper behind a fixture token, so fixture mints are verified mints. */
function wrapperFor(token: StockToken): MintMapWrapper {
  const base = token.id.replace(/-(xstocks|ondo)$/, '')
  const slug = TOKEN_STOCK_SLUG[base] ?? base
  const wrapper = mintMapStock(slug)?.wrappers.find((entry) => entry.issuer === token.issuer)
  if (!wrapper) throw new Error(`Fixture token ${token.id} has no ${token.issuer} wrapper in the mint map`)
  return wrapper
}

function tokenRow(token: StockToken, observedAt: string): TokenizedStock {
  const ref_ = reference[token.id] ?? { underlyingPrice: null, marketSession: 'unknown' as const }
  return {
    token: ref(token.id, token.name, token.symbol),
    issuer: token.issuer ?? 'Unknown issuer',
    mint: wrapperFor(token).mint,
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
      volumeCoverage: { tokensWithData: stockTokens.length, tokensTotal: stockTokens.length },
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

/**
 * A mint-map stock with no sample data: a valid, empty detail envelope (nothing paired, every
 * figure unavailable) rather than a 404, so every exported page has something to render.
 */
function emptyDetail(slug: string): StonkDetailPayload | null {
  const entry = mintMapStock(slug)
  if (!entry) return null
  const wrapper = entry.wrappers[0]
  return {
    stock: ref(entry.slug, entry.name, entry.ticker),
    priceWrapper: wrapper
      ? {
          token: ref(`${entry.slug}-${slugify(wrapper.issuer)}`, entry.name, wrapper.symbol),
          mint: wrapper.mint,
          issuer: wrapper.issuer,
        }
      : null,
    price: null,
    change24h: null,
    memeMarketCap: null,
    volume24h: null,
    liquidity: null,
    totalPaired: 0,
    activity7d: null,
    coins: [],
  }
}

export function stonkDetailPayload(slug: string): StonkDetailPayload | null {
  const stock = stocks.find((entry) => entry.slug === slug)
  if (!stock) return emptyDetail(slug)
  const wrapper = stockTokens.find((token) => token.id.startsWith(`${stock.slug}-`))
  const priceWrapper = mintMapStock(stock.slug)?.wrappers[0]
  const coins = pairedCoins(stock)
  return {
    stock: stockRef(stock),
    priceWrapper: priceWrapper
      ? {
          token: wrapper
            ? ref(wrapper.id, wrapper.name, wrapper.symbol)
            : ref(`${stock.slug}-${slugify(priceWrapper.issuer)}`, stock.name, priceWrapper.symbol),
          mint: priceWrapper.mint,
          issuer: priceWrapper.issuer,
        }
      : null,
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
