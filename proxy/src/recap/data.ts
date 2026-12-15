import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import { weekWindow } from '../../shared/week.ts'
import type { WeeklyRecapPayload } from '../contract.ts'
import type { MembershipState } from '../jobs/pairing.ts'
import { UpstreamError } from '../upstream/http.ts'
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
  volumeUsd: z.number().nonnegative().nullable(),
  percent: z.number().nullable(),
  lastFour: z.number().optional(),
  daily: z.array(z.number().nullable()).length(7).optional(),
})
const tokenized = z.strictObject({
  ticker: z.string().min(1),
  name: z.string().min(1),
  sample: z
    .strictObject({
      event: z
        .strictObject({ at: z.iso.datetime(), percent: z.number(), volumeUsd: z.number().nonnegative() })
        .optional(),
      symbol: z.string().min(1),
      mint: z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/),
      pool: z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/),
      percent: z.number(),
      volumeUsd: z.number().nonnegative(),
    })
    .nullable(),
})
export const weeklyRecap = z
  .strictObject({
    ...provenance,
    id: z.string(),
    population: z.literal(population),
    market: z.array(tokenized).min(1).optional(),
    scan: z
      .strictObject({
        scanned: z.int().nonnegative(),
        eligible: z.int().nonnegative(),
        truncated: z.int().nonnegative(),
      })
      .nullable(),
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
    if (p.market) {
      const times = p.market.flatMap((r) => (r.sample?.event ? [Date.parse(r.sample.event.at)] : []))
      if (
        new Set(times).size > 1 ||
        times.some((t) => t % 3600000 !== 0 || t < Date.parse(w.start) || t > Date.parse(w.end))
      )
        return false
      if (new Set(p.market.map((r) => r.ticker)).size !== p.market.length) return false
      if (!p.partial && p.market.some((r) => !r.sample)) return false
    }
    const stats = [...p.board, ...p.moves, p.leader, p.quietest, p.gain, p.drop]
    if (stats.some((s) => s && (s.start !== w.start || s.end !== w.end))) return false
    if (p.partial) return !p.leader && !p.quietest && !p.gain && !p.drop
    if (!p.membershipAt || !p.board.length || !p.moves.length) return false
    if (p.moves.some((m) => m.volumeUsd === null) || !isDeepStrictEqual(p.board, boardFor(p.moves, w))) return false
    if (p.moves.some((m, i) => m.percent === null || m.percent > (p.moves[i - 1]?.percent ?? Infinity))) return false
    return (
      isDeepStrictEqual(p.leader, p.board[0]) &&
      isDeepStrictEqual(p.quietest, p.board.at(-1)) &&
      isDeepStrictEqual(p.gain, p.moves.find((m) => m.percent! > 0) ?? null) &&
      isDeepStrictEqual(p.drop, p.moves.findLast((m) => m.percent! < 0) ?? null)
    )
  })

function boardFor(moves: z.infer<typeof move>[], window: ReturnType<typeof weekWindow>) {
  const groups = new Map<string, (number | null)[]>()
  for (const m of moves) {
    const volumes = groups.get(m.stock) ?? []
    volumes.push(m.volumeUsd)
    groups.set(m.stock, volumes)
  }
  return [...groups]
    .map(([stock, volumes]) => ({
      ...window,
      source,
      stock,
      coins: volumes.length,
      volumeUsd: volumes.every((v) => v !== null) ? volumes.reduce((a, b) => a + b, 0) : null,
    }))
    .sort((a, b) => (b.volumeUsd ?? -1) - (a.volumeUsd ?? -1) || a.stock.localeCompare(b.stock))
}

const HOURS = 168
const HOUR_SECONDS = 3600
const missing = { volume: null, percent: null }
type Summary = {
  lastFour?: number
  daily?: (number | null)[]
  volume: number | null
  percent: number | null
  issue: string | null
}
export function summarize(rows: Candle[], start: number): Summary {
  const hours = new Map<number, Candle>()
  for (const row of rows) {
    if (row.ts < start || row.ts >= start + HOURS * HOUR_SECONDS) continue
    if (
      (row.ts - start) % HOUR_SECONDS !== 0 ||
      hours.has(row.ts) ||
      !Number.isFinite(row.volumeUsd) ||
      row.volumeUsd < 0
    )
      return { ...missing, issue: 'invalid or duplicate hourly candle' }
    hours.set(row.ts, row)
  }
  if (hours.size !== HOURS) return { ...missing, issue: `missing hourly coverage (${hours.size}/${HOURS})` }
  const volume = [...hours.values()].reduce((sum, c) => sum + c.volumeUsd, 0)
  const open = hours.get(start)?.open
  const close = hours.get(start + (HOURS - 1) * HOUR_SECONDS)?.close
  const percent = open && open > 0 && close && close > 0 ? (close / open - 1) * 100 : null
  const daily = Array.from({ length: 7 }, (_, day) => {
    const first = start + day * 24 * HOUR_SECONDS
    const a = hours.get(first)?.open
    const b = hours.get(first + 23 * HOUR_SECONDS)?.close
    return a && a > 0 && b && b > 0 ? (b / a - 1) * 100 : null
  })
  const thirdClose = hours.get(start + 71 * HOUR_SECONDS)?.close
  const tail = thirdClose && thirdClose > 0 && close && close > 0 ? { lastFour: (close / thirdClose - 1) * 100 } : {}
  return { volume, percent, daily, ...tail, issue: percent === null ? 'missing boundary price' : null }
}

export async function buildRecap(
  id: string,
  now: Date,
  membership: Pick<MembershipState, 'computedAt' | 'entries'> & Partial<Pick<MembershipState, 'wrappers'>>,
  tickers: Map<string, string>,
  market: Pick<GeckoTerminalClient, 'poolHourlyOhlcv'> | null,
  maxAgeMs: number,
): Promise<WeeklyRecapPayload> {
  const window = { ...weekWindow(id), source } as const
  const start = Date.parse(window.start) / 1000
  const end = start + HOURS * HOUR_SECONDS
  const currentHour = Math.floor(now.getTime() / (HOUR_SECONDS * 1000)) * HOUR_SECONDS
  // GeckoTerminal may stop at the last trade even with include_empty_intervals.
  // Allow a subsequent trade to anchor quiet hours. summarize still uses only [start, end).
  const until = Math.min(end + 24 * HOUR_SECONDS, currentHour)
  const limit = HOURS + 1 + Math.max(0, (until - end) / HOUR_SECONDS)
  const issues: string[] = []
  const age = now.getTime() - Date.parse(membership.computedAt ?? '')
  const fresh = age >= 0 && age <= maxAgeMs
  if (!fresh) issues.push('Missing or stale pair membership')
  if (!membership.entries.length) issues.push('Empty board')
  if (currentHour < end) issues.push('Week still open')
  if (!market) issues.push('CoinGecko disabled')
  const moves: WeeklyRecapPayload['moves'] = []
  const seen = new Set<string>()
  const mints = new Set<string>()
  for (const entry of fresh ? membership.entries : []) {
    const stock = tickers.get(entry.stockSlug)
    if (!stock || seen.has(entry.poolAddress) || mints.has(entry.mint)) {
      issues.push('Unknown stock or duplicate pool or mint')
      continue
    }
    seen.add(entry.poolAddress)
    mints.add(entry.mint)
    let result: Summary = { ...missing, issue: null }
    if (market && until > start) {
      try {
        const candles = await market.poolHourlyOhlcv(entry.poolAddress, entry.candidateSide, limit, until)
        result = summarize(candles, start)
      } catch (error) {
        const status = error instanceof UpstreamError ? error.status : null
        result.issue =
          status === 200 ? 'invalid OHLCV response' : status ? `OHLCV HTTP ${status}` : 'OHLCV request failed'
      }
    }
    const { volume, percent, issue } = result
    if (issue) issues.push(`${stock} / ${entry.symbol} ${issue}`)
    moves.push({
      ...window,
      stock,
      coin: entry.symbol,
      volumeUsd: volume,
      percent,
      ...(result.lastFour !== undefined && { lastFour: result.lastFour }),
      ...(result.daily && { daily: result.daily }),
    })
  }
  moves.sort((a, b) => (b.percent ?? -Infinity) - (a.percent ?? -Infinity))
  const board = boardFor(moves, weekWindow(id))
  const ranked = issues.length === 0
  return weeklyRecap.parse({
    ...window,
    id,
    population,
    scan:
      fresh && membership.wrappers
        ? {
            scanned: membership.wrappers.scanned,
            eligible: membership.wrappers.eligible,
            truncated: membership.wrappers.truncated.length,
          }
        : null,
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
