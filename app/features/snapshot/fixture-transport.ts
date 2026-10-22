import { envelope, stonkDetailPayload, stonksPayload, tokenizedStocksPayload } from './fixtures'
import type { FixtureMode } from './modes'
import { SnapshotNotFoundError, snapshotPaths, type SnapshotTransport } from './transport'

export type FixtureTransport = SnapshotTransport & {
  setMode(mode: FixtureMode): void
  getMode(): FixtureMode
}

const STALE_AFTER_MS = 10 * 60_000

/**
 * A transport serving the sample data as contract envelopes. It returns plain JSON-shaped values
 * (round-tripped through JSON) so the parser is exercised exactly as it would be against HTTP.
 * `setMode` switches behaviour at any time; see `FIXTURE_MODES`.
 */
export function createFixtureTransport({
  mode: initialMode = 'ok',
  now = () => new Date(),
}: { mode?: FixtureMode; now?: () => Date } = {}): FixtureTransport {
  let mode = initialMode

  function build(path: string): unknown {
    const current = now()
    const age = mode === 'stale' ? STALE_AFTER_MS : 0
    const observedFrom = mode === 'unknown-age' ? null : new Date(current.getTime() - age).toISOString()
    const meta = { generatedAt: new Date(current.getTime() - age).toISOString(), observedFrom }
    const empty = mode === 'empty'

    let data: unknown
    if (path === snapshotPaths.tokenizedStocks) {
      data = empty
        ? {
            totals: { marketCap: null, volume24h: null, volumeCoverage: { tokensWithData: 0, tokensTotal: 0 } },
            tokens: [],
          }
        : tokenizedStocksPayload(meta.observedFrom ?? meta.generatedAt)
    } else if (path === snapshotPaths.stonks) {
      data = empty ? { stocks: [] } : stonksPayload()
    } else {
      const slug = path.startsWith('/v1/stonks/') ? decodeURIComponent(path.slice('/v1/stonks/'.length)) : ''
      const detail = stonkDetailPayload(slug)
      if (!detail) throw new SnapshotNotFoundError(path)
      data = empty ? { ...detail, totalPaired: 0, coins: [], activity7d: null, memeMarketCap: null } : detail
    }
    const base = envelope(path, data, meta)
    // Stale mode doubles as the partial-coverage demo: a long, live-proxy-sized list of notes.
    const coverage =
      mode === 'stale'
        ? {
            complete: false,
            notes: Array.from(
              { length: 10 },
              (_, i) =>
                `Source ${i + 1} returned a partial page; its pairs are excluded from totals until it recovers.`,
            ),
            unverifiedPairings: 3,
          }
        : base.coverage
    return JSON.parse(JSON.stringify({ ...base, coverage }))
  }

  return {
    setMode(next) {
      mode = next
    },
    getMode: () => mode,
    async fetchSnapshot(path) {
      if (mode === 'fail') throw new Error('Fixture transport is in fail mode')
      return build(path)
    },
    peekSnapshot(path) {
      if (mode === 'fail') return undefined
      try {
        return build(path)
      } catch {
        return undefined
      }
    },
  }
}
