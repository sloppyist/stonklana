import { errorMessage, silentLogger, type Logger } from './log.ts'
import type { PythClient } from './upstream/pyth.ts'
import type { YahooClient } from './upstream/yahoo.ts'

export type MarketSession = 'open' | 'closed' | 'unknown'

export type UnderlyingReading = {
  price: number | null
  observedAt: string | null
  session: MarketSession
}

export type UnderlyingResult = {
  /** Keyed by equity symbol as written in the mint map. Symbols missing from the map are unknown. */
  readings: Map<string, UnderlyingReading>
  /** Human-readable problems to record in coverage.notes; empty when nothing went wrong. */
  notes: string[]
}

/**
 * Pluggable underlying-equity feed. The default is OFF (`none`): `underlyingPrice: null`,
 * `marketSession: 'unknown'`. The Yahoo/Pyth feed is for private testing ONLY: Yahoo's terms
 * forbid redistribution and Pyth equity feeds are private-beta (spike D3/D4). It must stay off for
 * any public release until replaced by a licensed feed.
 */
export type UnderlyingFeed = {
  readonly name: string
  fetch(symbols: string[]): Promise<UnderlyingResult>
}

export const noUnderlyingFeed: UnderlyingFeed = {
  name: 'none',
  async fetch() {
    return { readings: new Map(), notes: [] }
  },
}

export type YahooPythOptions = {
  yahoo: YahooClient
  pyth: PythClient
  now?: () => number
  log?: Logger
  /** How long a quote fetched while the market is closed stays valid (a closed market does not move). */
  closedQuoteTtlMs?: number
}

/**
 * Yahoo chart (price + regularMarketTime, one request per symbol) and Pyth Hermes market hours
 * (one ~700 KB request, cached until the next open/close transition). A quote fetched while the
 * session is closed is reused for `closedQuoteTtlMs` so a snapshot costs ~0 Yahoo calls overnight.
 */
export function createYahooPythFeed(options: YahooPythOptions): UnderlyingFeed {
  const now = options.now ?? Date.now
  const log = options.log ?? silentLogger
  const closedTtl = options.closedQuoteTtlMs ?? 30 * 60_000
  let hours: { map: Awaited<ReturnType<PythClient['marketHours']>>; validUntil: number } | null = null
  const quotes = new Map<string, { price: number; observedAt: string; fetchedAt: number; session: MarketSession }>()

  const sessionOf = (symbol: string, at: number): MarketSession => {
    const h = hours?.map.get(symbol.toUpperCase().replace(/-/g, '.')) ?? hours?.map.get(symbol.toUpperCase())
    if (!h) return 'unknown'
    // The list is a point-in-time reading. Flip it only across a known transition; past one, it is stale.
    const s = at / 1000
    const transition = h.isOpen ? h.nextClose : h.nextOpen
    if (transition !== null && s >= transition) return 'unknown'
    return h.isOpen ? 'open' : 'closed'
  }

  return {
    name: 'yahoo+pyth',
    async fetch(symbols) {
      const notes: string[] = []
      const t = now()
      if (!hours || t >= hours.validUntil) {
        try {
          const map = await options.pyth.marketHours()
          const transitions = [...map.values()].flatMap((h) => (h.isOpen ? h.nextClose : h.nextOpen) ?? [])
          const soonest = transitions.length ? Math.min(...transitions) * 1000 : t + 60 * 60_000
          hours = { map, validUntil: Math.min(soonest, t + 60 * 60_000) }
        } catch (error) {
          hours = null
          notes.push('Market-session feed unavailable: sessions reported as unknown.')
          log.warn('underlying.session_failed', { error: errorMessage(error) })
        }
      }
      const readings = new Map<string, UnderlyingReading>()
      let failed = 0
      for (const symbol of new Set(symbols)) {
        const session = sessionOf(symbol, t)
        const cached = quotes.get(symbol)
        let quote = cached && cached.session === 'closed' && session === 'closed' && t - cached.fetchedAt < closedTtl ? cached : null
        if (!quote) {
          try {
            const q = await options.yahoo.quote(symbol)
            if (q) {
              quote = { ...q, fetchedAt: t, session }
              quotes.set(symbol, quote)
            } else {
              failed += 1
            }
          } catch (error) {
            failed += 1
            log.warn('underlying.quote_failed', { symbol, error: errorMessage(error) })
          }
        }
        readings.set(symbol, { price: quote?.price ?? null, observedAt: quote?.observedAt ?? null, session })
      }
      if (failed > 0) notes.push(`Underlying equity price unavailable for ${failed} of ${new Set(symbols).size} symbols.`)
      return { readings, notes }
    },
  }
}
