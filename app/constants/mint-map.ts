import data from './mint-map.json'

/**
 * The supported universe: stocks and their verified Solana wrapper mints. See `mint-map.md` for
 * how to edit it and the build-time coupling a maintainer must know about.
 */
export type MintMapWrapper = {
  mint: string
  symbol: string
  /** Display issuer name: 'xStocks' | 'Ondo' | 'PreStocks' | ... */
  issuer: string
  coingeckoId: string | null
  /** Independent sources this mint was checked against. */
  verifiedBy: string[]
}

export type MintMapStock = {
  /** Stable, lowercase, url-safe; drives `/stonks/[slug]`. */
  slug: string
  name: string
  ticker: string
  /** Underlying listing symbol for an equity reference feed, or null (pre-IPO / unlisted). */
  equitySymbol: string | null
  wrappers: MintMapWrapper[]
}

export type MintMap = {
  version: number
  updatedAt: string
  notes: string
  stocks: MintMapStock[]
}

export const mintMap: MintMap = data

export const mintMapSlugs: string[] = mintMap.stocks.map((stock) => stock.slug)

export function mintMapStock(slug: string): MintMapStock | undefined {
  return mintMap.stocks.find((stock) => stock.slug === slug)
}
