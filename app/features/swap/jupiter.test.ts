import { describe, expect, it, vi } from 'vitest'
import rfq from './fixtures/order-sol-usdc-rfq.json'
import metis from './fixtures/order-sol-bonk-metis.json'
import { appFeeSummary, buildOrderQuery, createSwapApi, parseExecute, parseOrder, SwapApiError } from './jupiter'
import { SOL_MINT, USDC_MINT } from './tokens'

const REF = 'GsbwXfJraMomNxBcjK9jJ3YuPBQTd7pTvbwEfJvvZoP1'
const req = { inputMint: SOL_MINT, outputMint: USDC_MINT, amount: 100_000_000n }

describe('buildOrderQuery', () => {
  it('carries no fee params without a referral account', () => {
    const q = new URLSearchParams(buildOrderQuery(req, { referralAccount: null, feeBps: 100 }))
    expect(q.get('amount')).toBe('100000000')
    expect(q.has('referralAccount')).toBe(false)
    expect(q.has('referralFee')).toBe(false)
    expect(q.has('taker')).toBe(false)
  })
  it('adds referralAccount + referralFee with a referral account, and always clamps to 50..100', () => {
    const q = (feeBps: number) =>
      new URLSearchParams(buildOrderQuery({ ...req, taker: REF }, { referralAccount: REF, feeBps }))
    expect(q(50).get('referralAccount')).toBe(REF)
    expect(q(50).get('referralFee')).toBe('50')
    expect(q(255).get('referralFee')).toBe('100')
    expect(q(1).get('referralFee')).toBe('50')
    expect(q(50).get('taker')).toBe(REF)
  })
})

describe('parseOrder against recorded Jupiter responses (2026-11-04, quote only)', () => {
  it('reads an RFQ SOL -> USDC quote', () => {
    const o = parseOrder(rfq)
    expect(o.outAmount).toBe(9_264_942n)
    expect(o.inAmount).toBe(100_000_000n)
    expect(o.router).toBe('jupiterz')
    expect(o.routeLabels).toEqual(['JupiterZ'])
    expect(o.feeBps).toBe(2)
    expect(o.priceImpactPct).toBeCloseTo(-0.0219, 3) // percent, from `priceImpact`
    expect(o.transaction).toBeNull()
    expect(o.requestId).toMatch(/^[0-9a-f-]{36}$/)
  })
  it('reads a two-hop aggregator quote', () => {
    const o = parseOrder(metis)
    expect(o.routeLabels).toHaveLength(2)
    expect(o.feeBps).toBe(10)
    expect(o.feeMint).toBe(SOL_MINT)
    expect(o.outAmount > 0n).toBe(true)
  })
  it('turns an API error body or garbage into SwapApiError, never a half-parsed order', () => {
    expect(() => parseOrder({ error: 'Failed to get quotes' })).toThrow(SwapApiError)
    expect(() => parseOrder({ requestId: 'x' })).toThrow(/Unreadable/)
    expect(() => parseOrder(null)).toThrow(SwapApiError)
  })
})

describe('parseExecute', () => {
  it('accepts only an explicit Success with a signature', () => {
    expect(parseExecute({ status: 'Success', signature: '5'.repeat(88), code: 0 })).toEqual({
      ok: true,
      signature: '5'.repeat(88),
    })
    expect(parseExecute({ status: 'Success' })).toMatchObject({ ok: false })
    expect(parseExecute({ status: 'Failed', signature: '5'.repeat(88), error: 'Expired', code: -1005 })).toEqual({
      ok: false,
      signature: '5'.repeat(88),
      message: 'Expired',
    })
    for (const response of [null, {}, { status: 'Failed', code: -1001 }, { status: 'Success', signature: 'invalid' }])
      expect(parseExecute(response)).toMatchObject({ ok: false, maybeLanded: true })
  })
})

describe('appFeeSummary', () => {
  const order = { feeBps: 52, feeMint: USDC_MINT, feeAmount: null, outputMint: USDC_MINT, outAmount: 9_900_000n }
  it('is null when no referral account is configured', () => {
    expect(appFeeSummary(order, { feeMode: 'referral', referralAccount: null, feeBps: 50 })).toBeNull()
  })
  it('estimates in output units, and uses Jupiter’s exact amount when it reports one in the output mint', () => {
    expect(appFeeSummary(order, { feeMode: 'referral', referralAccount: REF, feeBps: 50 })).toEqual({
      applied: true,
      bps: 50,
      amountOut: 49_748n,
      exact: false,
    })
    expect(
      appFeeSummary({ ...order, feeAmount: 50_000n }, { feeMode: 'referral', referralAccount: REF, feeBps: 50 }),
    ).toMatchObject({
      amountOut: 50_000n,
      exact: true,
    })
  })
  it('is null outside referral mode even if an account is set', () => {
    for (const feeMode of ['match', 'none'] as const) {
      expect(appFeeSummary(order, { feeMode, referralAccount: REF, feeBps: 50 })).toBeNull()
    }
  })
  it('says the fee was not applied when Jupiter’s total rate is below ours (missing fee token account)', () => {
    expect(
      appFeeSummary({ ...order, feeBps: 10 }, { feeMode: 'referral', referralAccount: REF, feeBps: 50 }),
    ).toMatchObject({
      applied: false,
    })
  })
})

describe('createSwapApi', () => {
  it('GETs /v1/swap/order on the proxy and POSTs /execute as JSON; errors carry the proxy reason', async () => {
    const fetchImpl = vi.fn(async (url: string, _init?: RequestInit) =>
      url.includes('/order')
        ? new Response(JSON.stringify(rfq))
        : new Response(JSON.stringify({ status: 'Success', signature: '5'.repeat(88) })),
    )
    const api = createSwapApi(
      { baseUrl: 'http://p', feeMode: 'none', referralAccount: null, feeBps: 50 },
      fetchImpl as unknown as typeof fetch,
    )
    expect((await api.order(req)).outAmount).toBe(9_264_942n)
    expect(fetchImpl.mock.calls[0]![0]).toMatch(/^http:\/\/p\/v1\/swap\/order\?inputMint=/)
    expect(await api.execute({ signedTransaction: 'AQID', requestId: 'r' })).toEqual({
      ok: true,
      signature: '5'.repeat(88),
    })
    const init = fetchImpl.mock.calls[1]![1] as unknown as RequestInit
    expect(init.method).toBe('POST')
    await expect(api.order({ ...req, amount: 1n })).rejects.toThrow(/match/)
    await expect(api.order({ ...req, outputMint: metis.outputMint })).rejects.toThrow(/match/)
    expect(() => parseOrder({ ...rfq, otherAmountThreshold: null })).toThrow()
    const failing = createSwapApi(
      { baseUrl: 'http://p', feeMode: 'none', referralAccount: null, feeBps: 50 },
      (async () =>
        new Response(JSON.stringify({ error: 'too many quote requests' }), { status: 429 })) as unknown as typeof fetch,
    )
    await expect(failing.order(req)).rejects.toThrow('too many quote requests')
  })
})
