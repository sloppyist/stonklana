import { chartMove, priceHighlight, pairKey, stockKey, tokenKey, volumeHighlight } from '../../shared/watchlist.ts'
import type { StonkDetailPayload, StonksPayload, TokenizedStocksPayload } from '../contract.ts'
import type { Envelope, Publisher } from '../publish.ts'
import { stonkSnapshotName } from './stonks.ts'
import { TOKENIZED_STOCKS_SNAPSHOT } from './tokenized-stocks.ts'

function fresh(snapshot: Envelope<unknown> | null, at: Date) {
  return snapshot?.observedFrom && at.getTime() - Date.parse(snapshot.observedFrom) <= 2 * (snapshot.refreshIntervalMs || 120_000)
}

const symbol = (s: string) => s.replace(/[\p{Cc}\p{Cf}]/gu, '').slice(0, 16)
const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', notation: 'compact', maximumFractionDigits: 1 })

// Only read known snapshot paths. Share each detail read across all recipients.
export async function weeklyHighlights(publisher: Publisher, board: StonksPayload, keys: Set<string>, at: Date) {
  const highlights = new Map<string, string>()
  if (!keys.size) return highlights
  const pairs = new Set([...keys].filter((key) => key.startsWith('pair/')).map((key) => key.split('/')[1]))
  for (const row of board.stocks) {
    const { stock } = row
    const volume = volumeHighlight(row, usd.format)
    if (volume !== null) highlights.set(stockKey(stock.slug), `${symbol(stock.symbol)} ${volume}`)
    if (!pairs.has(stock.slug)) continue
    const detail = await publisher.readEnvelope<StonkDetailPayload>(stonkSnapshotName(stock.slug))
    if (!detail || !fresh(detail, at)) continue
    for (const coin of detail.data.coins) {
      const move = priceHighlight(coin.weekMove, coin.change24h)
      if (move) highlights.set(pairKey(stock.slug, coin), `${symbol(coin.coin.symbol)}/${symbol(stock.symbol)} ${move}`)
    }
  }
  if ([...keys].some((key) => key.startsWith('token/'))) {
    const tokens = await publisher.readEnvelope<TokenizedStocksPayload>(TOKENIZED_STOCKS_SNAPSHOT)
    if (tokens && fresh(tokens, at)) {
      for (const row of tokens.data.tokens) {
        const move = priceHighlight(chartMove(row.sparkline7d), row.change24h, true)
        if (move !== null) highlights.set(tokenKey(row.mint), `${symbol(row.token.symbol)} ${move}`)
      }
    }
  }
  return highlights
}

export function watchlistBody(keys: string[], highlights: Map<string, string>) {
  const lines = keys.map((key) => highlights.get(key)).filter((line): line is string => !!line)
  if (!lines.length) return null
  return lines.slice(0, 3).join(' · ') + (lines.length > 3 ? ` · +${lines.length - 3} more` : '')
}
