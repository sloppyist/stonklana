import { describe, expect, it } from 'vitest'
import {
  CANONICAL_DENYLIST,
  impersonatesCanonical,
  defaultPairingConfig,
  findCandidates,
  isSuspectPool,
  judgeCandidate,
  MembershipStore,
  runMembership,
} from '../src/jobs/pairing.ts'
import { parseOhlcv, parsePools, parseTokens } from '../src/upstream/geckoterminal.ts'
import { addr, FakeCg, FakeGt, marketRow, MINTS, pairingMap, pool, token } from './pairing-helpers.ts'
import { fixture } from './helpers.ts'

const cfg = defaultPairingConfig
const wrappers = new Set(pairingMap().stocks.flatMap((s) => s.wrappers.map((w) => w.mint)))

type Expected = { symbol: string; mint: string; trueLargestPool: string; trueLargestReserveUsd: number; wrapperPoolIsLargest: boolean; cappedAtPage10: boolean }
const outcomes = async () => (await fixture<Expected[]>('d2-competing-pool-outcomes.json')).reduce<Record<string, Expected>>((m, x) => ({ ...m, [x.symbol]: x }), {})
const recorded = async (name: string) => parsePools(await fixture(`d2-competing-pools-${name}.json`))

describe('parsing recorded GeckoTerminal responses', () => {
  it('reads the wrapper on either side of real pools', async () => {
    const page = parsePools(await fixture('d2-wrapper-pools-SPCXx-page1.json'))
    const asBase = page.filter((p) => p.baseMint === MINTS.SPCXX).length
    const asQuote = page.filter((p) => p.quoteMint === MINTS.SPCXX).length
    expect(asBase).toBeGreaterThan(0)
    expect(asQuote).toBeGreaterThan(0) // "SPCX / SPCXx"
    const launchpad = parsePools(await fixture('d2-wrapper-pools-SPCXx-launchpad.json'))
    expect(launchpad.every((p) => p.quoteMint === MINTS.SPCXX && p.dex === 'stonkfun')).toBe(true)
  })

  it('keeps token-level market cap null when the upstream has none, never falling back to FDV', async () => {
    const tokens = parseTokens(await fixture('d2-tokens-multi.json'))
    const solomon = tokens.find((t) => t.symbol === 'SOLOMON')!
    expect(solomon.marketCapUsd).toBeNull()
    expect(solomon.fdvUsd).toBeGreaterThan(0)
    expect(tokens.find((t) => t.symbol === 'ORE')!.marketCapUsd).toBeGreaterThan(0)
    expect(tokens.find((t) => t.symbol === 'PLINTO')!.launchpad).toBe(true)
  })

  it('parses hourly OHLCV oldest first', async () => {
    const candles = parseOhlcv(await fixture('d2-pool-ohlcv-hour.json'))
    expect(candles.length).toBeGreaterThan(5)
    expect(candles.map((c) => c.ts)).toEqual([...candles.map((c) => c.ts)].sort((a, b) => a - b))
    expect(() => parseOhlcv({})).toThrow()
  })
})

describe('the largest-pool test (spec 5.2)', () => {
  it('qualifies a memecoin whose wrapper pool is the largest (recorded STONKS / SPYx)', async () => {
    const expected = (await outcomes()).STONKS!
    const result = judgeCandidate(expected.mint, await recorded('STONKS'), true, wrappers, cfg)
    expect(result).toMatchObject({ status: 'qualified', wrapperMint: MINTS.SPYX, candidateSide: 'base' })
    expect(result.status === 'qualified' && result.winner.address).toBe(expected.trueLargestPool)
  })

  it('is not fooled by the batched top-pool shortcut (recorded Pawbook / METAx)', async () => {
    const expected = (await outcomes()).Pawbook!
    const result = judgeCandidate(expected.mint, await recorded('Pawbook'), true, wrappers, cfg)
    expect(result.status).toBe('qualified')
    expect(result.status === 'qualified' && result.winner.address).toBe(expected.trueLargestPool)
    expect(result.status === 'qualified' && result.wrapperMint).toBe(MINTS.METAX)
  })

  it('rejects a memecoin whose largest pool is a competing non-wrapper pool (recorded ELON)', async () => {
    const expected = (await outcomes()).ELON!
    // The recorded page is trimmed: add the pools the expected file names, so the full listing is as measured.
    const pools = [
      ...(await recorded('ELON')),
      pool(expected.trueLargestPool, expected.mint, MINTS.SOL, expected.trueLargestReserveUsd, 500_000),
      pool(addr('Cn', 1), MINTS.CRCLX, expected.mint, 89_431.05, 20_000), // wrapper as BASE, loses
    ]
    const result = judgeCandidate(expected.mint, pools, true, wrappers, cfg)
    expect(result).toMatchObject({ status: 'lost' })
    expect(result.status === 'lost' && result.winner.address).toBe(expected.trueLargestPool)
  })

  it('qualifies when the wrapper is the BASE token of the winning pool (the case quote-only misses)', () => {
    const meme = addr('Mm', 1)
    const pools = [pool(addr('Pq', 1), MINTS.CRCLX, meme, 40_000, 100), pool(addr('Pq', 2), meme, MINTS.SOL, 9_000, 5_000)]
    const result = judgeCandidate(meme, pools, true, wrappers, cfg)
    expect(result).toMatchObject({ status: 'qualified', wrapperMint: MINTS.CRCLX, candidateSide: 'quote' })
  })

  it('breaks an exact liquidity tie by the lowest pool address, whatever the listing order', () => {
    const meme = addr('Mm', 2)
    const lowWrapper = pool('Aaa11111111111111111111111111111111111111111', meme, MINTS.SPCXX, 20_000, 1)
    const highSol = pool('Zzz11111111111111111111111111111111111111111', meme, MINTS.SOL, 20_000, 99_000)
    for (const order of [[lowWrapper, highSol], [highSol, lowWrapper]]) {
      expect(judgeCandidate(meme, order, true, wrappers, cfg)).toMatchObject({ status: 'qualified', wrapperMint: MINTS.SPCXX })
    }
    // Flip the addresses: the non-wrapper pool now has the lowest address and wins.
    const lowSol = pool('Aaa11111111111111111111111111111111111111111', meme, MINTS.SOL, 20_000, 1)
    const highWrapper = pool('Zzz11111111111111111111111111111111111111111', meme, MINTS.SPCXX, 20_000, 99_000)
    for (const order of [[lowSol, highWrapper], [highWrapper, lowSol]]) {
      expect(judgeCandidate(meme, order, true, wrappers, cfg).status).toBe('lost')
    }
  })

  it('does not verify a candidate whose listing hit the 200-pool cap (recorded cbBTC) or failed', async () => {
    const meme = (await outcomes()).cbBTC!.mint
    const page = await recorded('cbBTC')
    expect(judgeCandidate(meme, page, false, wrappers, cfg)).toEqual({ status: 'unverified', reason: 'incomplete-coverage' })
    expect(judgeCandidate(meme, [], true, wrappers, cfg)).toEqual({ status: 'unverified', reason: 'no-usable-pools' })
  })

  it('ignores a reserve outlier (huge reserve, almost no volume) instead of trusting it', () => {
    const meme = addr('Mm', 3)
    const bogus = pool(addr('Pq', 3), meme, MINTS.SOL, 32_800_000, 0.73) // the SOLOMON / GLDx pattern
    const wrapperPool = pool(addr('Pq', 4), meme, MINTS.SPCXX, 20_000, 3_000)
    expect(isSuspectPool(bogus, cfg)).toBe(true)
    expect(isSuspectPool(wrapperPool, cfg)).toBe(false)
    expect(judgeCandidate(meme, [bogus, wrapperPool], true, wrappers, cfg)).toMatchObject({ status: 'qualified' })
    // An outlier cannot win for a wrapper either.
    const bogusWrapper = pool(addr('Pq', 5), meme, MINTS.SPCXX, 32_800_000, 0.73)
    expect(judgeCandidate(meme, [bogusWrapper], true, wrappers, cfg)).toEqual({ status: 'unverified', reason: 'no-usable-pools' })
    // A deep pool WITH real volume is genuine liquidity.
    expect(isSuspectPool(pool(addr('Pq', 6), meme, MINTS.SOL, 32_800_000, 900_000), cfg)).toBe(false)
  })
})

describe('candidate discovery', () => {
  it('finds counterparties on either side and drops wrapper-vs-wrapper pools, denylisted mints and sub-floor pools', () => {
    const asBase = addr('Mm', 10)
    const asQuote = addr('Mm', 11)
    const dust = addr('Mm', 12)
    const lookalikeUsdc = addr('Mm', 13) // a symbol "USDC" with a non-canonical mint is NOT on the denylist
    const pools = [
      pool(addr('Pq', 10), MINTS.SPCXX, asBase, 12_000, 10), // wrapper base, counterparty quote
      pool(addr('Pq', 11), asQuote, MINTS.SPCXX, 8_000, 10),
      pool(addr('Pq', 12), MINTS.NVDAX, MINTS.SPCXX, 900_000, 10), // wrapper vs wrapper
      pool(addr('Pq', 13), MINTS.SPCXX, MINTS.USDC, 5_000_000, 900_000), // denylisted by mint
      pool(addr('Pq', 14), MINTS.SPCXX, dust, 4_999, 10),
      pool(addr('Pq', 15), MINTS.SPCXX, lookalikeUsdc, 7_000, 10),
      pool(addr('Pq', 16), MINTS.SPCXX, addr('Mm', 14), 32_800_000, 0.73), // outlier pool
    ]
    const found = findCandidates(pools, wrappers, cfg)
    expect(found.candidates.map((c) => c.mint).sort()).toEqual([asBase, asQuote, lookalikeUsdc].sort())
    expect(found).toMatchObject({ wrapperVsWrapperPools: 1, denylisted: 1, belowFloor: 1, outlierPools: 1 })
    expect(found.candidates[0]?.mint).toBe(asBase) // biggest wrapper pool first
  })

  it('uses a wrapper-pool floor that is configurable', () => {
    const meme = addr('Mm', 15)
    const pools = [pool(addr('Pq', 17), MINTS.SPCXX, meme, 6_000, 1)]
    expect(findCandidates(pools, wrappers, cfg).candidates).toHaveLength(1)
    expect(findCandidates(pools, wrappers, { ...cfg, minLiquidityUsd: 10_000 }).candidates).toHaveLength(0)
  })

  it('flags a canonical symbol on a different mint, case-insensitively, and never the canonical mint itself', () => {
    const canonicalUsdc = Object.keys(CANONICAL_DENYLIST).find((m) => CANONICAL_DENYLIST[m] === 'USDC') as string
    expect(impersonatesCanonical(addr('Mm', 40), 'USDC')).toBe(true)
    expect(impersonatesCanonical(addr('Mm', 40), ' usdt ')).toBe(true)
    expect(impersonatesCanonical(addr('Mm', 40), 'Wsol')).toBe(true)
    expect(impersonatesCanonical(addr('Mm', 40), 'jitosol')).toBe(true)
    expect(impersonatesCanonical(addr('Mm', 40), 'PEPE')).toBe(false)
    expect(impersonatesCanonical(addr('Mm', 40), null)).toBe(false)
    expect(impersonatesCanonical(canonicalUsdc, 'USDC')).toBe(false) // canonical assets match on mint
  })

  it('the denylist holds only valid, distinct mints', () => {
    const mints = Object.keys(CANONICAL_DENYLIST)
    expect(new Set(mints).size).toBe(mints.length)
    for (const m of mints) expect(m).toMatch(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/)
  })
})

describe('the membership run (slow loop)', () => {
  async function scenario() {
    const gt = new FakeGt({ [MINTS.SPCXX]: 2_000_000, [MINTS.METAX]: 900_000, [MINTS.SPYX]: 500_000, [MINTS.CRCLX]: 100_000 })
    const win = addr('Mm', 20) // wins against SOL, quoted in SPCXx
    const loser = addr('Mm', 21) // has a deeper SOL pool
    const both = addr('Mm', 22) // pairs with two wrappers; the larger pool wins, assigned once
    const tie = addr('Mm', 23) // tie between a SPCXx and a METAx pool: the lowest address wins
    const capped = addr('Mm', 24) // more than 200 pools
    const established = addr('Mm', 25) // has a CoinGecko id outside the meme categories
    const knownMeme = addr('Mm', 26) // has a CoinGecko id inside a meme category
    const fakeUsdc = addr('Mm', 27) // a "usdc" lookalike on a non-canonical mint, with a qualifying pool
    for (const m of [win, loser, both, tie, capped, established, knownMeme]) gt.tokens.set(m, token(m))
    gt.tokens.set(established, token(established, { coingeckoCoinId: 'some-defi' }))
    gt.tokens.set(knownMeme, token(knownMeme, { coingeckoCoinId: 'real-meme', marketCapUsd: 5_000_000 }))

    gt.add(pool(addr('Pq', 20), win, MINTS.SPCXX, 30_000, 900))
    gt.add(pool(addr('Pq', 21), win, MINTS.SOL, 9_000, 4_000))
    gt.add(pool(addr('Pq', 22), loser, MINTS.SPCXX, 10_000, 100))
    gt.add(pool(addr('Pq', 23), loser, MINTS.SOL, 800_000, 100_000))
    gt.add(pool(addr('Pq', 24), both, MINTS.SPCXX, 12_000, 100))
    gt.add(pool(addr('Pq', 25), MINTS.METAX, both, 60_000, 100)) // larger: the META pair wins
    gt.add(pool('Aaa11111111111111111111111111111111111111111', tie, MINTS.METAX, 15_000, 100))
    gt.add(pool('Zzz11111111111111111111111111111111111111111', tie, MINTS.SPCXX, 15_000, 100))
    for (let i = 0; i < 200; i += 1) gt.add(pool(addr('Pq', 100 + i), capped, i === 0 ? MINTS.SPCXX : MINTS.SOL, i === 0 ? 50_000 : 100 + i, 10))
    gt.add(pool(addr('Pq', 26), established, MINTS.SPCXX, 20_000, 100))
    gt.add(pool(addr('Pq', 27), knownMeme, MINTS.SPCXX, 20_000, 100))
    gt.tokens.set(fakeUsdc, token(fakeUsdc, { symbol: 'usdc' }))
    gt.add(pool(addr('Pq', 29), fakeUsdc, MINTS.SPCXX, 20_000, 100))
    gt.add(pool(addr('Pq', 28), MINTS.SPCXX, MINTS.USDC, 4_000_000, 900_000))
    const cg = new FakeCg()
    cg.categories.set('meme-token', [marketRow('real-meme', 'real-meme-page')])
    const store = new MembershipStore()
    const state = await runMembership({ map: pairingMap(), gt, coingecko: cg, store, config: {}, now: () => new Date('2026-10-22T10:00:00Z') })
    return { gt, cg, store, state, win, loser, both, tie, capped, established, knownMeme, fakeUsdc }
  }

  it('assigns each qualifying mint once, breaks ties by address, and excludes what cannot be verified', async () => {
    const { state, win, loser, both, tie, capped, established, knownMeme, fakeUsdc } = await scenario()
    const by = new Map(state.entries.map((e) => [e.mint, e]))
    expect(new Set(state.entries.map((e) => e.mint)).size).toBe(state.entries.length)
    expect(by.get(win)).toMatchObject({ stockSlug: 'spacex', candidateSide: 'base' })
    expect(by.has(loser)).toBe(false) // deeper SOL pool
    expect(by.get(both)).toMatchObject({ stockSlug: 'meta', wrapperMint: MINTS.METAX, candidateSide: 'quote' })
    expect(by.get(tie)).toMatchObject({ poolAddress: 'Aaa11111111111111111111111111111111111111111', stockSlug: 'meta' })
    expect(by.has(capped)).toBe(false) // wrapper pool is biggest but coverage is incomplete
    expect(by.has(established)).toBe(false)
    expect(by.get(knownMeme)).toMatchObject({ stockSlug: 'spacex', coingeckoId: 'real-meme', coingeckoUrl: 'https://www.coingecko.com/en/coins/real-meme-page' })
    expect(state.candidates).toMatchObject({ unverified: 1, lostLargestPool: 1, classifiedOut: 1, impersonators: 1, qualified: 4, denylisted: 1 })
    expect(by.has(fakeUsdc)).toBe(false) // symbol of a canonical asset on the wrong mint
    expect(state.classification.categoriesAvailable).toBe(true)
  })

  it('reads every page of a listing and records the request count and duration', async () => {
    const { gt, state } = await scenario()
    expect(gt.calls.tokenPools).toBeGreaterThan(15)
    expect(state.requests.geckoterminal).toBe(gt.calls.tokensMulti + gt.calls.tokenPools)
    expect(state.requests.coingecko).toBeGreaterThan(0)
    expect(state.wrappers).toMatchObject({ universe: 7, eligible: 4, scanned: 4 })
    expect(state.computedAt).toBe('2026-10-22T10:00:00.000Z')
  })

  it('PAIRING_WRAPPER_LIMIT scans only the most liquid wrappers and says so', async () => {
    const gt = new FakeGt({ [MINTS.SPCXX]: 2_000_000, [MINTS.METAX]: 900_000 })
    const meme = addr('Mm', 30)
    const other = addr('Mm', 31)
    gt.tokens.set(meme, token(meme))
    gt.tokens.set(other, token(other))
    gt.add(pool(addr('Pq', 30), meme, MINTS.SPCXX, 20_000, 1)).add(pool(addr('Pq', 31), other, MINTS.METAX, 20_000, 1))
    const state = await runMembership({ map: pairingMap(), gt, coingecko: new FakeCg(), store: new MembershipStore(), config: { wrapperLimit: 1 } })
    expect(state.wrappers).toMatchObject({ eligible: 2, limit: 1, scanned: 1 })
    expect(state.entries.map((e) => e.mint)).toEqual([meme])
  })

  it('treats CoinGecko-listed tokens as non-memes when the category lists are unavailable', async () => {
    const gt = new FakeGt({ [MINTS.SPCXX]: 2_000_000 })
    const meme = addr('Mm', 32)
    gt.tokens.set(meme, token(meme, { coingeckoCoinId: 'real-meme' }))
    gt.add(pool(addr('Pq', 32), meme, MINTS.SPCXX, 20_000, 1))
    const cg = new FakeCg()
    cg.fail = true
    const state = await runMembership({ map: pairingMap(), gt, coingecko: cg, store: new MembershipStore() })
    expect(state.entries).toEqual([])
    expect(state.classification.categoriesAvailable).toBe(false)
  })

  it('fails (keeping the previous membership) when nothing could be scanned', async () => {
    const gt = new FakeGt({ [MINTS.SPCXX]: 2_000_000 })
    gt.failListing.add(MINTS.SPCXX)
    const store = new MembershipStore()
    await expect(runMembership({ map: pairingMap(), gt, coingecko: new FakeCg(), store })).rejects.toThrow(/no wrapper could be scanned/)
    expect(store.get().computedAt).toBeNull()
  })
})
