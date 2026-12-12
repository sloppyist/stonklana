import { mkdtemp, readFile, rm, writeFile, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { weekId, weekWindow } from '../shared/week.ts'
import { buildRecap, weeklyRecap } from '../src/recap/data.ts'
import { drafts, checkCopy } from '../src/recap/drafts.ts'
import { run } from '../src/recap/command.ts'
import type { MembershipEntry } from '../src/jobs/pairing.ts'
import { createGeckoTerminalClient, type Candle } from '../src/upstream/geckoterminal.ts'

const id = '2027-q1-w1'
const now = new Date('2027-01-08T00:00Z')
describe('quarter weeks', () => {
  it('counts 7-day weeks from the quarter start and leaves leftover days outside any week', () => {
    expect(weekId(new Date('2027-01-01T00:00:00Z'))).toBe('2027-q1-w1')
    expect(weekId(new Date('2027-01-07T23:59:59Z'))).toBe('2027-q1-w1')
    expect(weekId(new Date('2027-01-08'))).toBe('2027-q1-w2')
    expect(weekId(new Date('2027-03-25T23:59:59Z'))).toBe('2027-q1-w12')
    expect(() => weekId(new Date('2027-03-26'))).toThrow()
    expect(weekId(new Date('2027-04-01'))).toBe('2027-q2-w1')
    expect(weekId(new Date('2027-06-30T23:59:59Z'))).toBe('2027-q2-w13')
    expect(weekId(new Date('2027-09-29T23:59:59Z'))).toBe('2027-q3-w13')
    expect(() => weekId(new Date('2027-09-30'))).toThrow()
    expect(weekId(new Date('2027-12-30'))).toBe('2027-q4-w13')
    expect(weekWindow(id)).toEqual({ start: '2027-01-01T00:00:00.000Z', end: '2027-01-07T23:59:59.000Z' })
    expect(weekWindow('2026-q4-w10')).toEqual({ start: '2026-12-03T00:00:00.000Z', end: '2026-12-09T23:59:59.000Z' })
    expect(() => weekWindow('2027-q1-w13')).toThrow()
    for (const bad of ['2027-q1-w14', '../week', '2027-q1-w01']) expect(() => weekWindow(bad)).toThrow()
  })
})

function entry(poolAddress: string, stockSlug: string): MembershipEntry {
  return {
    poolAddress,
    stockSlug,
    symbol: poolAddress,
    candidateSide: 'quote',
    mint: poolAddress,
    name: poolAddress,
    logoUrl: null,
    coingeckoId: null,
    coingeckoUrl: null,
    wrapperMint: 'wrapper',
    verifiedAt: now.toISOString(),
    verifiedReserveUsd: 10000,
  }
}
const entries = [entry('up', 'a'), entry('flat', 'a'), entry('down', 'b')]
const tickers = new Map([
  ['a', 'AAA'],
  ['b', 'BBB'],
  ['unpaired', 'CCC'],
])
const candles = (name: string): Candle[] =>
  Array.from({ length: 168 }, (_, i) => ({
    ts: Date.parse(weekWindow(id).start) / 1000 + i * 3600,
    open: 2,
    close: name === 'up' ? 3 : name === 'flat' ? 2 : 1,
    volumeUsd: 1,
  })).reverse()
const fetch = vi.fn(async (name: string) => candles(name))
function build(load = fetch, pairs = entries, computedAt = now.toISOString()) {
  return buildRecap(id, now, { entries: pairs, computedAt }, tickers, { poolHourlyOhlcv: load }, 3600000)
}

it('requests the historical Solana pool up to the week boundary and ignores the next week', async () => {
  const pool = '11111111111111111111111111111111'
  const list = candles('up').map((c) => [c.ts, c.open, 3, 1, c.close, c.volumeUsd])
  const end = now.getTime() / 1000
  list.unshift([end, 2, 9, 1, 9, 1000000])
  const getJson = vi.fn(async (_url: string) => ({ data: { attributes: { ohlcv_list: list } } }))
  const client = createGeckoTerminalClient({ getJson }, { apiKey: null, keyTier: 'demo' })
  const p = await buildRecap(
    id,
    now,
    { entries: [entry(pool, 'a')], computedAt: now.toISOString() },
    tickers,
    client,
    3600000,
  )
  const url = new URL(getJson.mock.calls[0]![0])
  expect(url.pathname).toContain('/networks/solana/pools/' + pool + '/ohlcv/hour')
  expect(url.searchParams.get('before_timestamp')).toBe(String(end))
  expect(url.searchParams.get('token')).toBe('quote')
  expect(p.leader?.volumeUsd).toBe(168)
  expect(p.gain?.percent).toBe(50)
})

it('uses all hours on the correct side of current Solana pools and excludes unpaired stocks', async () => {
  const p = await build()
  expect(fetch).toHaveBeenCalledWith('up', 'quote', 169, now.getTime() / 1000)
  expect(p).toMatchObject({
    partial: false,
    leader: { stock: 'AAA', coins: 2, volumeUsd: 336 },
    quietest: { stock: 'BBB', volumeUsd: 168 },
    gain: { percent: 50 },
    drop: { percent: -50 },
  })
  expect(p.board).toHaveLength(2)
  expect(p.population).toContain('at build time')
  expect(weeklyRecap.safeParse({ ...p, leader: p.quietest }).success).toBe(false)
  expect(weeklyRecap.safeParse({ ...p, raw: [] }).success).toBe(false)
  expect(weeklyRecap.safeParse({ ...p, board: [{ ...p.leader, volumeUsd: null }] }).success).toBe(false)
})
it('excludes departed pools even if they traded during the week', async () => {
  const load = vi.fn(async (name: string) => candles(name))
  expect((await build(load, entries.slice(1))).gain).toBeNull()
  expect(load).toHaveBeenCalledTimes(2)
})
it('marks empty and stale memberships partial without using their stats', async () => {
  const load = vi.fn(async (name: string) => candles(name))
  for (const p of [await build(load, []), await build(load, entries, '2027-01-05T00:00:00.000Z')]) {
    expect(p).toMatchObject({ partial: true, leader: null, board: [] })
  }
  expect(load).not.toHaveBeenCalled()
})
it('preserves missing hours and rejects duplicate or shifted buckets and endpoint failures', async () => {
  for (const invalid of [
    candles('up').slice(1),
    [...candles('up'), candles('up')[0]!],
    candles('up').map((c) => ({ ...c, ts: c.ts - 1 })),
    null,
  ]) {
    const p = await build(
      vi.fn(async (name) => {
        if (name !== 'up') return candles(name)
        if (!invalid) throw Error('403')
        return invalid
      }),
    )
    expect(p).toMatchObject({ partial: true, leader: null, gain: null })
    expect(p.board.find((s) => s.stock === 'AAA')?.volumeUsd).toBeNull()
    expect(p.board.find((s) => s.stock === 'BBB')?.volumeUsd).toBe(168)
  }
})
it('keeps measured volume when one price is unknown', async () => {
  const p = await build(vi.fn(async (name) => candles(name).map((c) => (name === 'up' ? { ...c, open: null } : c))))
  expect(p.partial).toBe(true)
  expect(p.board[0]?.volumeUsd).toBe(336)
  expect(p.moves.find((m) => m.coin === 'up')?.percent).toBeNull()
})
it('writes deterministic attributed drafts and rejects calls to action', async () => {
  const p = await build()
  expect(drafts(p)).toEqual(drafts(p))
  for (const text of Object.values(drafts(p))) {
    for (const required of ['2027-01-01 to 2027-01-07 UTC', 'Powered by CoinGecko', 'Not financial advice'])
      expect(text).toContain(required)
    expect(() => checkCopy(text)).not.toThrow()
  }
  for (const phrase of ['Buy', 'sell now', 'price target', 'target price', 'will reach'])
    expect(() => checkCopy(phrase)).toThrow()
})

it('isolates dry runs, gates review, renders locally and invalidates approval on changes', async ({
  onTestFinished,
}) => {
  const root = await mkdtemp(join(tmpdir(), 'recap-'))
  onTestFinished(() => rm(root, { force: true, recursive: true }))
  const options = { root, now, build: () => build() }
  const cmd = (...args: string[]) => run(args, options)
  const index = join(root, 'publish/weeks/index.html')
  const early = { ...options, now: new Date('2027-01-07') }
  await run(['archive'], early)
  expect(await readFile(index, 'utf8')).toContain('pending')
  await expect(run(['build', id], early)).rejects.toThrow('completed')
  await expect(cmd('publish', '2026-q4-w10')).rejects.toThrow('completed')
  await run(['build', id, '--dry-run'], early)
  expect(await readdir(join(root, 'dry-run', id))).toHaveLength(4)
  expect(await readdir(join(root, 'publish/week'))).toEqual([])
  await cmd('build', id, '--clean')
  expect(await readdir(join(root, 'dry-run'))).toEqual([])
  await run(['build', id], { ...options, build: () => build(fetch, []) })
  await expect(cmd('publish', id)).rejects.toThrow('partial')
  await cmd('build', id)
  await expect(cmd('publish', id)).rejects.toThrow('Review')
  await cmd('review', id)
  const blocked = () => build(fetch, [{ ...entries[0]!, symbol: 'HOLD' }])
  await expect(run(['build', id], { ...options, build: blocked })).rejects.toThrow('Review investment language')
  await expect(cmd('publish', id)).rejects.toThrow('Review required')
  await cmd('build', id)
  await cmd('review', id)
  await writeFile(join(root, 'review', id, 'x.txt'), 'buy')
  await expect(cmd('publish', id)).rejects.toThrow('changed')
  await cmd('build', id)
  await expect(cmd('publish', id)).rejects.toThrow('Review')
  await cmd('review', id)
  await cmd('publish', id)
  const dir = join(root, 'publish/week', id)
  expect((await readdir(dir)).sort()).toEqual(['index.html', 'preview.png', 'preview.svg'])
  expect(await readFile(index, 'utf8')).toContain('/week/' + id)
  const page = await readFile(join(dir, 'index.html'), 'utf8')
  expect(page).toContain('Weeks are 7 days')
  expect(page).toContain('og:image')
  expect(page).toContain('>Powered by CoinGecko</a>')
  const png = await readFile(join(dir, 'preview.png'))
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1200, 630])
})
