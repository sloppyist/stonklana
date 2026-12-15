import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import type { Logger } from '../log.ts'
import type { Candle } from '../upstream/geckoterminal.ts'

/**
 * Rolling history on disk (spike D1/D2 section 5, "History decisions").
 *
 *  - `snapshots`: every `sampleMs` the 24h volume of each paired pool. `volumeGrowth24h` compares a
 *    stock's pools now against the snapshot ~24h old, over the pools present in BOTH (like-for-like).
 *  - `series`: hourly volume and close per pool from upstream OHLCV, refreshed rarely. `activity7d`
 *    sums them over the CURRENT paired pools, so it is a constant-membership back-cast.
 */

const HOUR_S = 3600
const DAY_S = 86_400

export type VolumeSnapshot = { at: string; pools: Record<string, number> }

export type PoolSeries = {
  fetchedAt: string
  /** Start (unix s) of the first hourly bucket in `volumes`/`closes`. */
  startTs: number
  /** Contiguous hourly buckets, oldest first. */
  /** Earlier caches filled missing hours with zero and must be refreshed. */
  sparse: true
  volumes: (number | null)[]
  closes: (number | null)[]
}

export type HistoryState = { snapshots: VolumeSnapshot[]; series: Record<string, PoolSeries> }

export type HistoryOptions = {
  /** Minimum gap between stored volume snapshots. */
  sampleMs: number
  /** How long snapshots are kept. Must exceed 24h + `toleranceMs`. */
  retentionMs: number
  /** How far from exactly 24h old the comparison snapshot may be. */
  toleranceMs: number
}

export const defaultHistoryOptions: HistoryOptions = {
  sampleMs: 15 * 60_000,
  retentionMs: 26 * 3_600_000,
  toleranceMs: 30 * 60_000,
}

export type GrowthResult = {
  /** Percent change, or null when there is no usable earlier window. */
  percent: number | null
  /** Pools present in both windows (the ones compared). */
  compared: number
  /** Pools in the current set that were absent earlier. */
  joined: number
}

/** Seconds-aligned grid helpers for the sparse upstream candles. */
export function toSeries(candles: readonly Candle[], fetchedAt: string): PoolSeries | null {
  if (candles.length === 0) return null
  const sorted = [...candles].sort((a, b) => a.ts - b.ts)
  const startTs = Math.floor((sorted[0] as Candle).ts / HOUR_S) * HOUR_S
  const endTs = Math.floor((sorted[sorted.length - 1] as Candle).ts / HOUR_S) * HOUR_S
  const n = Math.round((endTs - startTs) / HOUR_S) + 1
  const volumes = new Array<number | null>(n).fill(null)
  const closes = new Array<number | null>(n).fill(null)
  for (const c of sorted) {
    const i = Math.round((Math.floor(c.ts / HOUR_S) * HOUR_S - startTs) / HOUR_S)
    if (volumes[i] !== null || c.ts % HOUR_S !== 0 || c.volumeUsd < 0) return null
    volumes[i] = c.volumeUsd
    if (c.close !== null) closes[i] = c.close
  }
  return { fetchedAt, startTs, sparse: true, volumes, closes }
}

export class HistoryStore {
  private state: HistoryState = { snapshots: [], series: {} }
  constructor(
    private readonly file: string | null = null,
    readonly options: HistoryOptions = defaultHistoryOptions,
  ) {}

  get(): HistoryState {
    return this.state
  }

  async load(log?: Logger): Promise<void> {
    if (!this.file) return
    try {
      const raw = JSON.parse(await readFile(this.file, 'utf8')) as Partial<HistoryState>
      const cached = Object.entries(raw.series ?? {})
      const usable = cached.filter(([, row]) => row.sparse === true)
      const discarded = cached.length - usable.length
      if (discarded) log?.warn('history.legacy_series_discarded', { discarded, reason: 'zero-filled gaps' })
      const series = Object.fromEntries(usable)
      this.state = { snapshots: raw.snapshots ?? [], series }
    } catch {
      /* no history yet */
    }
  }

  async save(): Promise<void> {
    if (!this.file) return
    await mkdir(dirname(this.file), { recursive: true })
    const temp = `${this.file}.tmp`
    await writeFile(temp, JSON.stringify(this.state))
    await rename(temp, this.file)
  }

  /** Store the pools' current 24h volumes if the newest snapshot is at least `sampleMs` old. Returns true when stored. */
  recordSnapshot(now: Date, volumes: ReadonlyMap<string, number>): boolean {
    const last = this.state.snapshots[this.state.snapshots.length - 1]
    if (last && now.getTime() - Date.parse(last.at) < this.options.sampleMs) return false
    const pools: Record<string, number> = {}
    for (const [address, volume] of volumes) pools[address] = Math.round(volume * 100) / 100
    this.state.snapshots.push({ at: now.toISOString(), pools })
    const cutoff = now.getTime() - this.options.retentionMs
    this.state.snapshots = this.state.snapshots.filter((s) => Date.parse(s.at) >= cutoff)
    return true
  }

  /** The stored snapshot closest to 24h before `now`, if within the tolerance. */
  private comparisonSnapshot(now: Date): VolumeSnapshot | null {
    const target = now.getTime() - DAY_S * 1000
    let best: VolumeSnapshot | null = null
    let bestDistance = Infinity
    for (const snapshot of this.state.snapshots) {
      const distance = Math.abs(Date.parse(snapshot.at) - target)
      if (distance <= this.options.toleranceMs && distance < bestDistance) {
        best = snapshot
        bestDistance = distance
      }
    }
    return best
  }

  /** Whether a stored snapshot exists within the 24h comparison window. */
  hasComparisonSnapshot(now: Date): boolean {
    return this.comparisonSnapshot(now) !== null
  }

  /** `(Σ now / Σ then - 1) * 100` over pools in both windows; null when there is no window or `then` sums to zero. */
  growth(pools: readonly string[], current: ReadonlyMap<string, number>, now: Date): GrowthResult {
    const earlier = this.comparisonSnapshot(now)
    if (!earlier) return { percent: null, compared: 0, joined: 0 }
    let before = 0
    let after = 0
    let compared = 0
    let joined = 0
    for (const address of pools) {
      const now24 = current.get(address)
      const then24 = earlier.pools[address]
      if (now24 === undefined) continue
      if (then24 === undefined) {
        joined += 1
        continue
      }
      before += then24
      after += now24
      compared += 1
    }
    if (compared === 0 || before <= 0) return { percent: null, compared, joined }
    return { percent: (after / before - 1) * 100, compared, joined }
  }

  /** Pools whose series is missing or older than `refreshMs`, missing first, then oldest; at most `max`. */
  stale(pools: readonly string[], now: Date, refreshMs: number, max: number): string[] {
    const ranked = pools
      .map((address) => {
        const series = this.state.series[address]
        return { address, age: series ? now.getTime() - Date.parse(series.fetchedAt) : Infinity }
      })
      .filter((x) => x.age >= refreshMs)
      .sort((a, b) => b.age - a.age || a.address.localeCompare(b.address))
    return ranked.slice(0, max).map((x) => x.address)
  }

  setSeries(address: string, series: PoolSeries): void {
    this.state.series[address] = series
  }

  /** Drop series for pools that are no longer members. */
  keepOnly(addresses: ReadonlySet<string>): void {
    for (const address of Object.keys(this.state.series)) if (!addresses.has(address)) delete this.state.series[address]
  }

  /**
   * Seven points, oldest first: the paired set's rolling-24h volume ending 144h, 120h, ... 24h
   * ago (from upstream hourly candles of today's pools) and, last, the live 24h volume. `null`
   * unless EVERY pool has a series fetched within the last 24h, so the series never silently
   * covers fewer pools than the figures beside it.
   */
  activity7d(pools: readonly string[], live: ReadonlyMap<string, number>, now: Date): number[] | null {
    if (pools.length === 0) return null
    const end = Math.floor(now.getTime() / 1000 / HOUR_S) * HOUR_S
    const points: number[] = []
    for (let back = 6; back >= 1; back -= 1) {
      const windowEnd = end - back * DAY_S
      let sum = 0
      for (const address of pools) {
        const series = this.state.series[address]
        if (!series || now.getTime() - Date.parse(series.fetchedAt) > DAY_S * 1000) return null
        const endIndex = (windowEnd - series.startTs) / HOUR_S
        for (let i = endIndex - 24; i < endIndex; i += 1) {
          const volume = series.volumes[i]
          if (volume == null) return null
          sum += volume
        }
      }
      points.push(sum)
    }
    let latest = 0
    for (const address of pools) {
      const volume = live.get(address)
      if (volume === undefined) return null
      latest += volume
    }
    points.push(latest)
    return points
  }

  /** Exactly 168 hours between completed hourly closes. Never use a carried chart price. */
  weekMove(address: string, now: Date): number | null {
    const series = this.state.series[address]
    if (!series) return null
    const end = Math.floor(now.getTime() / 1000 / HOUR_S) - series.startTs / HOUR_S
    if (end < 169 || end > series.closes.length) return null
    const prices = series.closes.slice(end - 169, end)
    if (prices.some((p) => p === null || p <= 0)) return null
    const change = (prices[168]! / prices[0]! - 1) * 100
    return Number.isFinite(change) ? change : null
  }

  /** Hourly closes (last `max`), oldest first, for one pool: null if unknown. */
  closes(address: string, max = 168): number[] | null {
    const series = this.state.series[address]
    if (!series) return null
    const filled: number[] = []
    let carry: number | null = null
    for (const close of series.closes) {
      if (close !== null) carry = close
      if (carry !== null) filled.push(carry)
    }
    return filled.slice(-max)
  }
}
