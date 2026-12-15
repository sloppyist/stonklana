import { createHash } from 'node:crypto'
import { writeFile, stat } from 'node:fs/promises'
import type { AddressInfo } from 'node:net'
import { describe, expect, it, vi } from 'vitest'
import type { StonksPayload } from '../src/contract.ts'
import { createExpoPushClient, type ExpoPushClient, type ExpoPushMessage, type ExpoPushTicket } from '../src/expo-push.ts'
import { buildStonkRecap, DUE_SLACK_MS, PUSH_RECEIPT_DELAY_MS, runPushRecap, sendApprovedRecaps } from '../src/jobs/push-recap.ts'
import { loadConfig } from '../src/config.ts'
import { memoryLogger } from '../src/log.ts'
import { Publisher } from '../src/publish.ts'
import { createPushHandler, isExpoPushToken } from '../src/push.ts'
import { PushTokenStore } from '../src/push-tokens.ts'
import { createApp } from '../src/server.ts'
import { buildDeps, NOW, tempDir } from './helpers.ts'

const TOKEN_A = 'ExponentPushToken[aaaaaaaaaaaaaaaaaaaaaa]'
const TOKEN_B = 'ExpoPushToken[bbbbbbbbbbbbbbbbbbbbbb]'
const TOKEN_C = '11111111-2222-3333-4444-555555555555'
const DAY = 24 * 60 * 60_000

const coverage = { complete: true, notes: [], unverifiedPairings: 0 }
const asset = { slug: 'nvidia', name: 'NVIDIA', symbol: 'NVDA', logoUrl: null, coingeckoUrl: null }

function stock(overrides: Partial<StonksPayload['stocks'][number]> = {}): StonksPayload['stocks'][number] {
  return {
    stock: asset,
    change24h: null,
    memeMarketCap: null,
    volume24h: 152_000,
    volumeGrowth24h: null,
    liquidity: null,
    pairCount: 6,
    topMemes: [],
    activity7d: null,
    ...overrides,
  }
}

function board(stocks: StonksPayload['stocks']): StonksPayload {
  return { stocks }
}

function publishedBoard(
  publisher: Publisher,
  stocks: StonksPayload['stocks'],
  observedFrom = NOW.toISOString(),
  refreshIntervalMs = 600_000,
) {
  return publisher.publish('stonks', { observedFrom, coverage, refreshIntervalMs, data: board(stocks) })
}

describe('Expo push token validation and config', () => {
  it('accepts current, legacy and UUID Expo push tokens and rejects anything else', () => {
    for (const token of [TOKEN_A, TOKEN_B, TOKEN_C]) expect(isExpoPushToken(token)).toBe(true)
    for (const token of ['', 'native-fcm-token', 'ExponentPushToken[]', 'ExponentPushToken[abc', null, 42, TOKEN_A + 'x'.repeat(300)]) {
      expect(isExpoPushToken(token)).toBe(false)
    }
  })

  it('is off by default and refuses an enabled cadence faster than daily', () => {
    const off = loadConfig({}, '/w')
    expect(off.push.recapEnabled).toBe(false)
    expect(off.push.reviewPersonalized).toBe(true)
    expect(loadConfig({ PUSH_PERSONALIZED_REVIEW: '0' }).push.reviewPersonalized).toBe(false)
    expect(off.push.recapIntervalMs).toBe(DAY)
    expect(off.push.tokensPath).toBe('/w/data/push-tokens.json')
    const on = loadConfig({ PUSH_RECAPS_ENABLED: '1', PUSH_RECAP_INTERVAL_MS: String(2 * DAY) }, '/w')
    expect(on.push.recapEnabled).toBe(true)
    expect(on.push.recapIntervalMs).toBe(2 * DAY)
    expect(() => loadConfig({ PUSH_RECAPS_ENABLED: '1', PUSH_RECAP_INTERVAL_MS: '3600000' }, '/w')).toThrow(/at least 86400000/)
  })
})

describe('push token store', () => {
  it('migrates a private legacy file once and cannot resurrect a deleted token', async () => {
    const path = (await tempDir()) + '/legacy.json'
    const raw = JSON.stringify({ tokens: [{ token: TOKEN_A, createdAt: NOW.toISOString(), updatedAt: NOW.toISOString() }] })
    await writeFile(path, raw)
    const store = new PushTokenStore(path, () => NOW)
    await store.load()
    expect(store.get(TOKEN_A)?.token).toBe(TOKEN_A)
    await expect(stat(path)).rejects.toMatchObject({ code: 'ENOENT' })
    await expect(store.upsert(TOKEN_A, [], 'new-owner')).rejects.toMatchObject({ status: 403 })
    await expect(store.remove(TOKEN_A)).rejects.toMatchObject({ status: 403 })
    expect(store.get(TOKEN_A)?.token).toBe(TOKEN_A)
    // Pruning (e.g. DeviceNotRegistered) deletes without going through authorize().
    await store.removeMany([TOKEN_A])
    await writeFile(path, raw)
    const again = new PushTokenStore(path, () => NOW)
    await again.load()
    expect(again.list()).toEqual([])
  })

  it('persists only the token and its timestamps, preserves createdAt and deletes records', async () => {
    const dir = await tempDir()
    let t = Date.parse('2026-10-22T06:00:00.000Z')
    const store = new PushTokenStore(`${dir}/push-tokens.json`, () => new Date(t))
    await store.upsert(TOKEN_A, [], 'owner-hash')
    t += 5_000
    await store.upsert(TOKEN_A, [], 'owner-hash')
    const record = store.get(TOKEN_A)!
    expect(record.createdAt).toBe('2026-10-22T06:00:00.000Z')
    expect(record.updatedAt).toBe('2026-10-22T06:00:05.000Z')
    t += 5_000
    await store.markSent([TOKEN_A], new Date(t))
    expect((await stat(store.path + '.sqlite')).mode & 0o777).toBe(0o600)
    expect(Object.keys(store.get(TOKEN_A)!).sort()).toEqual(['createdAt', 'lastSentAt', 'token', 'updatedAt'])
    const reloaded = new PushTokenStore(store.path, () => new Date(t))
    await reloaded.load()
    expect(reloaded.get(TOKEN_A)?.lastSentAt).toBe(new Date(t).toISOString())
    expect(await reloaded.remove(TOKEN_A, 'owner-hash')).toBe(true)
    expect(reloaded.get(TOKEN_A)).toBeNull()
  })

  it('requires a matching credential to remove a registration and never deletes legacy rows', async () => {
    const dir = await tempDir()
    const store = new PushTokenStore(`${dir}/push-tokens.json`, () => NOW)
    await store.upsert(TOKEN_A) // legacy registration: owner=NULL
    await expect(store.remove(TOKEN_A)).rejects.toMatchObject({ status: 403 })
    await expect(store.remove(TOKEN_A, 'some-owner-hash')).rejects.toMatchObject({ status: 403 })
    expect(store.get(TOKEN_A)?.token).toBe(TOKEN_A)
    await expect(store.upsert(TOKEN_A, [], 'some-owner-hash')).rejects.toMatchObject({ status: 403 })
    await store.upsert(TOKEN_B, [], 'owner-hash')
    await expect(store.remove(TOKEN_B)).rejects.toMatchObject({ status: 403 })
    await expect(store.remove(TOKEN_B, 'wrong-owner-hash')).rejects.toMatchObject({ status: 403 })
    expect(store.get(TOKEN_B)?.token).toBe(TOKEN_B)
    expect(await store.remove(TOKEN_B, 'owner-hash')).toBe(true)
    expect(store.get(TOKEN_B)).toBeNull()
  })
})

describe('push subscribe and unsubscribe HTTP endpoints', () => {
  async function start(subscribePerMinute = 20, recapEnabled = true) {
    const { deps, publisher, dir } = await buildDeps()
    const store = new PushTokenStore(`${dir}/push-tokens.json`, () => NOW)
    await store.load()
    const server = createApp({
      publisher,
      map: deps.map,
      push: createPushHandler({ store, config: { recapEnabled, subscribePerMinute, trustForwardedFor: false } }),
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    return { base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, store, close: () => new Promise((r) => server.close(r)) }
  }

  const post = (base: string, path: string, body: unknown) =>
    fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body && typeof body === "object" && !Array.isArray(body) ? { credential: "a".repeat(64), ...body } : body) })

  const corsHeaders = (res: Response) => [...res.headers.entries()].filter(([name]) => name.startsWith('access-control-'))

  it('stores a valid token on subscribe and deletes it on unsubscribe', async () => {
    const s = await start()
    try {
      expect((await post(s.base, '/v1/push/subscribe', { token: TOKEN_A })).status).toBe(200)
      expect(s.store.get(TOKEN_A)).toMatchObject({ token: TOKEN_A })
      expect((await post(s.base, '/v1/push/unsubscribe', { token: TOKEN_A })).status).toBe(200)
      expect(s.store.get(TOKEN_A)).toBeNull()
      expect((await post(s.base, '/v1/push/unsubscribe', { token: TOKEN_A })).status).toBe(200)
    } finally {
      await s.close()
    }
  })

  it('rejects anonymous unsubscribe of a legacy registration', async () => {
    const s = await start()
    try {
      await s.store.upsert(TOKEN_A) // legacy registration: owner=NULL
      const anonymous = await fetch(`${s.base}/v1/push/unsubscribe`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ token: TOKEN_A }),
      })
      expect(anonymous.status).toBe(403)
      expect(s.store.get(TOKEN_A)).not.toBeNull()
      // No credential can match a NULL owner, so a credentialed request is rejected too.
      expect((await post(s.base, '/v1/push/unsubscribe', { token: TOKEN_A })).status).toBe(403)
      expect(s.store.get(TOKEN_A)).not.toBeNull()
    } finally {
      await s.close()
    }
  })

  it('validates and replaces stars without resetting the delivery clock', async () => {
    const s = await start()
    const subscribe = (watchlist: unknown) => post(s.base, '/v1/push/subscribe', { token: TOKEN_A, watchlist })
    try {
      for (const invalid of [['pair/../bad'], ['stock/a', 'stock/a'], 'stock/a', Array.from({ length: 51 }, (_, i) => 'stock/' + i)]) {
        expect((await subscribe(invalid)).status).toBe(400)
      }
      const keys = ['stock/nvidia', 'pair/nvidia/mintA', 'token/mintB']
      expect((await subscribe(keys)).status).toBe(200)
      await s.store.markSent([TOKEN_A], NOW)
      const reloaded = new PushTokenStore(s.store.path)
      await reloaded.load()
      expect(reloaded.get(TOKEN_A)?.watchlist).toEqual(keys)
      expect((await subscribe([])).status).toBe(200)
      expect(s.store.get(TOKEN_A)?.watchlist).toBeUndefined()
      expect(s.store.get(TOKEN_A)?.lastSentAt).toBe(NOW.toISOString())
    } finally {
      await s.close()
    }
  })

  it('rejects malformed bodies and non-Expo tokens without storing anything', async () => {
    const s = await start()
    try {
      for (const body of [{ token: 'native-fcm-token' }, { pushToken: TOKEN_A }, [], 'x']) {
        const res = await post(s.base, '/v1/push/subscribe', body)
        expect(res.status).toBe(400)
      }
      const notJson = await fetch(`${s.base}/v1/push/subscribe`, { method: 'POST', body: 'not json' })
      expect(notJson.status).toBe(400)
      expect((await fetch(`${s.base}/v1/push/subscribe`, { method: 'GET' })).status).toBe(405)
      expect(s.store.list()).toEqual([])
    } finally {
      await s.close()
    }
  })

  it('rejects changed credentials, caps storage and keeps opt-out available while disabled', async () => {
    const s = await start()
    const off = await start(20, false)
    try {
      expect((await post(s.base, '/v1/push/subscribe', { token: TOKEN_A })).status).toBe(200)
      for (const path of ['subscribe', 'unsubscribe']) {
        expect((await post(s.base, '/v1/push/' + path, { token: TOKEN_A, credential: 'b'.repeat(64) })).status).toBe(403)
      }
      expect((await post(off.base, '/v1/push/subscribe', { token: TOKEN_A })).status).toBe(503)
      await off.store.upsert(TOKEN_A, [], createHash('sha256').update('a'.repeat(64)).digest('hex'))
      expect((await post(off.base, '/v1/push/unsubscribe', { token: TOKEN_A })).status).toBe(200)
      expect(off.store.get(TOKEN_A)).toBeNull()
      let time = NOW.getTime()
      const limited = new PushTokenStore((await tempDir()) + '/test', () => new Date(time), 1)
      await limited.upsert(TOKEN_A)
      await expect(limited.upsert(TOKEN_B)).rejects.toMatchObject({ status: 503 })
      time += DAY * 181
      await limited.upsert(TOKEN_B)
      expect(limited.get(TOKEN_A)).toBeNull()
    } finally { await s.close(); await off.close() }
  })

  it('carries no CORS headers on push success, errors, or preflight', async () => {
    const s = await start()
    const off = await start(20, false)
    try {
      const ok = await post(s.base, '/v1/push/subscribe', { token: TOKEN_A })
      expect(ok.status).toBe(200)
      expect(ok.headers.get('access-control-allow-origin')).toBeNull()
      expect(corsHeaders(ok)).toEqual([])

      const forbidden = await post(s.base, '/v1/push/subscribe', { token: TOKEN_A, credential: 'b'.repeat(64) })
      expect(forbidden.status).toBe(403)
      expect(corsHeaders(forbidden)).toEqual([])

      const invalid = await post(s.base, '/v1/push/subscribe', { token: 'native-fcm-token' })
      expect(invalid.status).toBe(400)
      expect(corsHeaders(invalid)).toEqual([])

      const unsubscribed = await post(s.base, '/v1/push/unsubscribe', { token: TOKEN_A })
      expect(unsubscribed.status).toBe(200)
      expect(corsHeaders(unsubscribed)).toEqual([])

      const method = await fetch(`${s.base}/v1/push/subscribe`, { method: 'GET' })
      expect(method.status).toBe(405)
      expect(corsHeaders(method)).toEqual([])

      const unknown = await post(s.base, '/v1/push/nope', { token: TOKEN_A })
      expect(unknown.status).toBe(404)
      expect(corsHeaders(unknown)).toEqual([])

      const disabled = await post(off.base, '/v1/push/subscribe', { token: TOKEN_A })
      expect(disabled.status).toBe(503)
      expect(corsHeaders(disabled)).toEqual([])

      for (const path of ['/v1/push/subscribe', '/v1/push/unsubscribe']) {
        const preflight = await fetch(s.base + path, { method: 'OPTIONS' })
        expect(preflight.status).toBe(204)
        expect(preflight.headers.get('access-control-allow-origin')).toBeNull()
        expect(preflight.headers.get('access-control-allow-methods')).toBeNull()
        expect(corsHeaders(preflight)).toEqual([])
      }
    } finally {
      await s.close()
      await off.close()
    }
  })

  it('rate-limits registration writes per client', async () => {
    const s = await start(1)
    try {
      expect((await post(s.base, '/v1/push/subscribe', { token: TOKEN_A })).status).toBe(200)
      const limited = await post(s.base, '/v1/push/subscribe', { token: TOKEN_B })
      expect(limited.status).toBe(429)
      expect(limited.headers.get('retry-after')).not.toBeNull()
      expect(s.store.get(TOKEN_B)).toBeNull()
    } finally {
      await s.close()
    }
  })
})

describe('stonk recap building', () => {
  const envelope = (stocks: StonksPayload['stocks'], overrides: Record<string, unknown> = {}) =>
    ({
      snapshotId: 'x',
      generatedAt: NOW.toISOString(),
      observedFrom: NOW.toISOString(),
      refreshIntervalMs: 600_000,
      coverage,
      data: board(stocks),
      ...overrides,
    }) as Parameters<typeof buildStonkRecap>[0]

  it('builds informational copy for the volume leader, with the deep link to that stock', () => {
    const plan = buildStonkRecap(envelope([stock()]), new Date(NOW.getTime() + 60_000))
    expect(plan).toMatchObject({ status: 'ready' })
    if (plan.status !== 'ready') throw new Error('unreachable')
    expect(plan.recap).toEqual({
      slug: 'nvidia',
      title: 'Stonk recap',
      body: 'NVDA led paired-meme volume today: $152K across 6 pairs',
      url: 'stonklana://stonks/nvidia',
    })
    expect(plan.recap.body.toLowerCase()).not.toMatch(/buy|target|recommend/)
  })

  it('skips stale, empty, missing and unknown-age snapshots', async () => {
    const fresh = envelope([stock()])
    expect(buildStonkRecap(fresh, new Date(NOW.getTime() + 1_200_000))).toMatchObject({ status: 'ready' })
    expect(buildStonkRecap(fresh, new Date(NOW.getTime() + 1_200_001))).toMatchObject({ status: 'skip', reason: 'stale' })
    expect(buildStonkRecap(envelope([]), NOW)).toMatchObject({ status: 'skip', reason: 'empty' })
    expect(buildStonkRecap(null, NOW)).toMatchObject({ status: 'skip', reason: 'missing' })
    expect(buildStonkRecap(envelope([stock()], { observedFrom: null }), NOW)).toMatchObject({ status: 'skip', reason: 'age-unknown' })

    const dir = await tempDir()
    const publisher = new Publisher(dir, undefined, () => NOW)
    await publishedBoard(publisher, [])
    const store = new PushTokenStore(`${dir}/tokens.json`, () => NOW)
    await store.upsert(TOKEN_A)
    const client = { send: vi.fn(async () => []), getReceipts: vi.fn(async () => ({})) } satisfies ExpoPushClient
    const result = await runPushRecap({ publisher, store, client, intervalMs: DAY, now: () => NOW })
    expect(result.status).toBe('skipped')
    expect(client.send).not.toHaveBeenCalled()
  })
})

describe('push recap sending', () => {
  async function env(tokens: string[] = [TOKEN_A, TOKEN_B]) {
    const dir = await tempDir()
    const publisher = new Publisher(dir, undefined, () => NOW)
    await publishedBoard(publisher, [stock()])
    const store = new PushTokenStore(`${dir}/tokens.json`, () => NOW)
    for (const token of tokens) await store.upsert(token)
    const log = memoryLogger()
    return { dir, publisher, store, log }
  }

  async function reviewEnv() {
    const e = await env([])
    await e.store.upsert(TOKEN_A, ['stock/nvidia'])
    const client = {
      send: vi.fn(async (messages: readonly ExpoPushMessage[]) => messages.map(() => ({ status: 'ok' as const }))),
      getReceipts: async () => ({}),
    }
    return { ...e, client, intervalMs: DAY, now: () => NOW }
  }

  it('holds only personalized messages and delivers the exact reviewed copy once across restarts', async () => {
    const e = await reviewEnv()
    await e.store.upsert(TOKEN_B)
    expect(await runPushRecap(e)).toMatchObject({ queued: 1, accepted: 1 })
    expect(e.client.send.mock.calls[0]![0]).toMatchObject([{ to: TOKEN_B, title: 'Stonk recap' }])
    expect(e.store.get(TOKEN_A)?.lastSentAt).toBeUndefined()
    await sendApprovedRecaps(e)
    expect(e.client.send).toHaveBeenCalledTimes(1)
    const operator = new PushTokenStore(e.store.path, () => NOW)
    const draft = operator.reviews()[0]!
    expect(draft).toMatchObject({ title: 'Your weekly watchlist', body: 'NVDA $152K paired volume 24h', state: 'pending' })
    expect(JSON.stringify(draft)).not.toContain(TOKEN_A)
    await publishedBoard(e.publisher, [stock({ volume24h: 100 })])
    await runPushRecap(e)
    expect(operator.reviews()).toEqual([draft])
    expect(operator.decideReview(String(draft.id), 'approved')).toBe(true)
    expect(operator.decideReview(String(draft.id), 'approved')).toBe(false)
    await sendApprovedRecaps(e)
    await sendApprovedRecaps(e)
    expect(e.client.send).toHaveBeenCalledTimes(2)
    expect(e.client.send.mock.calls[1]![0]).toMatchObject([
      { to: TOKEN_A, title: draft.title, body: draft.body, data: { watchlist: true } },
    ])
    expect(e.store.get(TOKEN_A)?.lastSentAt).toBe(NOW.toISOString())
    expect(operator.reviews()).toEqual([])
    expect((await runPushRecap(e)).status).toBe('skipped')
  })

  it.each(['reject', 'unsubscribe', 'edit', 'expire', 'disable', 'sent'])('blocks delivery after %s', async (action) => {
    const e = await reviewEnv()
    expect((await runPushRecap(e)).status).toBe('queued')
    const id = String(e.store.reviews()[0]!.id)
    expect(e.store.decideReview(id, action === 'reject' ? 'rejected' : 'approved')).toBe(true)
    if (action === 'unsubscribe') {
      // Simulate the registration being gone; legacy fixtures have no matching credential.
      await e.store.removeMany([TOKEN_A])
      await e.store.upsert(TOKEN_A, ['stock/nvidia'])
    }
    if (action === 'edit') await e.store.upsert(TOKEN_A, ['stock/other'])
    if (action === 'expire') e.now = () => new Date(NOW.getTime() + DAY)
    if (action === 'disable') e.store.clearReviews()
    if (action === 'sent') await e.store.markSent([TOKEN_A], NOW)
    await sendApprovedRecaps(e)
    expect(e.client.send).not.toHaveBeenCalled()
    expect(e.store.decideReview(id, 'approved')).toBe(false)
    if (action === 'reject') expect((await runPushRecap(e)).status).toBe('skipped')
    else expect(e.store.reviews()).toEqual([])
  })

  it('does not retry a consumed approval after an ambiguous Expo failure', async () => {
    const e = await reviewEnv()
    await runPushRecap(e)
    e.store.decideReview(String(e.store.reviews()[0]!.id), 'approved')
    e.client.send.mockRejectedValueOnce(new Error('timeout'))
    await expect(sendApprovedRecaps(e)).rejects.toThrow('timeout')
    await sendApprovedRecaps(e)
    expect(e.client.send).toHaveBeenCalledTimes(1)
    expect(e.store.get(TOKEN_A)?.lastSentAt).toBeUndefined()
  })

  it('sends separate seven-day summaries, skipping missing history and recently notified lists', async () => {
    const e = await env([])
    await publishedBoard(e.publisher, [stock({ activity7d: [1, 2, 3, 4, 5, 6, 7] })])
    const meta = { coverage, observedFrom: NOW.toISOString(), refreshIntervalMs: 600_000 }
    await e.publisher.publish('stonks/nvidia', {
      ...meta,
      data: {
        coins: [
          { coin: { symbol: 'CAT' }, mint: 'first', weekMove: null, change24h: 9 },
          { coin: { symbol: 'CAT' }, mint: 'second', weekMove: -3 },
        ],
      },
    })
    await e.publisher.publish('tokenized-stocks', {
      ...meta,
      data: { tokens: [{ token: { symbol: 'ACME' }, mint: 'wrapper', sparkline7d: [...Array(167).fill(2), 3] }] },
    })
    await e.store.upsert(TOKEN_A, ['stock/nvidia', 'token/wrapper', 'pair/nvidia/first'])
    await e.store.upsert(TOKEN_B, ['pair/nvidia/second'])
    await e.store.upsert(TOKEN_C, ['stock/missing'])
    const sent: ExpoPushMessage[] = []
    const client: ExpoPushClient = {
      send: async (messages) => {
        sent.push(...messages)
        return messages.map(() => ({ status: 'ok' }))
      },
      getReceipts: async () => ({}),
    }
    const run = () => runPushRecap({ ...e, client, reviewPersonalized: false, intervalMs: DAY, now: () => NOW })
    await run()
    expect(sent).toMatchObject([
      { to: TOKEN_A, body: 'NVDA ≈$28 paired volume 7d · ACME ≈+50.0% 7d · CAT/NVDA +9.0% 24h', data: { watchlist: true } },
      { to: TOKEN_B, body: 'CAT/NVDA -3.0% 7d', data: { watchlist: true } },
    ])
    await e.store.markSent([TOKEN_A], new Date(NOW.getTime() - 6 * DAY))
    expect((await run()).recipients).toBe(0)
    await e.store.markSent([TOKEN_A], new Date(NOW.getTime() - 7 * DAY))
    expect((await run()).recipients).toBe(1)
  })

  it('sends batches through Expo, marks accepted tokens, and prunes direct DeviceNotRegistered reports', async () => {
    const e = await env()
    let receiptTask: (() => Promise<void>) | null = null
    const client: ExpoPushClient = {
      send: vi.fn(async (messages: readonly ExpoPushMessage[]): Promise<ExpoPushTicket[]> =>
        messages.map((message, index) =>
          index === 1
            ? { status: 'error' as const, message: 'not registered', details: { error: 'DeviceNotRegistered' } }
            : { status: 'ok' as const, id: `receipt-${index}` },
        ),
      ),
      getReceipts: vi.fn(async () => ({})),
    }
    const result = await runPushRecap({
      publisher: e.publisher,
      store: e.store,
      client,
      intervalMs: DAY,
      now: () => NOW,
      log: e.log,
      receiptDelayMs: PUSH_RECEIPT_DELAY_MS,
      scheduleReceiptCheck: (task, delay) => {
        expect(delay).toBe(PUSH_RECEIPT_DELAY_MS)
        receiptTask = task
      },
    })
    expect(result).toMatchObject({ status: 'sent', recipients: 2, accepted: 1, unregistered: 1 })
    expect(client.send).toHaveBeenCalledTimes(1)
    const messages = vi.mocked(client.send).mock.calls[0]![0]
    expect(messages[0]).toMatchObject({
      to: TOKEN_A,
      channelId: 'stonk-recaps',
      data: { url: 'stonklana://stonks/nvidia', slug: 'nvidia' },
    })
    expect(e.store.get(TOKEN_A)?.lastSentAt).toBe(NOW.toISOString())
    expect(e.store.get(TOKEN_B)).toBeNull()
    expect(receiptTask).not.toBeNull()
  })

  it('prunes tokens Expo reports as unregistered in push receipts', async () => {
    const e = await env([TOKEN_A])
    let receiptTask: (() => Promise<void>) | null = null
    const client: ExpoPushClient = {
      send: vi.fn(async (): Promise<ExpoPushTicket[]> => [{ status: 'ok', id: 'receipt-a' }]),
      getReceipts: vi.fn(async () => ({ 'receipt-a': { status: 'error' as const, details: { error: 'DeviceNotRegistered' } } })),
    }
    await runPushRecap({
      publisher: e.publisher,
      store: e.store,
      client,
      intervalMs: DAY,
      now: () => NOW,
      scheduleReceiptCheck: (task) => {
        receiptTask = task
      },
    })
    expect(e.store.get(TOKEN_A)).not.toBeNull()
    await receiptTask!()
    expect(client.getReceipts).toHaveBeenCalledWith(['receipt-a'])
    expect(e.store.get(TOKEN_A)).toBeNull()
  })

  it('does not send to a token already sent inside the daily interval', async () => {
    const e = await env([TOKEN_A])
    await e.store.markSent([TOKEN_A], new Date(NOW.getTime() - 60_000))
    const client: ExpoPushClient = { send: vi.fn(async () => []), getReceipts: vi.fn(async () => ({})) }
    const result = await runPushRecap({ publisher: e.publisher, store: e.store, client, intervalMs: DAY, now: () => NOW })
    expect(result).toMatchObject({ status: 'skipped', reason: 'no-due-tokens' })
    expect(client.send).not.toHaveBeenCalled()
  })

  it('still sends when the next run starts a little under one interval after the last send', async () => {
    const e = await env([TOKEN_A])
    await e.store.markSent([TOKEN_A], new Date(NOW.getTime() - DAY + DUE_SLACK_MS / 2))
    const client: ExpoPushClient = {
      send: vi.fn(async (messages: readonly ExpoPushMessage[]): Promise<ExpoPushTicket[]> =>
        messages.map(() => ({ status: 'ok' as const, id: 'receipt-a' })),
      ),
      getReceipts: vi.fn(async () => ({})),
    }
    const result = await runPushRecap({
      publisher: e.publisher, store: e.store, client, intervalMs: DAY, now: () => NOW, scheduleReceiptCheck: () => {},
    })
    expect(result).toMatchObject({ status: 'sent', recipients: 1 })
  })

  it('chunks more than 100 recipients into multiple Expo send batches', async () => {
    const dir = await tempDir()
    const publisher = new Publisher(dir, undefined, () => NOW)
    await publishedBoard(publisher, [stock()])
    const path = `${dir}/tokens.json`
    const records = Array.from({ length: 101 }, (_, i) => ({
      token: `ExponentPushToken[token${String(i).padStart(3, '0')}${'x'.repeat(20)}]`,
      createdAt: NOW.toISOString(),
      updatedAt: NOW.toISOString(),
    }))
    await writeFile(path, JSON.stringify({ tokens: records }))
    const store = new PushTokenStore(path, () => NOW)
    await store.load()
    const client: ExpoPushClient = {
      send: vi.fn(async (messages: readonly ExpoPushMessage[]): Promise<ExpoPushTicket[]> =>
        messages.map(() => ({ status: 'ok' as const, id: 'r' })),
      ),
      getReceipts: vi.fn(async () => ({})),
    }
    const result = await runPushRecap({ publisher, store, client, intervalMs: DAY, now: () => NOW })
    expect(result.recipients).toBe(101)
    expect(vi.mocked(client.send).mock.calls.map((call) => call[0].length)).toEqual([100, 1])
  })
})

describe('Expo push API client', () => {
  it('posts send and receipt requests to the Expo push API with an optional access token', async () => {
    const seen: { url: string; body: unknown; authorization: string | null }[] = []
    const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
      seen.push({ url: String(url), body: JSON.parse(String(init?.body)), authorization: new Headers(init?.headers).get('authorization') })
      return new Response(
        JSON.stringify(String(url).endsWith('/send') ? { data: [{ status: 'ok', id: 'r' }] } : { data: { r: { status: 'ok' } } }),
        { status: 200 },
      )
    }) as typeof fetch
    const client = createExpoPushClient({ fetchImpl, accessToken: 'expo-access-token' })
    expect(await client.send([{ to: TOKEN_A, title: 't', body: 'b' }])).toEqual([{ status: 'ok', id: 'r' }])
    expect(await client.getReceipts(['r'])).toEqual({ r: { status: 'ok' } })
    expect(seen[0]).toMatchObject({ url: 'https://exp.host/--/api/v2/push/send', authorization: 'Bearer expo-access-token' })
    expect(seen[1]).toMatchObject({ url: 'https://exp.host/--/api/v2/push/getReceipts', body: { ids: ['r'] } })
  })
})
