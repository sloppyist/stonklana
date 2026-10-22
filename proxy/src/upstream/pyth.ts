import type { HttpClient } from './http.ts'

export const HERMES_BASE = 'https://hermes.pyth.network'

export type MarketHours = {
  isOpen: boolean
  /** Unix seconds. */
  nextOpen: number | null
  nextClose: number | null
}

/**
 * Pyth Hermes `price_feeds?asset_type=equity` (keyless, ~700 KB): `market_hours` per US equity
 * feed, keyed by display symbol. Only the regular `Equity.US.*` listings are used (the 24/7
 * `Equity.Index.*` feeds carry the same hours but are not the primary listing).
 * Prices are NOT fetched: Hermes price endpoints need a paid key (spike D3).
 */
export function parseMarketHours(raw: unknown): Map<string, MarketHours> {
  const out = new Map<string, MarketHours>()
  if (!Array.isArray(raw)) return out
  for (const item of raw) {
    const feed = item as { market_hours?: Record<string, unknown>; attributes?: Record<string, unknown> } | null
    const symbol = feed?.attributes?.symbol
    const display = feed?.attributes?.display_symbol
    const hours = feed?.market_hours
    if (typeof symbol !== 'string' || !symbol.startsWith('Equity.US.') || typeof display !== 'string' || !hours) continue
    if (typeof hours.is_open !== 'boolean') continue
    const secs = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null)
    out.set(display.toUpperCase(), { isOpen: hours.is_open, nextOpen: secs(hours.next_open), nextClose: secs(hours.next_close) })
  }
  return out
}

export type PythClient = { marketHours(): Promise<Map<string, MarketHours>> }

export function createPythClient(http: HttpClient, baseUrl = HERMES_BASE): PythClient {
  return {
    async marketHours() {
      return parseMarketHours(await http.getJson(`${baseUrl}/v2/price_feeds?asset_type=equity`))
    },
  }
}
