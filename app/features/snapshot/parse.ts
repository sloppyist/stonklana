import type {
  AssetRef,
  Coverage,
  DataSource,
  Envelope,
  MarketSession,
  RowSource,
  StonkDetailPayload,
  StonksPayload,
  TokenizedStocksPayload,
} from './types'

/** Thrown for any payload that does not match the contract. The message names the offending path. */
export class SnapshotParseError extends Error {
  constructor(path: string, problem: string) {
    super(`Malformed snapshot at ${path}: ${problem}`)
    this.name = 'SnapshotParseError'
  }
}

type Rec = Record<string, unknown>

const fail = (path: string, problem: string): never => {
  throw new SnapshotParseError(path, problem)
}

function rec(value: unknown, path: string): Rec {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) fail(path, 'expected an object')
  return value as Rec
}

function list<T>(value: unknown, path: string, item: (entry: unknown, path: string) => T): T[] {
  if (!Array.isArray(value)) fail(path, 'expected an array')
  return (value as unknown[]).map((entry, index) => item(entry, `${path}[${index}]`))
}

function str(value: unknown, path: string): string {
  if (typeof value !== 'string') fail(path, 'expected a string')
  return value as string
}

function nullableStr(value: unknown, path: string): string | null {
  return value === null ? null : str(value, path)
}

function bool(value: unknown, path: string): boolean {
  if (typeof value !== 'boolean') fail(path, 'expected a boolean')
  return value as boolean
}

/** A finite number. Strings, NaN and Infinity are rejected rather than coerced. */
function num(value: unknown, path: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) fail(path, 'expected a finite number')
  return value as number
}

/** Metrics: a finite number or an explicit `null`. `null` is passed through, never turned into 0. */
function metric(value: unknown, path: string): number | null {
  return value === null ? null : num(value, path)
}

function series(value: unknown, path: string): number[] {
  return list(value, path, num)
}

function nullableSeries(value: unknown, path: string): number[] | null {
  return value === null ? null : series(value, path)
}

function iso(value: unknown, path: string): string {
  const text = str(value, path)
  if (Number.isNaN(Date.parse(text))) fail(path, 'expected an ISO 8601 timestamp')
  return text
}

function nullableIso(value: unknown, path: string): string | null {
  return value === null ? null : iso(value, path)
}

const sessions: readonly MarketSession[] = ['open', 'closed', 'halted', 'unknown']

function session(value: unknown, path: string): MarketSession {
  if (!sessions.includes(value as MarketSession)) fail(path, `expected one of ${sessions.join(', ')}`)
  return value as MarketSession
}

const dataSources: readonly DataSource[] = ['coingecko', 'dexscreener']
const rowSources: readonly RowSource[] = ['coingecko', 'dexscreener', 'mixed']

/** Optional additions to the contract: absent (older proxy) is fine; present must be well-formed. */
function optionalSources(value: unknown, path: string): { sources?: DataSource[] } {
  if (value === undefined) return {}
  return {
    sources: list(value, path, (entry, p) => {
      if (!dataSources.includes(entry as DataSource)) fail(p, `expected one of ${dataSources.join(', ')}`)
      return entry as DataSource
    }),
  }
}

function optionalInterval(value: unknown, path: string): { refreshIntervalMs?: number } {
  if (value === undefined) return {}
  const ms = num(value, path)
  if (!(ms > 0)) fail(path, 'expected a positive number of milliseconds')
  return { refreshIntervalMs: ms }
}

function optionalRowSource(e: Rec, path: string): { source?: RowSource; dexscreenerUrl?: string | null } {
  const out: { source?: RowSource; dexscreenerUrl?: string | null } = {}
  if (e.source !== undefined) {
    if (!rowSources.includes(e.source as RowSource)) fail(`${path}.source`, `expected one of ${rowSources.join(', ')}`)
    out.source = e.source as RowSource
  }
  if (e.dexscreenerUrl !== undefined) out.dexscreenerUrl = nullableStr(e.dexscreenerUrl, `${path}.dexscreenerUrl`)
  return out
}

function asset(value: unknown, path: string): AssetRef {
  const o = rec(value, path)
  return {
    slug: str(o.slug, `${path}.slug`),
    name: str(o.name, `${path}.name`),
    symbol: str(o.symbol, `${path}.symbol`),
    logoUrl: nullableStr(o.logoUrl, `${path}.logoUrl`),
    coingeckoUrl: nullableStr(o.coingeckoUrl, `${path}.coingeckoUrl`),
  }
}

function coverage(value: unknown, path: string): Coverage {
  const o = rec(value, path)
  return {
    complete: bool(o.complete, `${path}.complete`),
    notes: list(o.notes, `${path}.notes`, str),
    unverifiedPairings: num(o.unverifiedPairings, `${path}.unverifiedPairings`),
  }
}

/** Validates the envelope and hands `data` to the payload parser. */
export function parseEnvelope<T>(raw: unknown, parseData: (data: unknown, path: string) => T): Envelope<T> {
  const o = rec(raw, 'envelope')
  return {
    snapshotId: str(o.snapshotId, 'snapshotId'),
    generatedAt: iso(o.generatedAt, 'generatedAt'),
    observedFrom: nullableIso(o.observedFrom, 'observedFrom'),
    coverage: coverage(o.coverage, 'coverage'),
    ...optionalSources(o.sources, 'sources'),
    ...optionalInterval(o.refreshIntervalMs, 'refreshIntervalMs'),
    data: parseData(o.data, 'data'),
  }
}

export function parseStonksPayload(raw: unknown, path = 'data'): StonksPayload {
  const o = rec(raw, path)
  return {
    stocks: list(o.stocks, `${path}.stocks`, (entry, p) => {
      const e = rec(entry, p)
      return {
        stock: asset(e.stock, `${p}.stock`),
        change24h: metric(e.change24h, `${p}.change24h`),
        memeMarketCap: metric(e.memeMarketCap, `${p}.memeMarketCap`),
        volume24h: metric(e.volume24h, `${p}.volume24h`),
        volumeGrowth24h: metric(e.volumeGrowth24h, `${p}.volumeGrowth24h`),
        liquidity: metric(e.liquidity, `${p}.liquidity`),
        pairCount: num(e.pairCount, `${p}.pairCount`),
        topMemes: list(e.topMemes, `${p}.topMemes`, asset),
        activity7d: nullableSeries(e.activity7d, `${p}.activity7d`),
      }
    }),
  }
}

function priceWrapper(value: unknown, path: string) {
  if (value === null) return null
  const o = rec(value, path)
  return {
    token: asset(o.token, `${path}.token`),
    mint: str(o.mint, `${path}.mint`),
    issuer: str(o.issuer, `${path}.issuer`),
  }
}

export function parseStonkDetailPayload(raw: unknown, path = 'data'): StonkDetailPayload {
  const o = rec(raw, path)
  return {
    stock: asset(o.stock, `${path}.stock`),
    priceWrapper: priceWrapper(o.priceWrapper, `${path}.priceWrapper`),
    price: metric(o.price, `${path}.price`),
    change24h: metric(o.change24h, `${path}.change24h`),
    memeMarketCap: metric(o.memeMarketCap, `${path}.memeMarketCap`),
    volume24h: metric(o.volume24h, `${path}.volume24h`),
    liquidity: metric(o.liquidity, `${path}.liquidity`),
    totalPaired: num(o.totalPaired, `${path}.totalPaired`),
    activity7d: nullableSeries(o.activity7d, `${path}.activity7d`),
    coins: list(o.coins, `${path}.coins`, (entry, p) => {
      const e = rec(entry, p)
      return {
        coin: asset(e.coin, `${p}.coin`),
        price: metric(e.price, `${p}.price`),
        change24h: metric(e.change24h, `${p}.change24h`),
        volume24h: metric(e.volume24h, `${p}.volume24h`),
        liquidity: metric(e.liquidity, `${p}.liquidity`),
        holders: metric(e.holders, `${p}.holders`),
        ...(e.weekMove !== undefined ? { weekMove: metric(e.weekMove, `${p}.weekMove`) } : {}),
        marketCap: metric(e.marketCap, `${p}.marketCap`),
        sparkline7d: series(e.sparkline7d, `${p}.sparkline7d`),
        ...optionalRowSource(e, p),
        ...(e.mint !== undefined ? { mint: str(e.mint, `${p}.mint`) } : {}),
      }
    }),
  }
}

function volumeCoverage(value: unknown, path: string) {
  const o = rec(value, path)
  const tokensWithData = num(o.tokensWithData, `${path}.tokensWithData`)
  const tokensTotal = num(o.tokensTotal, `${path}.tokensTotal`)
  if (tokensWithData < 0 || tokensWithData > tokensTotal) fail(path, 'expected 0 <= tokensWithData <= tokensTotal')
  return { tokensWithData, tokensTotal }
}

export function parseTokenizedStocksPayload(raw: unknown, path = 'data'): TokenizedStocksPayload {
  const o = rec(raw, path)
  const totals = rec(o.totals, `${path}.totals`)
  return {
    totals: {
      marketCap: metric(totals.marketCap, `${path}.totals.marketCap`),
      volume24h: metric(totals.volume24h, `${path}.totals.volume24h`),
      volumeCoverage: volumeCoverage(totals.volumeCoverage, `${path}.totals.volumeCoverage`),
    },
    tokens: list(o.tokens, `${path}.tokens`, (entry, p) => {
      const e = rec(entry, p)
      return {
        token: asset(e.token, `${p}.token`),
        issuer: str(e.issuer, `${p}.issuer`),
        mint: str(e.mint, `${p}.mint`),
        underlyingPrice: metric(e.underlyingPrice, `${p}.underlyingPrice`),
        underlyingObservedAt: nullableIso(e.underlyingObservedAt, `${p}.underlyingObservedAt`),
        marketSession: session(e.marketSession, `${p}.marketSession`),
        price: metric(e.price, `${p}.price`),
        change24h: metric(e.change24h, `${p}.change24h`),
        marketCap: metric(e.marketCap, `${p}.marketCap`),
        volume24h: metric(e.volume24h, `${p}.volume24h`),
        sparkline7d: series(e.sparkline7d, `${p}.sparkline7d`),
        ...optionalRowSource(e, p),
      }
    }),
  }
}
