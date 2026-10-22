import { readFile } from 'node:fs/promises'

/** The supported universe (app/constants/mint-map.json). Tokenized Stocks = one row per wrapper. */
export type Wrapper = {
  mint: string
  symbol: string
  issuer: string
  /** Verified CoinGecko coin id, or null when none is known (the row then has no price data). */
  coingeckoId: string | null
  verifiedBy: string[]
}

export type MintMapStock = {
  slug: string
  name: string
  ticker: string
  /** Underlying equity symbol (Yahoo/Pyth), or null when unmapped. */
  equitySymbol: string | null
  wrappers: Wrapper[]
}

export type MintMap = {
  version: number
  updatedAt: string
  notes: string
  stocks: MintMapStock[]
}

const BASE58_MINT = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/
const COIN_ID = /^[a-z0-9][a-z0-9._-]*$/

function fail(path: string, problem: string): never {
  throw new Error(`Invalid mint map at ${path}: ${problem}`)
}

export function parseMintMap(raw: unknown): MintMap {
  if (typeof raw !== 'object' || raw === null) fail('$', 'expected an object')
  const o = raw as Record<string, unknown>
  if (!Array.isArray(o.stocks)) fail('stocks', 'expected an array')
  const mints = new Set<string>()
  const slugs = new Set<string>()
  const stocks = (o.stocks as unknown[]).map((entry, i): MintMapStock => {
    const p = `stocks[${i}]`
    const s = entry as Record<string, unknown>
    if (typeof s?.slug !== 'string' || !s.slug) fail(`${p}.slug`, 'expected a non-empty string')
    if (slugs.has(s.slug as string)) fail(`${p}.slug`, `duplicate slug ${String(s.slug)}`)
    slugs.add(s.slug as string)
    if (typeof s.name !== 'string') fail(`${p}.name`, 'expected a string')
    if (typeof s.ticker !== 'string') fail(`${p}.ticker`, 'expected a string')
    if (s.equitySymbol !== null && typeof s.equitySymbol !== 'string') fail(`${p}.equitySymbol`, 'expected string|null')
    if (!Array.isArray(s.wrappers)) fail(`${p}.wrappers`, 'expected an array')
    const wrappers = (s.wrappers as unknown[]).map((w, j): Wrapper => {
      const wp = `${p}.wrappers[${j}]`
      const x = w as Record<string, unknown>
      if (typeof x?.mint !== 'string' || !BASE58_MINT.test(x.mint)) fail(`${wp}.mint`, 'expected a base58 mint address')
      if (mints.has(x.mint as string)) fail(`${wp}.mint`, 'mint appears twice in the map')
      mints.add(x.mint as string)
      if (typeof x.symbol !== 'string') fail(`${wp}.symbol`, 'expected a string')
      if (typeof x.issuer !== 'string') fail(`${wp}.issuer`, 'expected a string')
      if (x.coingeckoId !== null && (typeof x.coingeckoId !== 'string' || !COIN_ID.test(x.coingeckoId))) {
        fail(`${wp}.coingeckoId`, 'expected a CoinGecko id (lowercase slug) or null')
      }
      const verifiedBy = Array.isArray(x.verifiedBy) ? (x.verifiedBy as unknown[]).map(String) : []
      return {
        mint: x.mint as string,
        symbol: x.symbol as string,
        issuer: x.issuer as string,
        coingeckoId: x.coingeckoId as string | null,
        verifiedBy,
      }
    })
    return {
      slug: s.slug as string,
      name: s.name as string,
      ticker: s.ticker as string,
      equitySymbol: s.equitySymbol as string | null,
      wrappers,
    }
  })
  return {
    version: typeof o.version === 'number' ? o.version : 0,
    updatedAt: typeof o.updatedAt === 'string' ? o.updatedAt : '',
    notes: typeof o.notes === 'string' ? o.notes : '',
    stocks,
  }
}

export async function loadMintMap(path: string): Promise<MintMap> {
  let text: string
  try {
    text = await readFile(path, 'utf8')
  } catch (error) {
    throw new Error(`Cannot read the mint map at ${path} (set MINT_MAP_PATH): ${(error as Error).message}`)
  }
  return parseMintMap(JSON.parse(text))
}

export type WrapperRow = { stock: MintMapStock; wrapper: Wrapper }

/** One entry per wrapper, in map order. */
export function wrapperRows(map: MintMap): WrapperRow[] {
  return map.stocks.flatMap((stock) => stock.wrappers.map((wrapper) => ({ stock, wrapper })))
}
