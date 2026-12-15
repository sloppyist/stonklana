import { readdir } from 'node:fs/promises'
import type { AddressInfo } from 'node:net'
import { describe, expect, it } from 'vitest'
import { parseEnvelope, parseTokenizedStocksPayload } from '../../app/features/snapshot/parse.ts'
import { loadConfig } from '../src/config.ts'
import { discoverSharedPools, findSharedPools, SharedPoolStore } from '../src/jobs/shared-pools.ts'
import { refreshTokenizedStocks } from '../src/jobs/tokenized-stocks.ts'
import { memoryLogger } from '../src/log.ts'
import { Publisher } from '../src/publish.ts'
import { Scheduler } from '../src/scheduler.ts'
import { createApp } from '../src/server.ts'
import { createCoinGeckoClient } from '../src/upstream/coingecko.ts'
import { createGeckoTerminalClient, parsePools } from '../src/upstream/geckoterminal.ts'
import { createHttpClient, UpstreamError } from '../src/upstream/http.ts'
import { buildDeps, fixture, NOW, NVDAX, SHARED_POOL, testMap, tempDir, TSLAX } from './helpers.ts'

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers })

describe('http client', () => {
  it('spaces request starts by the minimum interval, even with concurrent callers', async () => {
    let clock = 0
    const sleeps: number[] = []
    const client = createHttpClient({
      name: 't',
      minIntervalMs: 1000,
      now: () => clock,
      sleep: async (ms) => {
        sleeps.push(ms)
        clock += ms
      },
      fetch: async () => json({}),
    })
    await Promise.all([client.getJson('https://x/1'), client.getJson('https://x/2'), client.getJson('https://x/3')])
    expect(sleeps).toEqual([1000, 1000])
  })

  it('retries 429 honouring Retry-After and 5xx with backoff, then succeeds', async () => {
    const responses = [json({}, 429, { 'retry-after': '7' }), json({}, 503), json({ ok: 1 })]
    const sleeps: number[] = []
    const client = createHttpClient({
      name: 't',
      minIntervalMs: 0,
      baseDelayMs: 100,
      sleep: async (ms) => void sleeps.push(ms),
      fetch: async () => responses.shift()!,
    })
    expect(await client.getJson('https://x')).toEqual({ ok: 1 })
    expect(sleeps.filter((s) => s > 0)).toEqual([7000, 200])
  })

  it('gives up after maxRetries and does not retry other 4xx', async () => {
    let calls = 0
    const always429 = createHttpClient({ name: 't', minIntervalMs: 0, maxRetries: 2, baseDelayMs: 1, sleep: async () => {}, fetch: async () => (calls++, json({}, 429)) })
    await expect(always429.getJson('https://x')).rejects.toBeInstanceOf(UpstreamError)
    expect(calls).toBe(3)
    calls = 0
    const notFound = createHttpClient({ name: 't', minIntervalMs: 0, sleep: async () => {}, fetch: async () => (calls++, json({}, 404)) })
    await expect(notFound.getJson('https://x')).rejects.toMatchObject({ status: 404 })
    expect(calls).toBe(1)
  })
})

describe('upstream clients', () => {
  it('keyless uses the public hosts and no key header; a key switches to the pro hosts and header', async () => {
    const seen: { url: string; headers: Record<string, string> }[] = []
    const fetcher = async (url: string | URL | Request, init?: RequestInit) => {
      seen.push({ url: String(url), headers: init?.headers as Record<string, string> })
      return json(String(url).includes('/coins/markets') ? [] : { data: [] })
    }
    for (const apiKey of [null, 'SECRET']) {
      const http = createHttpClient({ name: 't', minIntervalMs: 0, fetch: fetcher as typeof fetch })
      await createCoinGeckoClient(http, { apiKey }).coinsMarkets(['nvidia-xstock'])
      await createGeckoTerminalClient(http, { apiKey }).tokensMulti([NVDAX])
    }
    expect(seen[0]!.url).toMatch(/^https:\/\/api\.coingecko\.com\/api\/v3\/coins\/markets\?/)
    expect(seen[0]!.headers['x-cg-pro-api-key']).toBeUndefined()
    expect(seen[1]!.url).toBe(`https://api.geckoterminal.com/api/v2/networks/solana/tokens/multi/${NVDAX}`)
    expect(seen[2]!.url).toMatch(/^https:\/\/pro-api\.coingecko\.com\/api\/v3\/coins\/markets\?/)
    expect(seen[2]!.headers['x-cg-pro-api-key']).toBe('SECRET')
    expect(seen[3]!.url).toBe(`https://pro-api.coingecko.com/api/v3/onchain/networks/solana/tokens/multi/${NVDAX}`)
    expect(seen[3]!.headers['x-cg-pro-api-key']).toBe('SECRET')
  })

  it('builds outbound URLs only from mint-map ids and addresses, and refuses anything else in a path', async () => {
    const map = await testMap()
    const seen: string[] = []
    const http = createHttpClient({ name: 't', minIntervalMs: 0, fetch: (async (u: string) => (seen.push(u), json(String(u).includes('markets') ? [] : { data: [] }))) as unknown as typeof fetch })
    const wrappers = map.stocks.flatMap((s) => s.wrappers)
    const ids = wrappers.flatMap((w) => (w.coingeckoId ? [w.coingeckoId] : []))
    await createCoinGeckoClient(http, { apiKey: null }).coinsMarkets(ids)
    await createGeckoTerminalClient(http, { apiKey: null }).tokensMulti(wrappers.map((w) => w.mint))
    const idParam = new URL(seen[0]!).searchParams.get('ids')!.split(',')
    expect(new Set(idParam)).toEqual(new Set(ids))
    expect(seen[1]!.split('/multi/')[1]!.split(',').sort()).toEqual(wrappers.map((w) => w.mint).sort())
    await expect(createGeckoTerminalClient(http, { apiKey: null }).tokenPools('../../etc', 1)).rejects.toThrow(/non-address/)
  })

  it('the API key never appears in log output', async () => {
    const log = memoryLogger()
    const http = createHttpClient({ name: 'cg', minIntervalMs: 0, baseDelayMs: 1, maxRetries: 1, sleep: async () => {}, log, headers: { 'x-cg-pro-api-key': 'SECRET' }, fetch: async () => json({}, 500) })
    await expect(http.getJson('https://x')).rejects.toThrow()
    expect(JSON.stringify(log.entries)).not.toContain('SECRET')
  })

  it('config: the key is optional, defaults are loopback and keyless-slow', () => {
    const keyless = loadConfig({}, '/w')
    expect(keyless.coingeckoApiKey).toBeNull()
    expect(keyless.host).toBe('127.0.0.1')
    expect(keyless.underlyingFeed).toBe('none')
    expect(keyless.cgMinIntervalMs).toBeGreaterThanOrEqual(10_000)
    const keyed = loadConfig({ COINGECKO_API_KEY: 'k' }, '/w')
    expect(keyed.coingeckoApiKey).toBe('k')
    expect(keyed.cgMinIntervalMs).toBeLessThan(1000)
    expect(() => loadConfig({ UNDERLYING_FEED: 'bloomberg' }, '/w')).toThrow()
  })
})

describe('publisher', () => {
  const built = (n: number) => ({
    observedFrom: '2026-10-22T05:00:00.000Z',
    coverage: { complete: true, notes: [], unverifiedPairings: 0 },
    data: { n },
  })

  it('writes atomically (no temp files left) and the id depends only on content', async () => {
    const dir = await tempDir()
    let t = 0
    const publisher = new Publisher(dir, undefined, () => new Date(NOW.getTime() + t))
    const a = await publisher.publish('x', built(1))
    t = 5000
    const same = await publisher.publish('x', built(1))
    const other = await publisher.publish('x', built(2))
    expect(a.status).toBe('published')
    expect(same).toEqual({ status: 'unchanged', snapshotId: a.snapshotId })
    expect(other.snapshotId).not.toBe(a.snapshotId)
    expect(await readdir(dir)).toEqual(['x.json'])
  })

  it('publishes the refresh interval only when given, and a new interval is new content', async () => {
    const publisher = new Publisher(await tempDir())
    await publisher.publish('x', built(1))
    expect(await publisher.readEnvelope('x')).not.toHaveProperty('refreshIntervalMs')
    const slower = await publisher.publish('x', { ...built(1), refreshIntervalMs: 600_000 })
    expect(slower.status).toBe('published')
    expect((await publisher.readEnvelope('x'))?.refreshIntervalMs).toBe(600_000)
  })

  it('a failed write leaves the previous file untouched and cleans up', async () => {
    const dir = await tempDir()
    const publisher = new Publisher(dir)
    await publisher.publish('x', built(1))
    const before = await publisher.readRaw('x')
    const circular: Record<string, unknown> = {}
    circular.self = circular
    await expect(publisher.publish('x', { ...built(2), data: circular })).rejects.toThrow()
    expect((await publisher.readRaw('x'))!.equals(before!)).toBe(true)
    expect(await readdir(dir)).toEqual(['x.json'])
  })

  it('rejects path-like snapshot names', async () => {
    const publisher = new Publisher(await tempDir())
    await expect(publisher.publish('../evil', built(1))).rejects.toThrow(/invalid snapshot name/)
  })
})

describe('scheduler', () => {
  it('never runs a job concurrently: an overlapping tick is skipped and logged', async () => {
    const log = memoryLogger()
    const scheduler = new Scheduler(log)
    let running = 0
    let max = 0
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    scheduler.add({
      name: 'j',
      intervalMs: 1000,
      run: async () => {
        running += 1
        max = Math.max(max, running)
        await gate
        running -= 1
      },
    })
    const first = scheduler.runNow('j')
    expect(await scheduler.runNow('j')).toBe(false)
    expect(await scheduler.runNow('j')).toBe(false)
    release()
    expect(await first).toBe(true)
    expect(max).toBe(1)
    expect(log.entries.filter((e) => e.event === 'run.skipped_overlap')).toHaveLength(2)
    expect(scheduler.statuses()[0]).toMatchObject({ running: false, skippedOverlaps: 2, lastOutcome: 'ok' })
    expect(await scheduler.runNow('j')).toBe(true) // free again afterwards
  })

  it('a throwing job is contained and releases the guard', async () => {
    const log = memoryLogger()
    const scheduler = new Scheduler(log)
    scheduler.add({ name: 'bad', intervalMs: 1000, run: async () => { throw new Error('x') } })
    await scheduler.runNow('bad')
    expect(scheduler.statuses()[0]).toMatchObject({ running: false, lastOutcome: 'failed' })
    expect(log.entries.some((e) => e.event === 'run.failed')).toBe(true)
  })
})

describe('shared-pool discovery', () => {
  it('finds pools whose base and quote are both supported, keyed by address across overlapping pages', async () => {
    const pools = parsePools(await fixture('gt-pools-multi.json'))
    const found = findSharedPools([...pools, ...pools], new Set([NVDAX, TSLAX]))
    expect(found).toEqual([{ address: SHARED_POOL, mints: [NVDAX, TSLAX].sort(), volume24hUsd: 8182.5535670384 }])
  })

  it('scans only wrappers with volume, within the call budget, and reports what it covered', async () => {
    const { up } = await buildDeps()
    const pools = parsePools(await fixture('gt-pools-multi.json'))
    const scanned: string[] = []
    const store = new SharedPoolStore()
    const mints = (await testMap()).stocks.flatMap((s) => s.wrappers.map((w) => w.mint))
    const state = await discoverSharedPools({
      gt: { ...up.geckoTerminal, tokenPools: async (mint) => (scanned.push(mint), pools) },
      mints,
      pagesPerWrapper: 1,
      maxCalls: 3,
      store,
      now: () => NOW,
    })
    expect(state.wrappersEligible).toBe(5)
    expect(state.wrappersScanned).toBe(3)
    expect(scanned).toHaveLength(3)
    expect(state.pools.map((p) => p.address)).toEqual([SHARED_POOL])
    expect(store.get()).toBe(state)
  })
})

describe('HTTP server', () => {
  async function start(flags?: ReturnType<typeof loadConfig>['flags']) {
    const { deps, publisher } = await buildDeps()
    const server = createApp({ publisher, map: deps.map, flags })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
    return { deps, publisher, base, close: () => new Promise((r) => server.close(r)) }
  }

  it.each([false, true])('serves independent, default-off public flags (generator %s)', async (enabled) => {
    const config = loadConfig(enabled ? { IMAGE_GENERATOR_ENABLED: 'true' } : {})
    const s = await start(config.flags)
    try {
      expect(await (await fetch(`${s.base}/v1/flags`)).json()).toEqual({ imageGenerator: enabled, community: false, latestWeek: null })
    } finally {
      await s.close()
    }
  })

  it('keeps CORS on flags and on preflight for non-push routes', async () => {
    const s = await start()
    try {
      const flags = await fetch(`${s.base}/v1/flags`)
      expect(flags.status).toBe(200)
      expect(flags.headers.get('access-control-allow-origin')).toBe('*')
      expect(flags.headers.get('access-control-allow-methods')).toContain('GET')
      const preflight = await fetch(`${s.base}/v1/flags`, { method: 'OPTIONS' })
      expect(preflight.status).toBe(204)
      expect(preflight.headers.get('access-control-allow-origin')).toBe('*')
      expect(preflight.headers.get('access-control-allow-methods')).toContain('GET')
    } finally {
      await s.close()
    }
  })

  it('push paths carry no CORS when push is absent, and a failing push handler still sends no CORS', async () => {
    const s = await start()
    try {
      const method = await fetch(`${s.base}/v1/push/subscribe`, { method: 'POST', body: '{}' })
      expect(method.status).toBe(405)
      expect(method.headers.get('access-control-allow-origin')).toBeNull()
      const missing = await fetch(`${s.base}/v1/push/subscribe`)
      expect(missing.status).toBe(404)
      expect(missing.headers.get('access-control-allow-origin')).toBeNull()
      const preflight = await fetch(`${s.base}/v1/push/subscribe`, { method: 'OPTIONS' })
      expect(preflight.status).toBe(204)
      expect(preflight.headers.get('access-control-allow-origin')).toBeNull()
    } finally {
      await s.close()
    }

    const { deps, publisher } = await buildDeps()
    const failing = createApp({
      publisher,
      map: deps.map,
      push: {
        handle: async () => {
          throw new Error('boom')
        },
      },
    })
    await new Promise<void>((resolve) => failing.listen(0, '127.0.0.1', resolve))
    try {
      const res = await fetch(`http://127.0.0.1:${(failing.address() as AddressInfo).port}/v1/push/subscribe`, { method: 'POST', body: '{}' })
      expect(res.status).toBe(500)
      expect(res.headers.get('access-control-allow-origin')).toBeNull()
    } finally {
      await new Promise<void>((resolve) => failing.close(() => resolve()))
    }
  })

  it('serves the published bytes with CORS, and the app parser accepts them', async () => {
    const s = await start()
    try {
      expect((await fetch(`${s.base}/v1/tokenized-stocks`)).status).toBe(503) // nothing published yet
      await refreshTokenizedStocks({ ...s.deps, refreshIntervalMs: 600_000 })
      const res = await fetch(`${s.base}/v1/tokenized-stocks`)
      expect(res.status).toBe(200)
      expect(res.headers.get('access-control-allow-origin')).toBe('*')
      const body = Buffer.from(await res.arrayBuffer())
      expect(body.equals((await s.publisher.readRaw('tokenized-stocks'))!)).toBe(true)
      const parsed = parseEnvelope(JSON.parse(body.toString()), parseTokenizedStocksPayload)
      expect(parsed.data.tokens.length).toBeGreaterThan(0)
      expect(parsed.refreshIntervalMs).toBe(600_000)
      const preflight = await fetch(`${s.base}/v1/tokenized-stocks`, { method: 'OPTIONS' })
      expect(preflight.status).toBe(204)
      expect((await fetch(`${s.base}/v1/tokenized-stocks`, { method: 'POST' })).status).toBe(405)
    } finally {
      await s.close()
    }
  })

  it('stonks: 404 for an unsupported slug, 503 not built yet for a supported one and the list', async () => {
    const s = await start()
    try {
      expect((await fetch(`${s.base}/v1/stonks`)).status).toBe(503)
      expect((await fetch(`${s.base}/v1/stonks/nvidia`)).status).toBe(503)
      expect((await fetch(`${s.base}/v1/stonks/not-a-stock`)).status).toBe(404)
      expect((await fetch(`${s.base}/v1/stonks/..%2Fetc`)).status).toBe(404)
      expect(await (await fetch(`${s.base}/v1/stonks`)).json()).toEqual({ error: 'not built yet' })
      expect((await fetch(`${s.base}/healthz`)).status).toBe(200)
      expect((await fetch(`${s.base}/nope`)).status).toBe(404)
    } finally {
      await s.close()
    }
  })
})
