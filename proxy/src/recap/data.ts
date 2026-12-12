import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import { weekWindow } from '../../../app/constants/week.ts'
import type { WeeklyRecapPayload } from '../contract.ts'
import type { MembershipState } from '../jobs/pairing.ts'
import type { Candle, GeckoTerminalClient } from '../upstream/geckoterminal.ts'

const population = 'We counted the main pool of each Solana pair we tracked at build time.'
const source = 'CoinGecko / GeckoTerminal'
const provenance = { start: z.iso.datetime(), end: z.iso.datetime(), source: z.literal(source) }
const stock = z.strictObject({
  ...provenance,
  stock: z.string().min(1),
  coins: z.int().positive(),
  volumeUsd: z.number().nonnegative().nullable(),
})
const move = z.strictObject({
  ...provenance,
  coin: z.string().min(1),
  stock: z.string().min(1),
  percent: z.number().nullable(),
})
export const weeklyRecap = z
  .strictObject({
    ...provenance,
    id: z.string(),
    population: z.literal(population),
    membershipAt: z.iso.datetime().nullable(),
    issues: z.array(z.string()),
    partial: z.boolean(),
    board: z.array(stock),
    moves: z.array(move),
    leader: stock.nullable(),
    quietest: stock.nullable(),
    gain: move.nullable(),
    drop: move.nullable(),
  })
  .refine((p) => {
    const w = weekWindow(p.id)
    if (p.start !== w.start || p.end !== w.end || p.partial !== Boolean(p.issues.length)) return false
    const stats = [...p.board, ...p.moves, p.leader, p.quietest, p.gain, p.drop]
    if (stats.some((s) => s && (s.start !== w.start || s.end !== w.end))) return false
    if (p.partial) return !p.leader && !p.quietest && !p.gain && !p.drop
    if (!p.membershipAt || !p.board.length || !p.moves.length) return false
    if (
      p.board.some(
        (row, i) =>
          row.volumeUsd === null ||
          row.volumeUsd > (p.board[i - 1]?.volumeUsd ?? Infinity) ||
          row.coins !== p.moves.filter((m) => m.stock === row.stock).length,
      )
    )
      return false
    if (p.moves.some((m, i) => m.percent === null || m.percent > (p.moves[i - 1]?.percent ?? Infinity))) return false
    return (
      isDeepStrictEqual(p.leader, p.board[0]) &&
      isDeepStrictEqual(p.quietest, p.board.at(-1)) &&
      isDeepStrictEqual(p.gain, p.moves.find((m) => m.percent! > 0) ?? null) &&
      isDeepStrictEqual(p.drop, p.moves.findLast((m) => m.percent! < 0) ?? null)
    )
  })

const HOURS = 168
const HOUR_SECONDS = 3600
const missing = { volume: null, percent: null }
function summarize(rows: Candle[], start: number) {
  const hours = new Map<number, Candle>()
  for (const row of rows) {
    if (row.ts < start || row.ts >= start + HOURS * HOUR_SECONDS) continue
    if (
      (row.ts - start) % HOUR_SECONDS !== 0 ||
      hours.has(row.ts) ||
      !Number.isFinite(row.volumeUsd) ||
      row.volumeUsd < 0
    )
      return missing
    hours.set(row.ts, row)
  }
  if (hours.size !== HOURS) return missing
  const volume = [...hours.values()].reduce((sum, c) => sum + c.volumeUsd, 0)
  const open = hours.get(start)?.open
  const close = hours.get(start + (HOURS - 1) * HOUR_SECONDS)?.close
  const percent = open && open > 0 && close && close > 0 ? (close / open - 1) * 100 : null
  return { volume, percent }
}

export async function buildRecap(
  id: string,
  now: Date,
  membership: Pick<MembershipState, 'computedAt' | 'entries'>,
  tickers: Map<string, string>,
  market: Pick<GeckoTerminalClient, 'poolHourlyOhlcv'> | null,
  maxAgeMs: number,
): Promise<WeeklyRecapPayload> {
  const window = { ...weekWindow(id), source } as const
  const start = Date.parse(window.start) / 1000
  const until = Math.min(start + HOURS * HOUR_SECONDS, Math.floor(now.getTime() / (HOUR_SECONDS * 1000)) * HOUR_SECONDS)
  const issues: string[] = []
  const age = now.getTime() - Date.parse(membership.computedAt ?? '')
  const fresh = age >= 0 && age <= maxAgeMs
  if (!fresh) issues.push('Missing or stale pair membership')
  if (!membership.entries.length) issues.push('Empty board')
  if (until < start + HOURS * HOUR_SECONDS) issues.push('Week still open')
  if (!market) issues.push('CoinGecko disabled')
  const groups = new Map<string, (number | null)[]>()
  const moves: WeeklyRecapPayload['moves'] = []
  const seen = new Set<string>()
  for (const entry of fresh ? membership.entries : []) {
    const stock = tickers.get(entry.stockSlug)
    if (!stock || seen.has(entry.poolAddress)) {
      issues.push('Unknown stock or duplicate pool')
      continue
    }
    seen.add(entry.poolAddress)
    // Request one extra bucket in case the provider includes the upper boundary.
    const candles =
      market && until > start
        ? await market.poolHourlyOhlcv(entry.poolAddress, entry.candidateSide, HOURS + 1, until).catch(() => [])
        : []
    const { volume, percent } = summarize(candles, start)
    if (volume === null || percent === null)
      issues.push(`${stock} / ${entry.symbol} missing ${volume === null ? 'hourly coverage' : 'boundary price'}`)
    const volumes = groups.get(stock) ?? []
    volumes.push(volume)
    groups.set(stock, volumes)
    moves.push({ ...window, stock, coin: entry.symbol, percent })
  }
  const board = [...groups]
    .map(([stock, volumes]) => ({
      ...window,
      stock,
      coins: volumes.length,
      volumeUsd: volumes.every((v) => v !== null) ? volumes.reduce((a, b) => a + b, 0) : null,
    }))
    .sort((a, b) => (b.volumeUsd ?? -1) - (a.volumeUsd ?? -1) || a.stock.localeCompare(b.stock))
  moves.sort((a, b) => (b.percent ?? -Infinity) - (a.percent ?? -Infinity))
  const ranked = issues.length === 0
  return weeklyRecap.parse({
    ...window,
    id,
    population,
    membershipAt: fresh ? membership.computedAt : null,
    issues,
    partial: !ranked,
    board,
    moves,
    leader: ranked ? board[0] : null,
    quietest: ranked ? board.at(-1) : null,
    gain: ranked ? (moves.find((m) => (m.percent ?? 0) > 0) ?? null) : null,
    drop: ranked ? (moves.findLast((m) => (m.percent ?? 0) < 0) ?? null) : null,
  })
}
