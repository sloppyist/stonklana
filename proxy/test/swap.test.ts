import type { AddressInfo } from 'node:net'
import { describe, expect, it } from 'vitest'
import { createApp } from '../src/server.ts'
import { buildOrderParams, createSwapHandler, loadSwapConfig, parseExecuteBody, RateLimiter } from '../src/swap.ts'
import { buildDeps } from './helpers.ts'

const SOL = 'So11111111111111111111111111111111111111112'
const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'
const REF = 'GsbwXfJraMomNxBcjK9jJ3YuPBQTd7pTvbwEfJvvZoP1'
const REQ_ID = '01a1a6b1-c99b-758a-8917-fba917839baa'
const cfg = loadSwapConfig({
  JUPITER_API_KEY: 'secret-key',
  SWAP_ORDER_PER_MINUTE: '3',
  SWAP_EXECUTE_PER_MINUTE: '2',
  SWAP_REFERRAL_ACCOUNT: REF,
})
const q = (s: string) => new URLSearchParams(s)

describe('swap order params', () => {
  it('forwards only the allow-list and requires referral params together', () => {
    const ok = buildOrderParams(q(`inputMint=${SOL}&outputMint=${USDC}&amount=100&evil=1&referralAccount=${REF}&referralFee=50`), cfg)
    expect(String(ok)).not.toContain('evil')
    expect(String(ok)).toContain('referralFee=50')
    expect(buildOrderParams(q(`inputMint=${SOL}&outputMint=${USDC}&amount=100&referralFee=50`), cfg)).toMatch(/go together/)
  })
  it('rejects bad mints, amounts and fees outside 50..cap', () => {
    expect(buildOrderParams(q(`inputMint=nope&outputMint=${USDC}&amount=1`), cfg)).toMatch(/inputMint/)
    expect(buildOrderParams(q(`inputMint=${SOL}&outputMint=${SOL}&amount=1`), cfg)).toMatch(/differ/)
    expect(buildOrderParams(q(`inputMint=${SOL}&outputMint=${USDC}&amount=0`), cfg)).toMatch(/amount/)
    expect(buildOrderParams(q(`inputMint=${SOL}&outputMint=${USDC}&amount=1.5`), cfg)).toMatch(/amount/)
    for (const fee of ['49', '101', '255']) {
      expect(buildOrderParams(q(`inputMint=${SOL}&outputMint=${USDC}&amount=1&referralAccount=${REF}&referralFee=${fee}`), cfg)).toMatch(/between 50 and 100/)
    }
  })
  it('forwards only this proxy’s own referral account, and none when it has no account', () => {
    const OTHER = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'
    const withRef = (acct: string) => q(`inputMint=${SOL}&outputMint=${USDC}&amount=1&referralAccount=${acct}&referralFee=50`)
    expect(buildOrderParams(withRef(OTHER), cfg)).toMatch(/not this proxy’s referral account/)
    expect(buildOrderParams(withRef(REF), { ...cfg, referralAccount: null })).toMatch(/not enabled/)
    expect(String(buildOrderParams(q(`inputMint=${SOL}&outputMint=${USDC}&amount=1`), { ...cfg, referralAccount: null }))).not.toContain('referral')
    expect(() => loadSwapConfig({ SWAP_REFERRAL_ACCOUNT: 'not-an-address' })).toThrow(/SWAP_REFERRAL_ACCOUNT/)
  })
  it('parses and validates SWAP_GLOBAL_PER_MINUTE, defaulting to 300', () => {
    expect(loadSwapConfig({}).globalPerMinute).toBe(300)
    expect(loadSwapConfig({ SWAP_GLOBAL_PER_MINUTE: '7' }).globalPerMinute).toBe(7)
    expect(() => loadSwapConfig({ SWAP_GLOBAL_PER_MINUTE: 'abc' })).toThrow(/SWAP_GLOBAL_PER_MINUTE/)
    expect(() => loadSwapConfig({ SWAP_GLOBAL_PER_MINUTE: '-1' })).toThrow(/SWAP_GLOBAL_PER_MINUTE/)
  })
  it('validates the execute body', () => {
    expect(parseExecuteBody(JSON.stringify({ signedTransaction: 'AQAB', requestId: REQ_ID }))).toMatch(/base64/)
    expect(parseExecuteBody(JSON.stringify({ signedTransaction: 'A'.repeat(100), requestId: 'x' }))).toMatch(/UUID/)
    expect(parseExecuteBody(JSON.stringify({ signedTransaction: 'A'.repeat(3000), requestId: REQ_ID }))).toMatch(/base64/)
    expect(parseExecuteBody(JSON.stringify({ signedTransaction: 'A'.repeat(100), requestId: REQ_ID }))).toEqual({ signedTransaction: 'A'.repeat(100), requestId: REQ_ID })
  })
  it('rate limiter counts per key per window', () => {
    let t = 0
    const rl = new RateLimiter(2, 1000, () => t)
    expect([rl.hit('a'), rl.hit('a'), rl.hit('a')]).toEqual([0, 0, 1])
    expect(rl.hit('b')).toBe(0)
    t = 1500
    expect(rl.hit('a')).toBe(0)
  })
  it('rate limiter keeps a live counter at the limit when a new key triggers eviction over the cap', () => {
    const rl = new RateLimiter(2, 60_000, () => 0)
    for (let i = 0; i < 10_000; i++) rl.hit(`fill-${i}`)
    expect(rl.hit('active')).toBe(0)
    expect(rl.hit('active')).toBe(0) // at the limit, window live
    expect(rl.hit('trigger')).toBe(0) // 10,001st key: over the cap, evicts fill-0 only
    expect(rl.hit('active')).toBe(60) // counter survived: 3rd hit over limit 2
  })
  it('rate limiter evicts only the single oldest window at the cap, not all of them', () => {
    const rl = new RateLimiter(1, 60_000, () => 0)
    for (let i = 0; i < 10_000; i++) rl.hit(`fill-${i}`)
    expect(rl.hit('newest')).toBe(0)
    expect(rl.hit('trigger')).toBe(0) // over the cap → fill-0 evicted
    expect(rl.hit('newest')).toBe(60) // survived
    expect(rl.hit('fill-1')).toBe(60) // second-oldest survived too
    expect(rl.hit('fill-0')).toBe(0) // only the oldest was dropped
  })
  it('rate limiter evicts expired windows before live ones', () => {
    let t = 0
    const rl = new RateLimiter(1, 10_000, () => t)
    for (let i = 0; i < 10_000; i++) rl.hit(`fill-${i}`)
    t = 5_000
    expect(rl.hit('mid')).toBe(0) // 10,001st key, not over the cap yet
    t = 10_000 // fill-* expired; 'mid' has 5s left
    expect(rl.hit('mid')).toBe(5)
    expect(rl.hit('trigger')).toBe(0) // over the cap → expired fill-0 goes, not 'mid'
    expect(rl.hit('mid')).toBe(5) // same window
  })
})

describe('swap passthrough over HTTP', () => {
  async function start(upstream: typeof fetch, config = cfg) {
    const { publisher, deps } = await buildDeps()
    const server = createApp({ publisher, map: deps.map, swap: createSwapHandler(config, { fetch: upstream }) })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    return { base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, close: () => new Promise((r) => server.close(r)) }
  }

  it('adds the key server-side, shares quote-only calls, never echoes the key, and rate limits', async () => {
    const seen: { url: string; key: string | null }[] = []
    const upstream = (async (url: string, init: RequestInit) => {
      seen.push({ url, key: new Headers(init.headers).get('x-api-key') })
      return new Response(JSON.stringify({ requestId: REQ_ID, outAmount: '1' }), { status: 200 })
    }) as unknown as typeof fetch
    const s = await start(upstream)
    try {
      const path = `/v1/swap/order?inputMint=${SOL}&outputMint=${USDC}&amount=100`
      const a = await fetch(s.base + path)
      const b = await fetch(s.base + path)
      expect(a.status).toBe(200)
      expect(a.headers.get('access-control-allow-origin')).toBe('*')
      expect(await b.text()).not.toContain('secret-key')
      expect(seen).toHaveLength(1) // second call served from the short quote cache
      expect(seen[0]?.key).toBe('secret-key')
      expect(seen[0]?.url).toContain('https://api.jup.ag/swap/v2/order?')
      expect((await fetch(s.base + '/v1/swap/order?amount=1')).status).toBe(400)
      expect((await fetch(s.base + path)).status).toBe(429) // 4th hit this minute (limit 3)
      const ex = await fetch(s.base + '/v1/swap/execute', {
        method: 'POST',
        body: JSON.stringify({ signedTransaction: 'A'.repeat(100), requestId: REQ_ID }),
      })
      expect(ex.status).toBe(200)
      expect(seen.at(-1)?.url).toBe('https://api.jup.ag/swap/v2/execute')
      expect((await fetch(s.base + '/v1/swap/execute')).status).toBe(405)
      const pre = await fetch(s.base + '/v1/swap/execute', { method: 'OPTIONS' })
      expect(pre.status).toBe(204)
      expect(pre.headers.get('access-control-allow-origin')).toBe('*')
      expect(pre.headers.get('access-control-allow-methods')).toContain('POST')
    } finally {
      await s.close()
    }
  })

  it('keys rate limits on the X-Forwarded-For entry our proxy added, not the client-supplied ones', async () => {
    const upstream = (async () => new Response(JSON.stringify({ requestId: REQ_ID, outAmount: '1' }))) as unknown as typeof fetch
    const s = await start(upstream, { ...cfg, trustForwardedFor: true, orderCacheMs: 0 })
    const path = `/v1/swap/order?inputMint=${SOL}&outputMint=${USDC}&amount=100`
    const from = (xff: string) => fetch(s.base + path, { headers: { 'x-forwarded-for': xff } })
    try {
      // A forged leading entry per request, same real client (the last entry): the 4th is limited.
      const statuses = []
      for (const fake of ['1.1.1.1', '2.2.2.2', '3.3.3.3', '4.4.4.4']) statuses.push((await from(`${fake}, 203.0.113.7`)).status)
      expect(statuses).toEqual([200, 200, 200, 429])
      // A different real client has its own window.
      expect((await from('1.1.1.1, 198.51.100.9')).status).toBe(200)
    } finally {
      await s.close()
    }
  })

  it('caps client-triggered upstream calls globally across distinct clients', async () => {
    let calls = 0
    const upstream = (async () => {
      calls += 1
      return new Response(JSON.stringify({ requestId: REQ_ID, outAmount: '1' }))
    }) as unknown as typeof fetch
    const s = await start(upstream, { ...cfg, trustForwardedFor: true, orderCacheMs: 0, orderPerMinute: 100, globalPerMinute: 3 })
    const path = `/v1/swap/order?inputMint=${SOL}&outputMint=${USDC}&amount=100`
    const from = (ip: string) => fetch(s.base + path, { headers: { 'x-forwarded-for': ip } })
    try {
      expect((await from('203.0.113.1')).status).toBe(200)
      expect((await from('203.0.113.2')).status).toBe(200)
      expect((await from('203.0.113.3')).status).toBe(200)
      const blocked = await from('203.0.113.4')
      expect(blocked.status).toBe(429)
      expect(blocked.headers.get('retry-after')).toMatch(/^[1-9][0-9]*$/)
      expect(await blocked.json()).toEqual({ error: 'too many requests' })
      expect(calls).toBe(3) // the blocked request never reached Jupiter
    } finally {
      await s.close()
    }
  })

  it('keeps per-client limits independent of each other', async () => {
    const upstream = (async () => new Response(JSON.stringify({ requestId: REQ_ID, outAmount: '1' }))) as unknown as typeof fetch
    const s = await start(upstream, { ...cfg, trustForwardedFor: true, orderCacheMs: 0 })
    const path = `/v1/swap/order?inputMint=${SOL}&outputMint=${USDC}&amount=100`
    const from = (ip: string) => fetch(s.base + path, { headers: { 'x-forwarded-for': ip } })
    try {
      for (let i = 0; i < 3; i++) expect((await from('203.0.113.7')).status).toBe(200)
      expect((await from('203.0.113.7')).status).toBe(429) // per-client limit (3) for this client
      expect((await from('198.51.100.9')).status).toBe(200) // a different client has its own window
    } finally {
      await s.close()
    }
  })

  it('does not charge the global budget for cached order responses', async () => {
    let calls = 0
    const upstream = (async () => {
      calls += 1
      return new Response(JSON.stringify({ requestId: REQ_ID, outAmount: '1' }))
    }) as unknown as typeof fetch
    const s = await start(upstream, { ...cfg, orderPerMinute: 100, globalPerMinute: 2 })
    const path = (amount: number) => `/v1/swap/order?inputMint=${SOL}&outputMint=${USDC}&amount=${amount}`
    try {
      expect((await fetch(s.base + path(100))).status).toBe(200)
      expect((await fetch(s.base + path(100))).status).toBe(200) // served from the quote cache
      expect(calls).toBe(1)
      // Would be 429 if the cached response above had consumed the second global slot.
      expect((await fetch(s.base + path(101))).status).toBe(200)
      const blocked = await fetch(s.base + path(102))
      expect(blocked.status).toBe(429)
      expect(blocked.headers.get('retry-after')).toMatch(/^[1-9][0-9]*$/)
      expect(calls).toBe(2)
    } finally {
      await s.close()
    }
  })

  it('does not charge the global budget for cached mint decimals, but blocks an uncached mint over the cap', async () => {
    let calls = 0
    const upstream = (async () => {
      calls += 1
      return new Response(JSON.stringify({ result: { value: { data: { parsed: { type: 'mint', info: { decimals: 5 } } } } } }))
    }) as unknown as typeof fetch
    const s = await start(upstream, { ...cfg, orderPerMinute: 100, globalPerMinute: 1 })
    try {
      expect(await (await fetch(`${s.base}/v1/swap/mint?mint=${USDC}`)).json()).toEqual({ mint: USDC, decimals: 5 })
      // Would be 429 if the cached decimals above had consumed/charged the global budget again.
      expect((await fetch(`${s.base}/v1/swap/mint?mint=${USDC}`)).status).toBe(200)
      expect(calls).toBe(1)
      const blocked = await fetch(`${s.base}/v1/swap/mint?mint=${SOL}`)
      expect(blocked.status).toBe(429)
      expect(blocked.headers.get('retry-after')).toMatch(/^[1-9][0-9]*$/)
      expect(calls).toBe(1) // the blocked mint never reached the RPC
    } finally {
      await s.close()
    }
  })

  it('caps Solana RPC calls (status) under the same global budget', async () => {
    let calls = 0
    const upstream = (async () => {
      calls += 1
      return new Response(JSON.stringify({ result: { value: [{ err: null, confirmationStatus: 'confirmed' }] } }))
    }) as unknown as typeof fetch
    const s = await start(upstream, { ...cfg, statusPerMinute: 100, globalPerMinute: 1 })
    const url = `${s.base}/v1/swap/status?signature=${'5'.repeat(88)}`
    try {
      expect(await (await fetch(url)).json()).toEqual({ status: 'confirmed', err: null })
      const blocked = await fetch(url)
      expect(blocked.status).toBe(429)
      expect(blocked.headers.get('retry-after')).toMatch(/^[1-9][0-9]*$/)
      expect(await blocked.json()).toEqual({ error: 'too many requests' })
      expect(calls).toBe(1) // the blocked poll never reached the RPC
    } finally {
      await s.close()
    }
  })

  it('relays upstream 4xx reasons and masks 5xx and non-JSON', async () => {
    let next: Response = new Response(JSON.stringify({ error: 'Failed to get quotes' }), { status: 400 })
    const s = await start((async () => next) as unknown as typeof fetch)
    try {
      const path = (n: number) => `/v1/swap/order?inputMint=${SOL}&outputMint=${USDC}&amount=${n}`
      const a = await fetch(s.base + path(1))
      expect([a.status, await a.json()]).toEqual([400, { error: 'Failed to get quotes' }])
      next = new Response('<html>boom</html>', { status: 200 })
      expect((await fetch(s.base + path(2))).status).toBe(502)
    } finally {
      await s.close()
    }
  })

  it('reads mint decimals through the server-side RPC, once per mint', async () => {
    let calls = 0
    const s = await start((async () => {
      calls += 1
      return new Response(JSON.stringify({ result: { value: { data: { parsed: { type: 'mint', info: { decimals: 5 } } } } } }))
    }) as unknown as typeof fetch)
    try {
      const url = `${s.base}/v1/swap/mint?mint=${USDC}`
      expect(await (await fetch(url)).json()).toEqual({ mint: USDC, decimals: 5 })
      await fetch(url)
      expect(calls).toBe(1)
      expect((await fetch(`${s.base}/v1/swap/mint?mint=nope`)).status).toBe(400)
    } finally {
      await s.close()
    }
  })

  it('is 404 when swaps are not wired', async () => {
    const { publisher, deps } = await buildDeps()
    const server = createApp({ publisher, map: deps.map })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    try {
      const r = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/v1/swap/order`)
      expect(r.status).toBe(404)
    } finally {
      await new Promise((r) => server.close(r))
    }
  })
})
