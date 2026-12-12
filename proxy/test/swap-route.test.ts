import type { AddressInfo } from 'node:net'
import { describe, expect, it } from 'vitest'
import { createApp } from '../src/server.ts'
import { createSwapHandler, loadSwapConfig, parseTransactionBody } from '../src/swap.ts'
import { buildQueryFor, composeRoute, compareOutputs, jupiterFeeBps, parseFeeAccounts, pickFeeAccount, planBuild } from '../src/swap-route.ts'
import orderFee10 from './fixtures/order-sol-bonk-fee10.json'
import { buildDeps } from './helpers.ts'
import { wireTx } from './tx-fixtures.ts'

const SOL = 'So11111111111111111111111111111111111111112'
const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'
const BONK = 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263'
const FEE_SOL = 'umiAsegEDQeKMAfqPhqNxxYDsXo8fuhQy7HHE7viKud'
const FEE_USDC = '7dQmths1cyCQ4xaC5KcVfXz4BvVWtnHc3hcgnfnE1PBx'
const TAKER = 'E1UPn58B6iK4Aw6QWiRSVboTCchRoe9xVVaSnB43xKvj'
const accounts = { [SOL]: FEE_SOL, [USDC]: FEE_USDC }
const swap = { inputMint: SOL, outputMint: BONK }
const A_OUT = orderFee10.outAmount // '3069097024564'

describe('fee accounts and fee bps', () => {
  it('parses MINT:ACCOUNT pairs and rejects malformed ones', () => {
    expect(parseFeeAccounts(undefined)).toEqual({})
    expect(parseFeeAccounts(` ${SOL}:${FEE_SOL}, ${USDC}:${FEE_USDC} `)).toEqual(accounts)
    for (const bad of [`${SOL}`, `${SOL}:x`, `${SOL}:${FEE_SOL}:${FEE_SOL}`, `nope:${FEE_SOL}`]) {
      expect(() => parseFeeAccounts(bad)).toThrow(/SWAP_FEE_ACCOUNTS/)
    }
  })
  it('reads Jupiter’s own fee bps from platformFee, not the total feeBps', () => {
    expect(jupiterFeeBps(orderFee10)).toBe(10)
    expect(jupiterFeeBps({ feeBps: 12, platformFee: { feeBps: 10 } })).toBe(10)
    expect(jupiterFeeBps({ feeBps: 12 })).toBeNull()
    expect(jupiterFeeBps({ platformFee: { feeBps: 1.5 } })).toBeNull()
  })
  it('picks the fee account: Jupiter’s fee mint, then output, then input, only for mints in the swap', () => {
    expect(pickFeeAccount({ inputMint: SOL, outputMint: USDC }, SOL, accounts)).toEqual({ mint: SOL, account: FEE_SOL })
    expect(pickFeeAccount({ inputMint: SOL, outputMint: USDC }, null, accounts)).toEqual({ mint: USDC, account: FEE_USDC })
    expect(pickFeeAccount({ inputMint: SOL, outputMint: BONK }, null, accounts)).toEqual({ mint: SOL, account: FEE_SOL })
    expect(pickFeeAccount({ inputMint: BONK, outputMint: USDC }, SOL, accounts)).toEqual({ mint: USDC, account: FEE_USDC })
    expect(pickFeeAccount({ inputMint: BONK, outputMint: 'So11111111111111111111111111111111111111113' }, null, accounts)).toBeNull()
  })
  it('plans a build only for a positive, capped fee with a usable account', () => {
    expect(planBuild(orderFee10, swap, accounts, 100)).toEqual({ feeBps: 10, feeAccount: { mint: SOL, account: FEE_SOL } })
    expect(planBuild({ platformFee: { feeBps: 0 } }, swap, accounts, 100)).toEqual({ reason: 'zero-fee' })
    expect(planBuild({ platformFee: { feeBps: 50, feeMint: SOL } }, swap, accounts, 20)).toEqual({ reason: 'fee-over-cap' })
    expect(planBuild(orderFee10, swap, {}, 100)).toEqual({ reason: 'no-fee-account' })
    expect(planBuild({ outAmount: '1' }, swap, accounts, 100)).toEqual({ reason: 'no-fee-info' })
  })
  it('asks /build for exactly Jupiter’s fee and the fee account, forwarding slippage', () => {
    const base = new URLSearchParams(`inputMint=${SOL}&outputMint=${BONK}&amount=5&slippageBps=75&referralFee=99`)
    const q = buildQueryFor(base, TAKER, { feeBps: 10, feeAccount: { mint: SOL, account: FEE_SOL } })
    expect(Object.fromEntries(q)).toEqual({
      inputMint: SOL,
      outputMint: BONK,
      amount: '5',
      slippageBps: '75',
      taker: TAKER,
      platformFeeBps: '10',
      feeAccount: FEE_SOL,
      computeUnitPricePercentile: 'high',
    })
  })
})

describe('route choice (user-received amount, both nets of fees)', () => {
  const plan = { feeBps: 10, feeAccount: { mint: SOL, account: FEE_SOL } }
  const choose = (outB: string | null) =>
    composeRoute({ order: orderFee10, buildBody: outB === null ? null : { otherAmountThreshold: orderFee10.otherAmountThreshold, outAmount: outB, slippageBps: 50 }, plan, skip: null, includePlan: false })
  it('never chooses a higher estimate with a lower minimum', () => {
    expect(compareOutputs({outAmount:'5',otherAmountThreshold:'4'}, {outAmount:'6',otherAmountThreshold:'3'})).toBe('order-better')
    expect(compareOutputs({outAmount:'5'}, {outAmount:'6'})).toBeNull()
  })
  it('compares outAmount like for like', () => {
    expect(compareOutputs({ outAmount: '5', otherAmountThreshold: '4' }, { otherAmountThreshold: '4', outAmount: '6' })).toBe('build-better')
    expect(compareOutputs({ outAmount: '5', otherAmountThreshold: '4' }, { otherAmountThreshold: '4', outAmount: '5' })).toBe('build-tie')
    expect(compareOutputs({ outAmount: '5', otherAmountThreshold: '4' }, { otherAmountThreshold: '4', outAmount: '4' })).toBe('order-better')
    expect(compareOutputs({ outAmount: '5', otherAmountThreshold: '4' }, { otherAmountThreshold: '4', outAmount: 'x' })).toBeNull()
  })
  it('uses build when it wins or ties, order when it loses by even one unit', () => {
    expect(choose(String(BigInt(A_OUT) + 1n))).toMatchObject({ path: 'build', reason: 'build-better', build: { feeBps: 10, feeMint: SOL } })
    expect(choose(A_OUT)).toMatchObject({ path: 'build', reason: 'build-tie' })
    expect(choose(String(BigInt(A_OUT) - 1n))).toMatchObject({ path: 'order', reason: 'order-better', build: null })
  })
  it('falls back to order when build failed or was skipped', () => {
    expect(choose(null)).toMatchObject({ path: 'order', reason: 'build-failed' })
    const skipped = composeRoute({ order: orderFee10, buildBody: null, plan: null, skip: 'zero-fee', includePlan: false })
    expect(skipped).toMatchObject({ path: 'order', reason: 'zero-fee', build: null })
  })
  it('includes the raw build plan only for taker-bound requests', () => {
    const body = { otherAmountThreshold: orderFee10.otherAmountThreshold, outAmount: A_OUT, instructions: 'raw' }
    const withPlan = composeRoute({ order: orderFee10, buildBody: body, plan, skip: null, includePlan: true })
    expect(withPlan.build?.plan).toEqual(body)
    expect(composeRoute({ order: orderFee10, buildBody: body, plan, skip: null, includePlan: false }).build?.plan).toBeNull()
  })
})

describe('route + RPC endpoints over HTTP', () => {
  const baseEnv = { JUPITER_API_KEY: 'secret-key', SWAP_FEE_ACCOUNTS: `${SOL}:${FEE_SOL}`, SWAP_ORDER_CACHE_MS: '0' }
  async function start(upstream: typeof fetch, env: Record<string, string> = baseEnv) {
    const { publisher, deps } = await buildDeps()
    const server = createApp({ publisher, map: deps.map, swap: createSwapHandler(loadSwapConfig(env), { fetch: upstream }) })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    return { base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, close: () => new Promise((r) => server.close(r)) }
  }
  const quotePath = `/v1/swap/route?inputMint=${SOL}&outputMint=${BONK}&amount=1000000000`
  const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status })

  it('quotes order then build with Jupiter’s fee, and answers with build when it is at least as good', async () => {
    const seen: { url: string; key: string | null }[] = []
    const s = await start((async (url: string, init: RequestInit) => {
      seen.push({ url, key: new Headers(init.headers).get('x-api-key') })
      return url.includes('/order?') ? json(orderFee10) : json({ outAmount: String(BigInt(A_OUT) + 5n), slippageBps: 50, otherAmountThreshold: orderFee10.otherAmountThreshold })
    }) as unknown as typeof fetch)
    try {
      const body = (await (await fetch(s.base + quotePath)).json()) as { path: string; reason: string; build: { plan: unknown; feeAccount: string } }
      expect(body).toMatchObject({ path: 'build', reason: 'build-better', build: { feeAccount: FEE_SOL, plan: null } })
      expect(seen.map((x) => new URL(x.url).pathname)).toEqual(['/swap/v2/order', '/swap/v2/build'])
      expect(new Set(seen.map((x) => x.key))).toEqual(new Set(['secret-key']))
      const build = new URL(seen[1]!.url).searchParams
      expect(build.get('platformFeeBps')).toBe('10')
      expect(build.get('feeAccount')).toBe(FEE_SOL)
      expect(build.get('taker')).not.toBeNull() // quote-only pricing uses the placeholder taker
      expect(build.has('referralFee')).toBe(false)
    } finally {
      await s.close()
    }
  })

  it('returns the raw build plan with a taker and strips referral params from /order', async () => {
    const seen: string[] = []
    const s = await start((async (url: string) => {
      seen.push(url)
      return url.includes('/order?') ? json(orderFee10) : json({ otherAmountThreshold: orderFee10.otherAmountThreshold, outAmount: A_OUT, marker: 'plan' })
    }) as unknown as typeof fetch)
    try {
      const body = (await (await fetch(`${s.base}${quotePath}&taker=${TAKER}&referralAccount=${FEE_SOL}&referralFee=50`)).json()) as { build: { plan: { marker: string } } }
      expect(body.build.plan.marker).toBe('plan')
      expect(seen[0]).not.toContain('referral')
      expect(new URL(seen[1]!).searchParams.get('taker')).toBe(TAKER)
    } finally {
      await s.close()
    }
  })

  it('does not call build for a zero fee or a missing fee account, and survives a failing build', async () => {
    let calls: string[] = []
    let order: unknown = { ...orderFee10, platformFee: { feeBps: 0, feeMint: SOL } }
    let buildRes = () => json({ outAmount: A_OUT })
    const s = await start((async (url: string) => {
      calls.push(new URL(url).pathname)
      return url.includes('/order?') ? json(order) : buildRes()
    }) as unknown as typeof fetch)
    const s2 = await start((async (url: string) => (calls.push(new URL(url).pathname), json(orderFee10))) as unknown as typeof fetch, { ...baseEnv, SWAP_FEE_ACCOUNTS: '' })
    try {
      expect(await (await fetch(s.base + quotePath)).json()).toMatchObject({ path: 'order', reason: 'zero-fee' })
      expect(calls).toEqual(['/swap/v2/order'])
      calls = []
      expect(await (await fetch(s2.base + quotePath)).json()).toMatchObject({ path: 'order', reason: 'no-fee-account' })
      expect(calls).toEqual(['/swap/v2/order'])
      order = orderFee10
      buildRes = () => json({ error: 'No routes found' }, 400)
      expect(await (await fetch(s.base + quotePath)).json()).toMatchObject({ path: 'order', reason: 'build-failed' })
      buildRes = () => json({ outAmount: '1', otherAmountThreshold: '1' })
      expect(await (await fetch(s.base + quotePath)).json()).toMatchObject({ path: 'order', reason: 'order-better' })
    } finally {
      await s.close()
      await s2.close()
    }
  })

  it('relays a failed /order untouched', async () => {
    const s = await start((async () => json({ error: 'Failed to get quotes' }, 400)) as unknown as typeof fetch)
    try {
      const r = await fetch(s.base + quotePath)
      expect([r.status, await r.json()]).toEqual([400, { error: 'Failed to get quotes' }])
    } finally {
      await s.close()
    }
  })

  it('validates transaction bodies', () => {
    expect(parseTransactionBody('{', 'transaction')).toMatch(/JSON/)
    expect(parseTransactionBody(JSON.stringify({ transaction: 'AQAB' }), 'transaction')).toMatch(/base64/)
    expect(parseTransactionBody(JSON.stringify({ transaction: 'A'.repeat(3000) }), 'transaction')).toMatch(/base64/)
    expect(parseTransactionBody(JSON.stringify({ signedTransaction: 'A'.repeat(100) }), 'transaction')).toMatch(/base64/)
    expect(parseTransactionBody(JSON.stringify({ signedTransaction: 'A'.repeat(100) }), 'signedTransaction')).toEqual({ tx: 'A'.repeat(100) })
  })

  const SWAP_TX = wireTx([
    'ComputeBudget111111111111111111111111111111',
    'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL',
    'JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4',
    'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA',
  ])

  it('relays only Jupiter swap transactions to the RPC', async () => {
    const calls: string[] = []
    const s = await start((async (_u: string, init: RequestInit) => {
      calls.push((JSON.parse(String(init.body)) as { method: string }).method)
      return json({ result: { value: { err: null, unitsConsumed: 1 } } })
    }) as unknown as typeof fetch)
    const post = (path: string, b: unknown) => fetch(s.base + path, { method: 'POST', body: JSON.stringify(b) })
    const transfer = wireTx(['11111111111111111111111111111111'])
    try {
      for (const [path, body] of [
        ['/v1/swap/simulate', { transaction: transfer }],
        ['/v1/swap/send', { signedTransaction: transfer }],
        ['/v1/swap/simulate', { transaction: 'A'.repeat(100) }],
        ['/v1/swap/send', { signedTransaction: 'A'.repeat(100) }],
      ] as const) {
        const r = await post(path, body)
        expect([r.status, await r.json()]).toEqual([400, { error: 'only Jupiter swap transactions are relayed' }])
      }
      expect(calls).toEqual([]) // nothing reached the RPC
    } finally {
      await s.close()
    }
  })

  it('simulates, sends with preflight on, and reports status through the server-side RPC', async () => {
    const rpc: { method: string; params: unknown[] }[] = []
    const SIG = '5'.repeat(88)
    let status: unknown = null
    const s = await start((async (_u: string, init: RequestInit) => {
      const req = JSON.parse(String(init.body)) as { method: string; params: unknown[] }
      rpc.push(req)
      if (req.method === 'simulateTransaction') return json({ result: { value: { err: null, unitsConsumed: 123456 } } })
      if (req.method === 'sendTransaction') return json({ result: SIG })
      return json({ result: { value: [status] } })
    }) as unknown as typeof fetch)
    const post = (path: string, b: unknown) => fetch(s.base + path, { method: 'POST', body: JSON.stringify(b) })
    try {
      expect(await (await post('/v1/swap/simulate', { transaction: SWAP_TX })).json()).toEqual({ ok: true, unitsConsumed: 123456 })
      expect(rpc[0]?.params[1]).toMatchObject({ sigVerify: false, replaceRecentBlockhash: true })
      expect(await (await post('/v1/swap/send', { signedTransaction: SWAP_TX })).json()).toEqual({ signature: SIG })
      expect(rpc[1]?.params[1]).toMatchObject({ skipPreflight: false })
      expect((await post('/v1/swap/send', { signedTransaction: 'nope' })).status).toBe(400)
      const st = async () => (await (await fetch(`${s.base}/v1/swap/status?signature=${SIG}`)).json()) as { status: string }
      expect((await st()).status).toBe('pending')
      for(const incomplete of [{},{err:null},{confirmationStatus:'confirmed'}]){
        status=incomplete
        expect((await st()).status).toBe('pending')
      }
      status = { err: null, confirmationStatus: 'confirmed' }
      expect((await st()).status).toBe('confirmed')
      status = { err: { InstructionError: [2, { Custom: 6001 }] }, confirmationStatus: 'confirmed' }
      expect((await st()).status).toBe('failed')
      expect((await fetch(`${s.base}/v1/swap/status?signature=bad`)).status).toBe(400)
    } finally {
      await s.close()
    }
  })

  it('does not classify an incomplete reply as a preflight refusal', async () => {
    const s = await start((async () => json({})) as typeof fetch)
    try {
      const r = await fetch(s.base + '/v1/swap/send', { method: 'POST', body: JSON.stringify({ signedTransaction: SWAP_TX }) })
      expect(r.status).toBe(502)
    } finally { await s.close() }
  })

  it('refuses a send the network rejects, as a definite non-broadcast', async () => {
    const s = await start((async () => json({ error: { code: -32002, message: 'Transaction simulation failed: custom program error: 0x1771' } })) as unknown as typeof fetch)
    try {
      const r = await fetch(s.base + '/v1/swap/send', { method: 'POST', body: JSON.stringify({ signedTransaction: SWAP_TX }) })
      expect([r.status, await r.json()]).toEqual([422, { error: 'Transaction simulation failed: custom program error: 0x1771', preflight: true }])
    } finally {
      await s.close()
    }
  })
})
