import { getCompiledTransactionMessageDecoder, getTransactionDecoder } from '@solana/kit'
import { Base64 } from 'js-base64'
import { describe, expect, it, vi } from 'vitest'
import buildFixture from './fixtures/build-sol-usdc-fee20.json'
import metis from './fixtures/order-sol-bonk-metis.json'
import { createSwapApi, LAND_TIMEOUT_MS, matchFeeLabel, orderFromRoute, type RouteInfo } from './jupiter'
import { SOL_MINT } from './tokens'

const TAKER = 'E1UPn58B6iK4Aw6QWiRSVboTCchRoe9xVVaSnB43xKvj'
const BONK = 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263'
const SIG = '5'.repeat(88)
const req = { inputMint: SOL_MINT, outputMint: BONK, amount: 1_000_000_000n }
const orderBody = { ...metis, transaction: null }
const buildPart = (plan: unknown) => ({
  feeBps: 10,
  feeMint: SOL_MINT,
  outAmount: '306950000000',
  otherAmountThreshold: '305000000000',
  slippageBps: 50,
  plan,
})
const routeBody = (plan: unknown, path: 'build' | 'order' = 'build') => ({
  path,
  reason: 'build-better',
  feeBps: 10,
  order: orderBody,
  build: path === 'build' ? buildPart(plan) : null,
})
const limitOf = (tx: string) => {
  const t = getTransactionDecoder().decode(Base64.toUint8Array(tx))
  const message = getCompiledTransactionMessageDecoder().decode(t.messageBytes)
  if (message.version !== 0) throw new Error('expected a v0 message')
  const ix = message.instructions[0]!
  return new DataView(ix.data!.buffer, ix.data!.byteOffset).getUint32(1, true)
}

describe('orderFromRoute', () => {
  it('prices a quote-only build order from the build figures and lands via RPC', async () => {
    const order = await orderFromRoute(routeBody(null) as never, undefined, vi.fn())
    expect(order).toMatchObject({
      outAmount: 306_950_000_000n,
      minOutAmount: 305_000_000_000n,
      slippageBps: 50,
      feeBps: 10,
      router: 'metis',
      transaction: null,
      landing: 'rpc',
      route: { path: 'build', jupiterFeeBps: 10, appFeeBps: 10 },
    })
  })
  it('assembles the transaction for a taker and sizes the compute limit from the simulation', async () => {
    const simulate = vi.fn(async (_tx: string) => 150_000)
    const order = await orderFromRoute(routeBody(buildFixture) as never, TAKER, simulate)
    expect(order.route).toMatchObject({ path: 'build', appFeeBps: 10 })
    expect(order.landing).toBe('rpc')
    expect(limitOf(order.transaction!)).toBe(180_000)
    expect(limitOf(simulate.mock.calls[0]![0])).toBe(1_400_000)
    expect(order.outAmount).toBe(BigInt(buildFixture.outAmount))
  })
  it('falls back to the /order transaction when the simulation fails, so the build can never cost more', async () => {
    const body = routeBody(buildFixture)
    body.order = { ...orderBody, transaction: 'AQID' } as never
    const order = await orderFromRoute(body as never, TAKER, async () => null)
    expect(order).toMatchObject({
      transaction: 'AQID',
      landing: 'execute',
      route: { path: 'order', reason: 'build-unusable', appFeeBps: 0 },
    })
    expect(order.outAmount).toBe(BigInt(metis.outAmount))
  })
  it('falls back when the build uses a program we do not expect or cannot be read', async () => {
    const evil = JSON.parse(JSON.stringify(buildFixture))
    evil.otherInstructions = [{ programId: TAKER, accounts: [], data: '' }]
    for (const plan of [evil, { nonsense: true }]) {
      const body = { ...routeBody(plan), order: { ...orderBody, transaction: 'AQID' } }
      const simulate = vi.fn(async () => 1)
      const order = await orderFromRoute(body as never, TAKER, simulate)
      expect(order.route?.path).toBe('order')
      expect(simulate).not.toHaveBeenCalled()
    }
  })
  it('passes the order path straight through, landed by Jupiter', async () => {
    const order = await orderFromRoute({ ...routeBody(null, 'order'), reason: 'order-better' } as never, TAKER, vi.fn())
    expect(order).toMatchObject({ landing: 'execute', route: { path: 'order', reason: 'order-better', appFeeBps: 0 } })
  })
})

describe('matchFeeLabel', () => {
  const r = (patch: Partial<RouteInfo>): RouteInfo => ({
    path: 'order',
    reason: '',
    jupiterFeeBps: 10,
    appFeeBps: 0,
    ...patch,
  })
  it('says honestly who keeps the fee', () => {
    expect(matchFeeLabel(r({ path: 'build', appFeeBps: 10 }))).toBe('0.10% (same as Jupiter; Stonklana keeps it)')
    expect(matchFeeLabel(r({}))).toBe('0.10% (Jupiter’s standard fee)')
    expect(matchFeeLabel(r({ jupiterFeeBps: 0 }))).toBe('None')
    expect(matchFeeLabel(r({ jupiterFeeBps: null }))).toBe('Jupiter’s standard fee')
    expect(matchFeeLabel(null)).toBe('Jupiter’s standard fee')
  })
})

describe('createSwapApi in fee mode match', () => {
  const cfg = {
    baseUrl: 'http://p',
    feeMode: 'match',
    referralAccount: 'GsbwXfJraMomNxBcjK9jJ3YuPBQTd7pTvbwEfJvvZoP1',
    feeBps: 50,
  } as const
  const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status })

  it('asks /route with no referral params even if an account is configured', async () => {
    const f = vi.fn(async () => json(routeBody(null)))
    const order = await createSwapApi(cfg, f as unknown as typeof fetch).order(req)
    const url = String((f.mock.calls[0] as unknown[])[0])
    expect(url).toMatch(/^http:\/\/p\/v1\/swap\/route\?inputMint=/)
    expect(url).not.toContain('referral')
    expect(order.route?.path).toBe('build')
  })
  it('referral mode still sends referral params to /order, none mode sends none', async () => {
    const f = vi.fn(async () => json(metis))
    await createSwapApi({ ...cfg, feeMode: 'referral' }, f as unknown as typeof fetch).order(req)
    await createSwapApi({ ...cfg, feeMode: 'none' }, f as unknown as typeof fetch).order(req)
    const [a, b] = f.mock.calls.map((c) => String((c as unknown[])[0]))
    expect(a).toContain('/v1/swap/order?')
    expect(a).toContain('referralFee=50')
    expect(b).toContain('/v1/swap/order?')
    expect(b).not.toContain('referral')
  })

  describe('landing a build transaction', () => {
    function landing(statuses: string[], send: () => Response = () => json({ signature: SIG })) {
      let t = 0
      const seq = [...statuses]
      const f = vi.fn(async (url: string) =>
        url.includes('/send') ? send() : json({ status: seq.length > 1 ? seq.shift() : seq[0] }),
      )
      const api = createSwapApi(cfg, f as unknown as typeof fetch, {
        sleep: async (ms) => void (t += ms),
        now: () => t,
      })
      return { api, f }
    }
    const land = (api: ReturnType<typeof landing>['api']) =>
      api.execute({ signedTransaction: 'AQID', requestId: 'r', via: 'rpc' })

    it('sends once, polls the status and reports confirmed', async () => {
      const { api, f } = landing(['pending', 'pending', 'confirmed'])
      expect(await land(api)).toEqual({ ok: true, signature: SIG })
      expect(f.mock.calls.filter((c) => String(c[0]).includes('/send'))).toHaveLength(1)
    })
    it('reports an on-chain failure as definitely not landed', async () => {
      const { api } = landing(['failed'])
      expect(await land(api)).toMatchObject({ ok: false, signature: SIG, maybeLanded: false })
    })
    it('never calls it failed on a timeout: maybeLanded, with the signature', async () => {
      const { api, f } = landing(['pending'])
      const result = await land(api)
      expect(result).toMatchObject({ ok: false, signature: SIG, maybeLanded: true })
      expect(f.mock.calls.filter((c) => String(c[0]).includes('/send'))).toHaveLength(1) // no auto-retry
      expect(f.mock.calls.length).toBeLessThanOrEqual(2 + LAND_TIMEOUT_MS / 2_000)
    })
    it('treats a preflight refusal as not broadcast, but a server error or lost connection as unknown', async () => {
      const refused = landing(['pending'], () => json({ error: 'Transaction simulation failed', preflight: true }, 422))
      expect(await land(refused.api)).toMatchObject({
        ok: false,
        signature: null,
        maybeLanded: false,
        message: 'Transaction simulation failed',
      })
      const broken = landing(['pending'], () => json({ error: 'could not reach the network' }, 502))
      await expect(land(broken.api)).rejects.toThrow('could not reach the network')
    })
  })
})
