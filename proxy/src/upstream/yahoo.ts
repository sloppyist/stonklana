import type { HttpClient } from './http.ts'

export const YAHOO_BASE = 'https://query1.finance.yahoo.com'

export type EquityQuote = { price: number; observedAt: string }

/** Yahoo's symbol spelling: share classes use a dash (BRK.B -> BRK-B). */
export const yahooSymbol = (symbol: string) => symbol.replace(/\./g, '-')

/**
 * Parses a v8/finance/chart response into the last regular-session print and its time
 * (`regularMarketPrice` / `regularMarketTime`). Returns null if either is missing or invalid.
 * Unofficial and not licensed for redistribution: PRIVATE BETA ONLY (spike D3/D4).
 */
export function parseYahooChart(raw: unknown): EquityQuote | null {
  const meta = (raw as { chart?: { result?: { meta?: Record<string, unknown> }[] | null } } | null)?.chart?.result?.[0]?.meta
  if (!meta) return null
  const price = meta.regularMarketPrice
  const time = meta.regularMarketTime
  if (typeof price !== 'number' || !Number.isFinite(price) || price <= 0) return null
  if (typeof time !== 'number' || !Number.isFinite(time) || time <= 0) return null
  return { price, observedAt: new Date(time * 1000).toISOString() }
}

export type YahooClient = { quote(symbol: string): Promise<EquityQuote | null> }

export function createYahooClient(http: HttpClient, baseUrl = YAHOO_BASE): YahooClient {
  return {
    async quote(symbol) {
      const query = new URLSearchParams({ range: '5d', interval: '1d' })
      const url = `${baseUrl}/v8/finance/chart/${encodeURIComponent(yahooSymbol(symbol))}?${query}`
      return parseYahooChart(await http.getJson(url))
    },
  }
}
