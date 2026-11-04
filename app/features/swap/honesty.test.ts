import { describe, expect, it } from 'vitest'
import { assessSwap, IMPACT_BLOCK_PCT, IMPACT_WARN_PCT, THIN_LIQUIDITY_USD } from './honesty'

const base = { tradeUsd: 10, liquidityUsd: 1_000_000 }

describe('assessSwap', () => {
  it('passes a small trade in a deep pool', () => {
    expect(assessSwap({ ...base, impactPct: -0.02 })).toEqual({ level: 'ok', reasons: [] })
  })
  it('warns just above the impact threshold and blocks at the hard threshold, ignoring sign', () => {
    expect(assessSwap({ ...base, impactPct: IMPACT_WARN_PCT }).level).toBe('ok')
    expect(assessSwap({ ...base, impactPct: -(IMPACT_WARN_PCT + 0.01) }).level).toBe('warn')
    expect(assessSwap({ ...base, impactPct: IMPACT_BLOCK_PCT - 0.01 }).level).toBe('warn')
    expect(assessSwap({ ...base, impactPct: -IMPACT_BLOCK_PCT }).level).toBe('block')
    expect(assessSwap({ ...base, impactPct: IMPACT_BLOCK_PCT }).level).toBe('block')
  })
  it('warns when impact is unavailable rather than assuming it is fine', () => {
    expect(assessSwap({ ...base, impactPct: null }).level).toBe('warn')
  })
  it('warns on thin liquidity and on a trade that is a large share of the pool', () => {
    expect(assessSwap({ impactPct: 0, tradeUsd: 5, liquidityUsd: THIN_LIQUIDITY_USD - 1 }).level).toBe('warn')
    expect(assessSwap({ impactPct: 0, tradeUsd: 4_000, liquidityUsd: 100_000 }).level).toBe('ok')
    expect(assessSwap({ impactPct: 0, tradeUsd: 6_000, liquidityUsd: 100_000 }).level).toBe('warn')
    expect(assessSwap({ impactPct: 0, tradeUsd: 30_000, liquidityUsd: 100_000 }).level).toBe('block')
  })
  it('does not invent a liquidity warning when the snapshot has no figure', () => {
    expect(assessSwap({ impactPct: 0.1, tradeUsd: 1e6, liquidityUsd: null }).level).toBe('ok')
  })
  it('keeps block even when a later check only warns', () => {
    expect(assessSwap({ impactPct: 50, tradeUsd: 1, liquidityUsd: 100 }).level).toBe('block')
  })
})
