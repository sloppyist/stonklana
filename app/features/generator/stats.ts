import { usd } from '@/constants/theme'
import { isMissing, sortNullsLast } from '@/features/market/numbers'
import { staleAfterMs } from '@/features/market/snapshot-state'
import type {
  Envelope,
  RowSource,
  StonkDetailPayload,
  StonksPayload,
  TokenizedStocksPayload,
} from '@/features/snapshot/types'

type Snapshot = Envelope<StonkDetailPayload>
type Input = {
  detail: Snapshot
  coinSlug?: string
  board?: Envelope<StonksPayload>
  wrappers?: Envelope<TokenizedStocksPayload>
  now: number | null
}

export type Stat = {
  label: string
  value: string
  asset: string
  window: string
  source: string
}

function fresh<T>(data: Envelope<T> | undefined, now: number | null): data is Envelope<T> {
  if (!data?.observedFrom || now === null) return false
  const age = now - Date.parse(data.observedFrom)
  return age >= 0 && age <= staleAfterMs(data.refreshIntervalMs)
}

function supplier(snapshot: Envelope<unknown>, row?: RowSource) {
  const source =
    row ?? (snapshot.sources?.length === 1 ? snapshot.sources[0] : snapshot.sources?.length ? 'mixed' : 'coingecko')
  return source === 'mixed' ? 'CoinGecko + DexScreener' : source === 'dexscreener' ? 'DexScreener' : 'CoinGecko'
}

function quantity(n: number) {
  return Math.abs(n) >= 1e9 || (n !== 0 && Math.abs(n) < 0.01) ? n.toExponential(2) : n.toFixed(2)
}

const change = (n: number) => (n > 0 ? '+' : '') + quantity(n) + '%'
const dollars = (n: number) => (n >= 1e14 || (n > 0 && n < 0.000001) ? '$' + n.toExponential(2) : usd(n))

/** All figures and their scopes are derived here. Never use the carry-filled coin sparkline for returns. */
export function imageStats({ detail, board, wrappers, coinSlug, now }: Input): Stat[] {
  if (!fresh(detail, now)) return []
  const { stock, coins, priceWrapper, activity7d } = detail.data
  const result: Stat[] = []
  function add(
    snapshot: Envelope<unknown>,
    asset: string,
    label: string,
    value: number | null | undefined,
    format: (n: number) => string,
    window: string,
    source = supplier(snapshot),
  ) {
    if (isMissing(value)) return
    const stamp = snapshot.generatedAt.slice(0, 16).replace('T', ' ')
    result.push({ asset, label, value: format(value), source, window: `${window} · ${stamp} UTC` })
  }

  if (coinSlug !== undefined) {
    const coin = coins.find((c) => c.coin.slug === coinSlug)
    if (!coin) return []
    const name = `${coin.coin.symbol} / ${stock.symbol}`
    const source = supplier(detail, coin.source)
    // Week move comes from GeckoTerminal pool OHLCV (proxy pairing-history), not CoinGecko.
    add(detail, name, 'Week move', coin.weekMove, change, '7d · hourly closes', 'GeckoTerminal')
    if (priceWrapper && coin.change24h !== null && detail.data.change24h !== null) {
      add(
        detail,
        `${coin.coin.symbol} vs ${priceWrapper.token.symbol}`,
        'Coin vs stock gap',
        coin.change24h - detail.data.change24h,
        (n) => change(n).replace('%', ' pp'),
        '24h · coin minus wrapper',
      )
    }
    add(detail, name, 'Market cap', coin.marketCap, dollars, 'Token snapshot', source)
    add(detail, name, '24h volume', coin.volume24h, dollars, 'Main pool · 24h', source)
    return result
  }

  if (priceWrapper && fresh(wrappers, now)) {
    const row = wrappers.data.tokens.find((token) => token.mint === priceWrapper.mint)
    if (row) {
      // Wrapper sparklines lack timestamps, so they cannot establish a seven-day return.
      add(
        wrappers,
        row.token.symbol,
        'Market cap',
        row.marketCap,
        dollars,
        'All chains · snapshot',
        supplier(wrappers, row.source),
      )
      add(
        wrappers,
        row.token.symbol,
        '24h volume',
        row.volume24h,
        dollars,
        'Solana wrapper · 24h',
        supplier(wrappers, row.source),
      )
    }
  }
  if (fresh(board, now)) {
    const ranked = sortNullsLast(board.data.stocks, (row) => row.volume24h)
    const index = ranked.findIndex((row) => row.stock.slug === stock.slug)
    const row = ranked[index]
    if (row) {
      if (!isMissing(row.volume24h))
        add(board, stock.symbol, 'Board rank', index + 1, (n) => '#' + n, '24h paired volume')
      add(board, stock.symbol, 'Paired coins', row.pairCount, String, 'Tracked pairs')
    }
  }
  if (activity7d?.length === 7 && activity7d.every((v) => Number.isFinite(v) && v >= 0)) {
    const usual = activity7d.slice(0, 6).reduce((total, volume) => total + volume, 0) / 6
    if (usual > 0)
      add(
        detail,
        stock.symbol,
        'Volume vs usual',
        activity7d[6] / usual,
        (n) => quantity(n) + '×',
        'Pairs · 24h vs prior 6d avg',
      )
  }
  return result
}

// Manual entries are user content. Future AI data search has no UI or requests yet.
export function customStat(asset: string, value: string, context: string): Stat | undefined {
  if (!value.trim()) return undefined
  return {
    asset,
    label: 'Custom',
    value: value.trim(),
    window: context.trim() || 'User-entered stat',
    source: 'CoinGecko',
  }
}

export function credit(stat: Stat) {
  return 'Powered by ' + stat.source + ' + UGC' + (stat.label === 'Custom' ? ' · User-entered stat' : '')
}
