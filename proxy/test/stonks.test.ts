import { readFile, writeFile } from 'node:fs/promises'
import type { AddressInfo } from 'node:net'
import { describe, expect, it } from 'vitest'
import { parseEnvelope, parseStonkDetailPayload, parseStonksPayload } from '../../app/features/snapshot/parse.ts'
import type { StonkDetailPayload as AppDetail, StonksPayload as AppList } from '../../app/features/snapshot/types.ts'
import type { StonkDetailPayload, StonksPayload, TokenizedStocksPayload } from '../src/contract.ts'
import {
  emptyMembershipState,
  MembershipStore,
  type MembershipEntry,
  type MembershipState,
} from '../src/jobs/pairing.ts'
import { HistoryStore, toSeries } from '../src/jobs/pairing-history.ts'
import { buildStonks, DETAIL_COIN_CAP, refreshStonks, STONKS_SNAPSHOT } from '../src/jobs/stonks.ts'
import { memoryLogger } from '../src/log.ts'
import { Publisher } from '../src/publish.ts'
import { createApp } from '../src/server.ts'
import { addr, FakeGt, MINTS, pairingMap, pool, token } from './pairing-helpers.ts'
import { tempDir } from './helpers.ts'

// The proxy's copies of the payload types stay assignable both ways to the app's.
const _l1 = (p: StonksPayload): AppList => p
const _l2 = (p: AppList): StonksPayload => p
const _d1 = (p: StonkDetailPayload): AppDetail => p
const _d2 = (p: AppDetail): StonkDetailPayload => p
void [_l1, _l2, _d1, _d2]

const T0 = new Date('2026-10-22T10:00:00.000Z')
const HOUR = 3_600_000

const parseList = (raw: unknown) => parseEnvelope(raw, parseStonksPayload)
const parseDetail = (raw: unknown) => parseEnvelope(raw, parseStonkDetailPayload)

function entry(mint: string, stockSlug: string, wrapperMint: string, poolAddress: string, o: Partial<MembershipEntry> = {}): MembershipEntry {
  return {
    mint,
    symbol: `M${mint.slice(2, 6)}`,
    name: `Meme ${mint.slice(2, 8)}`,
    logoUrl: null,
    coingeckoUrl: null,
    coingeckoId: null,
    stockSlug,
    wrapperMint,
    poolAddress,
    candidateSide: 'base',
    verifiedReserveUsd: 20_000,
    verifiedAt: T0.toISOString(),
    ...o,
  }
}

function membershipState(entries: MembershipEntry[], o: Partial<MembershipState> = {}): MembershipState {
  const base = emptyMembershipState()
  return {
    ...base,
    computedAt: '2026-10-22T09:40:00.000Z',
    wrappers: { universe: 7, eligible: 4, limit: 0, scanned: 4, truncated: [], failed: [], scannedMints: [MINTS.NVDAX, MINTS.SPCXX] },
    candidates: { ...base.candidates, floorUsd: 5000, qualified: entries.length },
    classification: { categoriesAvailable: true, categoriesTruncated: false },
    wrapperReserves: { [MINTS.NVDAX]: 3_000_000, [MINTS.NVDAON]: 40_000, [MINTS.SPCXX]: 2_000_000 },
    entries,
    ...o,
  }
}

async function env(entries: MembershipEntry[], stateOverrides: Partial<MembershipState> = {}) {
  const clock = { now: new Date(T0) }
  const dir = await tempDir()
  const log = memoryLogger()
  const publisher = new Publisher(dir, log, () => clock.now)
  const gt = new FakeGt()
  const membership = new MembershipStore()
  await membership.set(membershipState(entries, stateOverrides))
  const history = new HistoryStore(`${dir}/history.json`)
  for (const e of entries) {
    gt.tokens.set(e.mint, token(e.mint, { name: e.name, symbol: e.symbol }))
  }
  const deps = () => ({ map: pairingMap(), gt, membership, history, publisher, now: () => clock.now, log })
  return { clock, dir, log, publisher, gt, membership, history, deps }
}

async function publishTokenized(publisher: Publisher) {
  const asset = (slug: string, symbol: string) => ({ slug, name: symbol, symbol, logoUrl: `https://img.example/${slug}.png`, coingeckoUrl: `https://www.coingecko.com/en/coins/${slug}` })
  const row = (mint: string, slug: string, symbol: string, issuer: string, price: number | null) => ({
    token: asset(slug, symbol),
    issuer,
    mint,
    underlyingPrice: null,
    underlyingObservedAt: null,
    marketSession: 'unknown' as const,
    price,
    change24h: price === null ? null : 2.5,
    marketCap: null,
    volume24h: null,
    sparkline7d: [],
  })
  const data: TokenizedStocksPayload = {
    totals: { marketCap: null, volume24h: null, volumeCoverage: { tokensWithData: 0, tokensTotal: 0 } },
    tokens: [
      row(MINTS.NVDAX, 'nvidia-xstock', 'NVDAx', 'xStocks', 120),
      row(MINTS.NVDAON, 'nvidia-ondo', 'NVDAon', 'Ondo', 119),
      row(MINTS.SPCXX, 'spacex-xstocks', 'SPCXx', 'xStocks', null),
    ],
  }
  await publisher.publish('tokenized-stocks', { observedFrom: '2026-10-22T09:55:00.000Z', coverage: { complete: true, notes: [], unverifiedPairings: 0 }, data })
}

const read = async (dir: string, name: string) => JSON.parse(await readFile(`${dir}/${name}.json`, 'utf8')) as unknown

describe('the Stonks list and detail snapshots', () => {
  it('publishes valid envelopes: the list (stocks with pairs) and one detail per mapped stock', async () => {
    const m1 = addr('Mm', 40)
    const m2 = addr('Mm', 41)
    const m3 = addr('Mm', 42)
    const e = await env([
      entry(m1, 'spacex', MINTS.SPCXX, addr('Pq', 40)),
      entry(m2, 'spacex', MINTS.SPCXX, addr('Pq', 41), { candidateSide: 'quote' }),
      entry(m3, 'nvidia', MINTS.NVDAX, addr('Pq', 42)),
    ])
    e.gt.add(pool(addr('Pq', 40), m1, MINTS.SPCXX, 30_000, 9_000, { change24h: '12.5' }))
    e.gt.add(pool(addr('Pq', 41), MINTS.SPCXX, m2, 10_000, 1_000))
    e.gt.add(pool(addr('Pq', 42), m3, MINTS.NVDAX, 8_000, 500))
    e.gt.tokens.set(m1, token(m1, { marketCapUsd: 2_000_000, priceUsd: 0.5 }))
    await publishTokenized(e.publisher)

    await refreshStonks({ ...e.deps(), refreshIntervalMs: 600_000 })

    const list = parseList(await read(e.dir, 'stonks'))
    expect(list.data.stocks.map((s) => s.stock.slug)).toEqual(['spacex', 'nvidia']) // by paired volume, desc
    expect(list.refreshIntervalMs).toBe(600_000)
    expect(parseDetail(await read(e.dir, 'stonks/spacex')).refreshIntervalMs).toBe(600_000)
    const spacex = list.data.stocks[0]!
    expect(spacex).toMatchObject({ pairCount: 2, volume24h: 10_000, liquidity: 40_000, memeMarketCap: 2_000_000, volumeGrowth24h: null, activity7d: null })
    expect(spacex.topMemes.map((c) => c.slug)).toEqual([m1, m2]) // known market cap first
    for (const slug of pairingMap().stocks.map((s) => s.slug)) {
      expect(parseDetail(await read(e.dir, `stonks/${slug}`)).data.stock.slug).toBe(slug)
    }
    const detail = parseDetail(await read(e.dir, 'stonks/spacex')).data
    expect(detail.totalPaired).toBe(2)
    const c1 = detail.coins.find((c) => c.coin.slug === m1)!
    const c2 = detail.coins.find((c) => c.coin.slug === m2)!
    expect(c1.mint).toBe(m1)
    expect(c1).toMatchObject({ price: 0.5, change24h: 12.5, volume24h: 9_000, liquidity: 30_000, marketCap: 2_000_000, holders: null })
    // Null handling: unknown market cap stays null (never FDV), a quote-side coin has no 24h change, holders are null.
    expect(c2).toMatchObject({ marketCap: null, change24h: null, holders: null })
    expect(c2.sparkline7d).toEqual([])
    expect(e.log.entries.some((x) => x.event === 'refresh.ok')).toBe(true)
  })

  it('names the most liquid priced wrapper, with its mint and issuer, as the source of price and change', async () => {
    const m = addr('Mm', 43)
    const e = await env([entry(m, 'nvidia', MINTS.NVDAX, addr('Pq', 43))])
    e.gt.add(pool(addr('Pq', 43), m, MINTS.NVDAX, 8_000, 500))
    await publishTokenized(e.publisher)
    await refreshStonks(e.deps())
    const nvidia = parseDetail(await read(e.dir, 'stonks/nvidia')).data
    expect(nvidia.priceWrapper).toMatchObject({ mint: MINTS.NVDAX, issuer: 'xStocks', token: { symbol: 'NVDAx' } })
    expect(nvidia).toMatchObject({ price: 120, change24h: 2.5 })
    expect(nvidia.stock.coingeckoUrl).toBe('https://www.coingecko.com/en/coins/nvidia-xstock')
    // SpaceX's only wrapper has no price: unavailable, never a number from somewhere else.
    const spacex = parseDetail(await read(e.dir, 'stonks/spacex')).data
    expect(spacex).toMatchObject({ priceWrapper: null, price: null, change24h: null, totalPaired: 0, coins: [], activity7d: null })
  })

  it('says "unknown, not none" for a stock whose wrappers were not scanned, and "none" when they were', async () => {
    const m = addr('Mm', 52)
    const e = await env([entry(m, 'nvidia', MINTS.NVDAX, addr('Pq', 52))])
    e.gt.add(pool(addr('Pq', 52), m, MINTS.NVDAX, 8_000, 500))
    await refreshStonks(e.deps())
    const scanned = parseDetail(await read(e.dir, 'stonks/spacex'))
    expect(scanned.coverage.notes.join(' ')).toMatch(/No memecoin currently pairs to SPCX/)
    await e.membership.set(membershipState([entry(m, 'nvidia', MINTS.NVDAX, addr('Pq', 52))], { wrappers: { ...membershipState([]).wrappers, scannedMints: [MINTS.NVDAX] } }))
    e.clock.now = new Date(T0.getTime() + 60_000)
    await refreshStonks(e.deps())
    const unscanned = parseDetail(await read(e.dir, 'stonks/spacex'))
    expect(unscanned.coverage.notes.join(' ')).toMatch(/SPCXx was not scanned for pairings: the paired count of 0 means unknown, not none/)
    expect(unscanned.data.totalPaired).toBe(0)
  })

  it('falls through to the next wrapper when the most liquid one has no price', async () => {
    const m = addr('Mm', 44)
    const e = await env([entry(m, 'nvidia', MINTS.NVDAX, addr('Pq', 44))], { wrapperReserves: { [MINTS.NVDAX]: 3_000_000, [MINTS.NVDAON]: 40_000 } })
    e.gt.add(pool(addr('Pq', 44), m, MINTS.NVDAX, 8_000, 500))
    await publishTokenized(e.publisher)
    const snapshot = (await e.publisher.readEnvelope<TokenizedStocksPayload>('tokenized-stocks'))!
    snapshot.data.tokens[0]!.price = null // NVDAx unpriced
    await e.publisher.publish('tokenized-stocks', { observedFrom: snapshot.observedFrom, coverage: snapshot.coverage, data: snapshot.data })
    await refreshStonks(e.deps())
    expect(parseDetail(await read(e.dir, 'stonks/nvidia')).data.priceWrapper?.mint).toBe(MINTS.NVDAON)
  })

  it('publishes coverage: the unverified count, the shortfalls and the paired-pool and back-cast disclosures', async () => {
    const m = addr('Mm', 45)
    const e = await env([entry(m, 'spacex', MINTS.SPCXX, addr('Pq', 45))], {
      candidates: { ...emptyMembershipState().candidates, floorUsd: 5000, unverified: 3, impersonators: 2, qualified: 1 },
      wrappers: { universe: 7, eligible: 9, limit: 4, scanned: 4, truncated: ['SPCXx'], failed: [], scannedMints: [MINTS.SPCXX] },
    })
    e.gt.add(pool(addr('Pq', 45), m, MINTS.SPCXX, 8_000, 500))
    await publishTokenized(e.publisher)
    await refreshStonks(e.deps())
    const list = parseList(await read(e.dir, 'stonks'))
    expect(list.coverage.unverifiedPairings).toBe(3)
    expect(list.coverage.complete).toBe(false)
    const notes = list.coverage.notes.join('\n')
    expect(notes).toMatch(/4 of 9 wrappers/)
    expect(notes).toMatch(/200 pools per token; SPCXx/)
    expect(notes).toMatch(/3 candidates excluded/)
    expect(notes).toMatch(/2 tokens excluded for carrying the symbol of a canonical asset/)
    expect(notes).toMatch(/paired-pool metrics\), not all-market/)
    expect(notes).toMatch(/Token market cap is unknown for 1 of 1/)
    expect(notes).toMatch(/at least \$5,000/)
    expect(notes).toMatch(/volume growth needs a stored snapshot/)
    expect(notes).toMatch(/today's paired pools/)
    expect(list.observedFrom).toBe(T0.toISOString()) // oldest source observation: the GeckoTerminal fetch
  })

  it('observedFrom is the oldest source: an old tokenized snapshot makes a stock look old, not fresh', async () => {
    const m = addr('Mm', 46)
    const e = await env([entry(m, 'nvidia', MINTS.NVDAX, addr('Pq', 46))])
    e.gt.add(pool(addr('Pq', 46), m, MINTS.NVDAX, 8_000, 500))
    await publishTokenized(e.publisher)
    await refreshStonks(e.deps())
    expect(parseDetail(await read(e.dir, 'stonks/nvidia')).observedFrom).toBe('2026-10-22T09:55:00.000Z')
    expect(parseDetail(await read(e.dir, 'stonks/spacex')).observedFrom).toBe(T0.toISOString()) // no priced wrapper used
  })

  it('caps the detail list at the top 50 by market cap and always sends the full paired count', async () => {
    const entries: MembershipEntry[] = []
    const e = await env([])
    for (let i = 0; i < 60; i += 1) {
      const mint = addr('Mm', 100 + i)
      const poolAddress = addr('Pq', 100 + i)
      entries.push(entry(mint, 'spacex', MINTS.SPCXX, poolAddress))
      e.gt.add(pool(poolAddress, mint, MINTS.SPCXX, 10_000 + i, 100 + i))
      e.gt.tokens.set(mint, token(mint, { marketCapUsd: i < 55 ? 1_000_000 + i : null }))
    }
    await e.membership.set(membershipState(entries))
    await refreshStonks(e.deps())
    const detail = parseDetail(await read(e.dir, 'stonks/spacex')).data
    expect(DETAIL_COIN_CAP).toBe(50)
    expect(detail.coins).toHaveLength(50)
    expect(detail.totalPaired).toBe(60)
    expect(detail.coins[0]!.marketCap).toBe(1_000_054) // highest market cap first
    expect(detail.coins.every((c) => c.marketCap !== null)).toBe(true) // the 5 unknown-cap coins fall off the end
    const list = parseList(await read(e.dir, 'stonks'))
    expect(list.data.stocks[0]).toMatchObject({ pairCount: 60 })
    expect(list.data.stocks[0]!.topMemes).toHaveLength(4)
  })

  it('a failed build leaves every published envelope byte-identical and logs the failure', async () => {
    const m = addr('Mm', 47)
    const e = await env([entry(m, 'spacex', MINTS.SPCXX, addr('Pq', 47))])
    e.gt.add(pool(addr('Pq', 47), m, MINTS.SPCXX, 8_000, 500))
    await refreshStonks(e.deps())
    const before = { list: await e.publisher.readRaw('stonks'), detail: await e.publisher.readRaw('stonks/spacex') }
    e.clock.now = new Date(T0.getTime() + 5 * 60_000)
    e.gt.failPoolsMulti = new Error('upstream 500')
    await expect(refreshStonks(e.deps())).rejects.toThrow('upstream 500')
    expect(await e.publisher.readRaw('stonks')).toEqual(before.list)
    expect(await e.publisher.readRaw('stonks/spacex')).toEqual(before.detail)
    const failure = e.log.entries.find((x) => x.event === 'refresh.failed')
    expect(failure?.level).toBe('error')
    expect(failure?.fields).toMatchObject({ snapshot: STONKS_SNAPSHOT, error: 'upstream 500' })
    expect(e.log.entries.filter((x) => x.event === 'refresh.ok')).toHaveLength(1)
  })

  it('degrades when the token source fails: memecoin price and market cap are null and disclosed', async () => {
    const m = addr('Mm', 48)
    const e = await env([entry(m, 'spacex', MINTS.SPCXX, addr('Pq', 48))])
    e.gt.add(pool(addr('Pq', 48), m, MINTS.SPCXX, 8_000, 500))
    e.gt.failTokens = new Error('tokens down')
    await refreshStonks(e.deps())
    const detail = parseDetail(await read(e.dir, 'stonks/spacex'))
    expect(detail.data.coins[0]).toMatchObject({ price: null, marketCap: null, volume24h: 500 })
    expect(detail.coverage.notes.join(' ')).toMatch(/Token price and market cap source unavailable/)
  })

  it('ignores a reserve outlier at refresh time and discloses it', async () => {
    const good = addr('Mm', 49)
    const bogus = addr('Mm', 50)
    const e = await env([entry(good, 'spacex', MINTS.SPCXX, addr('Pq', 49)), entry(bogus, 'spacex', MINTS.SPCXX, addr('Pq', 50))])
    e.gt.add(pool(addr('Pq', 49), good, MINTS.SPCXX, 8_000, 500))
    e.gt.add(pool(addr('Pq', 50), bogus, MINTS.SPCXX, 32_800_000, 0.73))
    await refreshStonks(e.deps())
    const list = parseList(await read(e.dir, 'stonks'))
    expect(list.data.stocks[0]).toMatchObject({ pairCount: 2, liquidity: 8_000, volume24h: 500 })
    expect(list.coverage.notes.join(' ')).toMatch(/1 pool with implausible liquidity/)
  })

  it('publishes nothing until a membership exists, and an empty membership is a valid empty list', async () => {
    const e = await env([])
    await e.membership.set(emptyMembershipState())
    await refreshStonks(e.deps())
    expect(await e.publisher.readRaw('stonks')).toBeNull()
    expect(e.log.entries.some((x) => x.event === 'refresh.waiting')).toBe(true)

    await e.membership.set(membershipState([]))
    await refreshStonks(e.deps())
    expect(parseList(await read(e.dir, 'stonks')).data.stocks).toEqual([])
    expect(e.log.entries.some((x) => x.event === 'refresh.empty')).toBe(true)
  })

  it('serves 404 for an unsupported slug, 503 before the build and the envelope after', async () => {
    const m = addr('Mm', 51)
    const e = await env([entry(m, 'spacex', MINTS.SPCXX, addr('Pq', 51))])
    e.gt.add(pool(addr('Pq', 51), m, MINTS.SPCXX, 8_000, 500))
    const server = createApp({ publisher: e.publisher, map: pairingMap() })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
    try {
      expect((await fetch(`${base}/v1/stonks/not-a-stock`)).status).toBe(404)
      expect((await fetch(`${base}/v1/stonks/spacex`)).status).toBe(503)
      await refreshStonks(e.deps())
      expect((await fetch(`${base}/v1/stonks/not-a-stock`)).status).toBe(404)
      const ok = await fetch(`${base}/v1/stonks/spacex`)
      expect(ok.status).toBe(200)
      expect(parseDetail(await ok.json()).data.stock.slug).toBe('spacex')
      expect(parseList(await (await fetch(`${base}/v1/stonks`)).json()).data.stocks).toHaveLength(1)
    } finally {
      server.close()
    }
  })
})

describe('history: volume growth from persisted snapshots (fake clock)', () => {
  async function twoPools() {
    const a = addr('Mm', 60)
    const b = addr('Mm', 61)
    const e = await env([entry(a, 'spacex', MINTS.SPCXX, addr('Pq', 60)), entry(b, 'spacex', MINTS.SPCXX, addr('Pq', 61))])
    e.gt.add(pool(addr('Pq', 60), a, MINTS.SPCXX, 8_000, 1_000))
    e.gt.add(pool(addr('Pq', 61), b, MINTS.SPCXX, 8_000, 3_000))
    return { e, a, b }
  }
  const growthOf = async (dir: string) => parseList(await read(dir, 'stonks')).data.stocks[0]!.volumeGrowth24h

  it('is null for the first 24 hours, then compares like-for-like against the 24h-old snapshot', async () => {
    const { e } = await twoPools()
    await refreshStonks(e.deps())
    expect(await growthOf(e.dir)).toBeNull()

    e.clock.now = new Date(T0.getTime() + 12 * HOUR)
    await refreshStonks(e.deps())
    expect(await growthOf(e.dir)).toBeNull() // only a 12h-old snapshot exists

    e.clock.now = new Date(T0.getTime() + 24 * HOUR)
    e.gt.poolOverrides.set(addr('Pq', 60), { volume24hUsd: 2_000 })
    e.gt.poolOverrides.set(addr('Pq', 61), { volume24hUsd: 4_000 })
    await refreshStonks(e.deps())
    expect(await growthOf(e.dir)).toBeCloseTo(50, 9) // (6000 / 4000 - 1) * 100
  })

  it('leaves pools that joined since the earlier window out of both sides and says so', async () => {
    const { e } = await twoPools()
    await refreshStonks(e.deps())
    const c = addr('Mm', 62)
    e.gt.add(pool(addr('Pq', 62), c, MINTS.SPCXX, 9_000, 50_000)) // a new pair with a huge volume
    e.gt.tokens.set(c, token(c))
    await e.membership.set(
      membershipState([
        entry(addr('Mm', 60), 'spacex', MINTS.SPCXX, addr('Pq', 60)),
        entry(addr('Mm', 61), 'spacex', MINTS.SPCXX, addr('Pq', 61)),
        entry(c, 'spacex', MINTS.SPCXX, addr('Pq', 62)),
      ]),
    )
    e.clock.now = new Date(T0.getTime() + 24 * HOUR)
    await refreshStonks(e.deps())
    const list = parseList(await read(e.dir, 'stonks'))
    expect(list.data.stocks[0]!.volumeGrowth24h).toBeCloseTo(0, 9) // unchanged volume on the 2 common pools
    expect(list.data.stocks[0]!.pairCount).toBe(3)
    expect(list.coverage.notes.join(' ')).toMatch(/compares 2 pools present in both windows; 1 newly paired pool left out/)
  })

  it('survives a restart: snapshots are persisted on disk and reloaded', async () => {
    const { e } = await twoPools()
    await refreshStonks(e.deps())
    const reloaded = new HistoryStore(`${e.dir}/history.json`)
    await reloaded.load()
    expect(reloaded.get().snapshots).toHaveLength(1)
    const later = new Date(T0.getTime() + 24 * HOUR)
    const growth = reloaded.growth([addr('Pq', 60), addr('Pq', 61)], new Map([[addr('Pq', 60), 2_000], [addr('Pq', 61), 6_000]]), later)
    expect(growth.percent).toBeCloseTo(100, 9)
  })

  it('reports discarded legacy series while preserving sparse history and volume snapshots', async () => {
    const { e } = await twoPools()
    const file = `${e.dir}/history.json`
    const snapshots = [{ at: T0.toISOString(), pools: { p: 1 } }]
    const legacy = { fetchedAt: T0.toISOString(), startTs: 0, volumes: [0], closes: [null] }
    const current = { ...legacy, sparse: true, volumes: [null] }
    await writeFile(file, JSON.stringify({ snapshots, series: { legacy, current } }))
    const history = new HistoryStore(file)
    const log = memoryLogger()
    await history.load(log)
    expect(history.get()).toEqual({ snapshots, series: { current } })
    expect(log.entries).toMatchObject([{ event: 'history.legacy_series_discarded', fields: { discarded: 1 } }])
  })

  it('samples at most once per interval and drops snapshots past retention', async () => {
    const h = new HistoryStore(null)
    const v = new Map([['p', 1]])
    expect(h.recordSnapshot(T0, v)).toBe(true)
    expect(h.recordSnapshot(new Date(T0.getTime() + 5 * 60_000), v)).toBe(false)
    expect(h.recordSnapshot(new Date(T0.getTime() + 15 * 60_000), v)).toBe(true)
    h.recordSnapshot(new Date(T0.getTime() + 30 * HOUR), v)
    expect(h.get().snapshots).toHaveLength(1)
  })

  it('is null when the earlier window sums to zero', () => {
    const h = new HistoryStore(null)
    h.recordSnapshot(T0, new Map([['p', 0]]))
    expect(h.growth(['p'], new Map([['p', 5]]), new Date(T0.getTime() + 24 * HOUR)).percent).toBeNull()
  })
})

describe('history: 7d activity and sparklines from upstream OHLCV', () => {
  const hourly = (endTs: number, hours: number, volume: (age: number) => number) =>
    Array.from({ length: hours }, (_, i) => ({ ts: endTs - (hours - 1 - i) * 3600, close: 1 + i / 1000, volumeUsd: volume(hours - 1 - i) }))

  it('sums rolling 24h windows of today\'s pools and ends on the live 24h volume', () => {
    const now = T0
    const endTs = Math.floor(now.getTime() / 1000 / 3600) * 3600
    const h = new HistoryStore(null)
    h.setSeries('p1', toSeries(hourly(endTs, 200, () => 10), now.toISOString())!)
    h.setSeries('p2', toSeries(hourly(endTs, 200, () => 5), now.toISOString())!)
    const points = h.activity7d(['p1', 'p2'], new Map([['p1', 111], ['p2', 222]]), now)!
    expect(points).toHaveLength(7)
    expect(points.slice(0, 6)).toEqual(Array(6).fill(24 * 15)) // 24 hours x (10 + 5)
    expect(points[6]).toBe(333)
  })

  it('rejects gaps, short series and stale endpoints instead of inventing zero volume or carrying prices', () => {
    const h = new HistoryStore(null)
    const end = Math.floor(T0.getTime() / HOUR) * 3600
    const candles = hourly(end, 200, () => 0)
    h.setSeries('p', toSeries(candles, T0.toISOString())!)
    expect(h.weekMove('p', T0)).toBeCloseTo((1.198 / 1.030 - 1) * 100)
    expect(h.weekMove('p', new Date(T0.getTime() + 2 * HOUR))).toBeNull()
    expect(h.activity7d(['p'], new Map([['p', 0]]), T0)).toEqual(Array(7).fill(0))
    for (const sparse of [candles.filter((_, i) => i !== 100), candles.slice(-96)]) {
      h.setSeries('p', toSeries(sparse, T0.toISOString())!)
      expect(h.weekMove('p', T0)).toBeNull()
      expect(h.activity7d(['p'], new Map([['p', 1]]), T0)).toBeNull()
    }
  })

  it('is null unless EVERY pool has a recent series, so it never covers fewer pools than the totals', () => {
    const h = new HistoryStore(null)
    const endTs = Math.floor(T0.getTime() / 1000 / 3600) * 3600
    h.setSeries('p1', toSeries(hourly(endTs, 200, () => 10), T0.toISOString())!)
    expect(h.activity7d(['p1', 'p2'], new Map([['p1', 1], ['p2', 1]]), T0)).toBeNull()
    expect(h.activity7d(['p1'], new Map([['p1', 1]]), new Date(T0.getTime() + 25 * HOUR))).toBeNull() // series too old
    expect(h.activity7d([], new Map(), T0)).toBeNull()
  })

  it('the fast loop fetches OHLCV within its per-run budget, then publishes activity and a sparkline', async () => {
    const mints = [addr('Mm', 70), addr('Mm', 71), addr('Mm', 72)]
    const e = await env(mints.map((m, i) => entry(m, 'spacex', MINTS.SPCXX, addr('Pq', 70 + i))))
    const endTs = Math.floor(T0.getTime() / 1000 / 3600) * 3600
    mints.forEach((m, i) => {
      e.gt.add(pool(addr('Pq', 70 + i), m, MINTS.SPCXX, 8_000, 100))
      e.gt.candles.set(addr('Pq', 70 + i), hourly(endTs, 200, () => 4))
    })
    const deps = { ...e.deps(), ohlcvMaxPerRun: 2 }
    await refreshStonks(deps)
    expect(e.gt.calls.ohlcv).toBe(2)
    expect(parseList(await read(e.dir, 'stonks')).data.stocks[0]!.activity7d).toBeNull() // one pool still missing
    await refreshStonks(deps)
    expect(e.gt.calls.ohlcv).toBe(3) // only the missing one is fetched
    const activity = parseList(await read(e.dir, 'stonks')).data.stocks[0]!.activity7d!
    expect(activity).toHaveLength(7)
    expect(activity[0]).toBe(24 * 4 * 3)
    const coin = parseDetail(await read(e.dir, 'stonks/spacex')).data.coins[0]!
    expect(coin.sparkline7d.length).toBeGreaterThan(100)
    // Not refetched within the refresh window.
    await refreshStonks(deps)
    expect(e.gt.calls.ohlcv).toBe(3)
  })

  it('an OHLCV failure does not fail the build: activity stays unavailable', async () => {
    const m = addr('Mm', 73)
    const e = await env([entry(m, 'spacex', MINTS.SPCXX, addr('Pq', 73))])
    e.gt.add(pool(addr('Pq', 73), m, MINTS.SPCXX, 8_000, 100))
    e.gt.poolHourlyOhlcv = async () => {
      throw new Error('ohlcv down')
    }
    await refreshStonks(e.deps())
    expect(parseList(await read(e.dir, 'stonks')).data.stocks[0]!.activity7d).toBeNull()
  })
})

describe('buildStonks is pure over its inputs', () => {
  it('returns null without a membership and never calls upstream', async () => {
    const e = await env([])
    await e.membership.set(emptyMembershipState())
    expect(await buildStonks(e.deps())).toBeNull()
    expect(e.gt.calls.poolsMulti).toBe(0)
  })

  it('persisted history is created under the data dir on first record', async () => {
    const m = addr('Mm', 80)
    const e = await env([entry(m, 'spacex', MINTS.SPCXX, addr('Pq', 80))])
    e.gt.add(pool(addr('Pq', 80), m, MINTS.SPCXX, 8_000, 100))
    await refreshStonks(e.deps())
    expect(JSON.parse(await readFile(`${e.dir}/history.json`, 'utf8')).snapshots).toHaveLength(1)
  })
})
