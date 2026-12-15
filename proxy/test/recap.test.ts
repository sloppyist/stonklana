import { UpstreamError } from '../src/upstream/http.ts'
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
  expect(await readFile(index, 'utf8')).toContain('pending for January 1–7, 2027')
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

it('allows a later trade to anchor explicit quiet candles, without using later prices or volumes', async () => {
  for (const delay of [6, 24, 72]) {
    const current = new Date(now.getTime() + delay * 3600000)
    const end = now.getTime() / 1000
    const rows = candles('up').map((c, i) => (i < 6 ? { ...c, volumeUsd: 0 } : c))
    const load = vi.fn(async () => [
      { ts: end + 3600, open: 1, close: 1000, volumeUsd: 9999 },
      ...rows,
      { ts: end - 169 * 3600, open: 1000, close: 1, volumeUsd: 8888 },
    ])
    const p = await buildRecap(
      id,
      current,
      { computedAt: current.toISOString(), entries: entries.slice(0, 1) },
      tickers,
      { poolHourlyOhlcv: load },
      3600000,
    )
    const pad = Math.min(delay, 24)
    expect(load).toHaveBeenCalledWith('up', 'quote', 169 + pad, end + pad * 3600)
    expect(p.gain).toMatchObject({ percent: 50, volumeUsd: 162 })
    expect(p.leader?.volumeUsd).toBe(162)
  }
})

it('distinguishes empty history, a missing hour and a rate limit without leaking request details', async () => {
  const p = await build(
    vi.fn(async (name) => {
      if (name === 'up') throw new UpstreamError('secret', 429, 'secret')
      return name === 'flat' ? [] : candles(name).slice(1)
    }),
  )
  expect(p.issues).toEqual([
    'AAA / up OHLCV HTTP 429',
    'AAA / flat missing hourly coverage (0/168)',
    'BBB / down missing hourly coverage (167/168)',
  ])
  expect(p.moves.every((m) => m.volumeUsd === null && m.percent === null)).toBe(true)
  expect(p.partial).toBe(true)
})

it('rejects future membership, repeated mints on different pools and unmatched board rows', async () => {
  const load = vi.fn(async (name: string) => candles(name))
  expect((await build(load, entries, '2027-01-08T00:00:01Z')).board).toEqual([])
  expect(load).not.toHaveBeenCalled()
  expect((await build(load, [...entries, { ...entries[0]!, poolAddress: 'other' }])).partial).toBe(true)
  expect(load).toHaveBeenCalledTimes(3)
  const p = await build()
  expect(weeklyRecap.safeParse({ ...p, moves: p.moves.map((m) => ({ ...m, volumeUsd: 0 })) }).success).toBe(false)
  expect(weeklyRecap.safeParse({ ...p, moves: [...p.moves, { ...p.drop, stock: 'CCC' }] }).success).toBe(false)
})

it('renders a partial local preview before January without creating archive or approval files', async ({
  onTestFinished,
}) => {
  const root = await mkdtemp(join(tmpdir(), 'recap-preview-'))
  onTestFinished(() => rm(root, { force: true, recursive: true }))
  const week = '2026-q4-w10'
  const current = new Date('2026-12-11')
  const start = Date.parse(weekWindow(week).start) / 1000
  const pairs = {
    computedAt: current.toISOString(),
    entries: entries.map((e) => (e.symbol === 'flat' ? { ...e, symbol: 'A&amp;B <x>' } : e)),
  }
  const market = {
    poolHourlyOhlcv: async (name: string) =>
      name === 'down' ? [] : candles(name).map((c, i) => ({ ...c, ts: start + i * 3600 })),
  }
  const options = { root, now: current, build: () => buildRecap(week, current, pairs, tickers, market, 3600000) }
  await run(['preview', week], options)
  const dir = join(root, 'preview', week)
  expect(await readdir(root)).toEqual(['preview'])
  expect((await readdir(dir)).sort()).toEqual([
    'index.html',
    'page.txt',
    'payload.json',
    'preview.png',
    'preview.svg',
    'reddit.md',
    'x.txt',
  ])
  expect(await readFile(join(dir, 'index.html'), 'utf8')).toContain('BBB / down missing hourly coverage (0/168)')
  expect(await readFile(join(dir, 'index.html'), 'utf8')).toContain('A&amp;B &lt;x&gt;')
  expect(await readFile(join(dir, 'preview.svg'), 'utf8')).toContain('2 of 3 pools complete')
  expect(await readFile(join(dir, 'reddit.md'), 'utf8')).toContain('up / AAA +50%')
  expect(await readFile(join(dir, 'x.txt'), 'utf8')).not.toContain('stonklana.com/week/')
  for (const action of ['review', 'publish', 'build'])
    await expect(run([action, week], options)).rejects.toThrow('completed')
})

it('binds AI copy to evidence and requires fresh review after edits', async ({ onTestFinished }) => {
  const root = await mkdtemp(join(tmpdir(), 'recap-editor-'))
  onTestFinished(() => rm(root, { force: true, recursive: true }))
  const cmd = (action: string) => run([action, id], { root, now, build: () => build() })
  await cmd('build')
  await cmd('brief')
  const dir = join(root, 'review', id)
  const prompt = await readFile(join(dir, 'brief.md'), 'utf8')
  expect(prompt).toContain('"p1.Friday": "Friday +50%"')
  const story = {
    digest: prompt.match(/"digest":"(\w+)"/)![1],
    headline: 'A comeback',
    body: ['{p1} finished at {p1.week}.'],
    reddit: 'What a week.',
    posts: ['{p1} on {p1.Friday}', 'Weekly volume reached {p1.volume}.'],
  }
  const save = (data: object) => writeFile(join(dir, 'response.json'), JSON.stringify({ ...story, ...data }))
  for (const data of [
    { digest: 'stale' },
    { headline: 'Up 90%' },
    { body: ['{p9.week}'] },
    { reddit: 'Buy it' },
    { headline: '<script>' },
    { posts: ['No evidence', '{p1.week}'] },
  ]) {
    await save(data)
    await expect(cmd('edit')).rejects.toThrow()
  }
  await save({})
  await cmd('edit')
  expect(await readFile(join(dir, 'index.html'), 'utf8')).toContain('up / AAA finished at +50%')
  expect(await readFile(join(dir, 'preview.svg'), 'utf8')).toContain('A comeback')
  await cmd('review')
  await save({ headline: 'Changed' })
  await expect(cmd('publish')).rejects.toThrow('changed')
  await cmd('edit')
  await expect(cmd('publish')).rejects.toThrow('Review required')
  await cmd('review')
  await cmd('publish')
  expect(await readFile(join(root, 'publish/week', id, 'index.html'), 'utf8')).toContain('Changed')
})

it('omits missing daily boundaries without inventing returns', async () => {
  const rows = candles('up')
  rows[23]!.open = null
  const p = await build(vi.fn(async () => rows))
  expect(p.moves[0]?.daily).toEqual([50, 50, 50, 50, 50, 50, null])
})

it('binds outside reporting to a week and reviewed copy, preserving the original gates', async ({ onTestFinished }) => {
  const root = await mkdtemp(join(tmpdir(), 'recap-reporting-'))
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  const cmd = (action: string) => run([action, id], { root, now, build: () => build() })
  const dir = join(root, 'review', id)
  const research = join(dir, 'research.json')
  const sources = [
    {
      label: 'Post',
      url: 'https://example.org/post',
      address: '123456789ABCDEFGHJKLMNPQRSTUVWXYZ',
      note: 'Test address',
    },
  ]
  await cmd('build')
  await writeFile(research, JSON.stringify({ week: '2026-q4-w10', sources }))
  await expect(cmd('brief')).rejects.toThrow('Wrong research week')
  await writeFile(research, JSON.stringify({ week: id, sources: [{ ...sources[0], url: 'javascript:evil' }] }))
  await expect(cmd('brief')).rejects.toThrow()
  await writeFile(research, JSON.stringify({ week: id, sources }))
  await cmd('brief')
  const prompt = await readFile(join(dir, 'brief.md'), 'utf8')
  const response = {
    digest: prompt.match(/"digest":"(\w+)"/)![1],
    dispatch: 'The address was {address0}.',
    headline: 'Look closer',
    body: ['{p1} ended at {p1.week}'],
    reddit: 'What a week.',
    posts: ['{p1} moved {p1.lastFour}', '{p1.volume} in volume.'],
    chart: 'p1',
  }
  const save = async (chart: string) => writeFile(join(dir, 'response.json'), JSON.stringify({ ...response, chart }))
  await save('p9')
  await expect(cmd('edit')).rejects.toThrow('Missing daily chart')
  await save('p1')
  await cmd('edit')
  expect(await readFile(join(dir, 'index.html'), 'utf8')).toContain('Daily USD returns')
  expect(await readFile(join(dir, 'x.txt'), 'utf8')).toContain('12345…VWXYZ')
  await cmd('review')
  await writeFile(research, JSON.stringify({ week: id, sources: [{ ...sources[0], note: 'Altered' }] }))
  await expect(cmd('publish')).rejects.toThrow()
  await rm(research)
  await expect(cmd('publish')).rejects.toThrow()
})

it('counts mapped names once, verifies the wrapper side and keeps missing stock history out of breadth', async ({
  onTestFinished,
}) => {
  const { collectStocks, overall } = await import('../src/recap/overall.ts')
  const { breadth } = await import('../src/recap/drafts.ts')
  const root = await mkdtemp(join(tmpdir(), 'overall-'))
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  const wrapper = (mint: string) => ({
    symbol: 'AAA' + mint[0],
    mint,
    issuer: 'test',
    coingeckoId: null,
    verifiedBy: [],
  })
  const w = wrapper('1'.repeat(32)),
    alternate = wrapper('2'.repeat(32))
  const map = {
    version: 1,
    notes: '',
    updatedAt: '',
    stocks: [{ slug: 'aaa', name: 'Company', ticker: 'AAA', equitySymbol: 'AAA', wrappers: [w, alternate] }],
  }
  const address = '3'.repeat(32)
  const quote = '4'.repeat(32)
  const list = candles('up').map((c) => [c.ts, c.open, 3, 1, c.close, c.volumeUsd])
  const getJson = vi.fn(async (url: string) =>
    url.includes('dexscreener')
      ? [{ chainId: 'solana', baseToken: { address: w.mint }, quoteToken: { address: quote }, pairAddress: address }]
      : { meta: { base: { address: w.mint }, quote: { address: quote } }, data: { attributes: { ohlcv_list: list } } },
  )
  await expect(collectStocks(id, new Date('2027-01-07'), map, root, { getJson })).rejects.toThrow('completed')
  const { dir } = await collectStocks(id, now, map, root, { getJson })
  expect(getJson).toHaveBeenCalledTimes(2)
  await writeFile(join(dir, 'event.json'), JSON.stringify({ at: weekWindow(id).start }))
  const p = await build()
  const report = await overall(p, map, dir)
  expect(breadth(report)).toMatchObject({ up: 1, all: 1, down: 0 })
  expect(report.market?.[0]?.sample).toMatchObject({
    symbol: 'AAA1',
    percent: 50,
    event: { percent: 50, volumeUsd: 1 },
  })
  const file = join(dir, address + '.json')
  const saved = JSON.parse(await readFile(file, 'utf8'))
  const reversed = structuredClone(saved)
  reversed.raw.meta = { base: saved.raw.meta.quote, quote: saved.raw.meta.base }
  await writeFile(file, JSON.stringify(reversed))
  expect((await overall(p, map, dir)).market?.[0]?.sample).toBeNull()
  await writeFile(
    join(dir, address + '-quote.json'),
    JSON.stringify({ ...saved, url: saved.url.replace('token=base', 'token=quote') }),
  )
  expect((await overall(p, map, dir)).market).toEqual(report.market)
  saved.raw.data.attributes.ohlcv_list.pop()
  await writeFile(file, JSON.stringify(saved))
  const missing = await overall(p, map, dir)
  expect(missing.partial).toBe(true)
  expect(missing.leader).toBeNull()
  expect(breadth(missing).samples).toHaveLength(0)
  saved.raw.meta.base.address = alternate.mint
  await writeFile(file, JSON.stringify(saved))
  await expect(overall(p, map, dir)).rejects.toThrow('mismatch')
})

it('requires both market breadth and paired memes in the overall AI edition', async () => {
  const { brief, readStory } = await import('../src/recap/editorial.ts')
  const p = {
    ...(await build()),
    market: [
      {
        name: 'A',
        ticker: 'AAA',
        sample: { symbol: 'AAAx', pool: '1'.repeat(32), mint: '2'.repeat(32), percent: -8, volumeUsd: 12 },
      },
    ],
  }
  const prompt = brief(p)
  const story = {
    digest: prompt.match(/"digest":"(\w+)"/)![1],
    headline: 'The week',
    body: ['{p1.week}'],
    reddit: 'Thoughts?',
    posts: ['{p1.week}', '{p1.volume}'],
  }
  expect(() => readStory(p, story)).toThrow()
  const marketLead = '{market.count} of {market.all} names measured. {s0} {s0.week}.'
  expect(readStory(p, { ...story, marketLead }).marketLead).toContain('AAAx -8%')
  expect(() => readStory(p, { ...story, marketLead, body: ['{s0.week}'] })).toThrow()
})

it('leads with sourced reporting and keeps the overall and meme figures inside the data drawer', async ({
  onTestFinished,
}) => {
  const { brief, readStory, researchSchema } = await import('../src/recap/editorial.ts')
  const { renderWeek } = await import('../src/recap/site.ts')
  const dir = await mkdtemp(join(tmpdir(), 'recap-letter-'))
  onTestFinished(() => rm(dir, { recursive: true, force: true }))
  const p = {
    ...(await build()),
    market: [
      {
        ticker: 'AAA',
        name: 'A',
        sample: { mint: '1'.repeat(32), pool: '2'.repeat(32), symbol: 'AAAx', percent: 3, volumeUsd: 8 },
      },
    ],
  }
  const source = { label: 'Filing', url: 'https://example.org/report', note: 'Reported 5% target', figure: '5%' }
  const notes = researchSchema.parse({ week: id, format: 'reported', sources: [source] })
  const prompt = brief(p, notes)
  expect(prompt).not.toContain('Lead with measured breadth')
  const copy = {
    digest: prompt.match(/"digest":"(\w+)"/)![1],
    headline: 'What happened',
    deck: 'Read the filing.',
    reddit: 'Did you see this?',
    sections: [
      { heading: 'News', paragraphs: ['{s0} moved {s0.week}.'], cite: ['Filing'] },
      { heading: 'Paired memes', paragraphs: ['{p1} printed {p1.week}.'], cite: ['Filing'] },
    ],
    posts: [{ text: 'What changed?', cite: 'Filing' }, { text: 'More on the story.' }],
  }
  const sourced = { ...copy, posts: [{ text: 'Target {figure0}', cite: 'Filing' }, copy.posts[1]] }
  expect(readStory(p, sourced, notes).posts[0]).toContain('Target 5%')
  expect(() => readStory(p, { ...copy, posts: [{ text: 'Target {figure0}' }, copy.posts[1]] }, notes)).toThrow(
    'Missing figure citation',
  )
  expect(() => researchSchema.parse({ ...notes, sources: [{ ...source, figure: '6%' }] })).toThrow('Figure missing')
  const story = readStory(p, copy, notes)
  const files = drafts(p, story)
  expect(files['reddit.md']).toContain('[Filing](https://example.org/report)')
  expect(files['x.txt']).toContain('1/3 What changed?')
  await renderWeek(dir, p, story.headline, story)
  const html = await readFile(join(dir, 'index.html'), 'utf8')
  const [letter, drawer] = html.split('<details class="data">')
  expect(letter).toContain('Read the filing.')
  expect(letter).not.toContain('names measured')
  expect(drawer).toContain('names measured')
  expect(drawer).toContain('Paired-meme volume')
  for (const change of [
    { deck: 'Up 10%' },
    { posts: [{ text: 'Bad source', cite: 'Rumor' }, copy.posts[1]] },
    { sections: [copy.sections[0], copy.sections[0]] },
    { sections: [copy.sections[1], copy.sections[1]] },
    { headline: 'Buy now' },
  ]) {
    expect(() => readStory(p, { ...copy, ...change }, notes)).toThrow()
  }
  expect(() => readStory(p, copy, { ...notes, sources: [{ ...source, note: 'Changed' }] })).toThrow()
})
