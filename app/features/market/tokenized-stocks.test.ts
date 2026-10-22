import { describe, expect, it } from 'vitest'
import { tokenizedStocksPayload } from '@/features/snapshot/fixtures'
import type { TokenizedStock } from '@/features/snapshot/types'
import { distinctIssuers, premiumPercent, selectHighlights } from './tokenized-stocks'

const tokens = tokenizedStocksPayload('2026-10-01T12:00:00.000Z').tokens
const make = (over: Partial<TokenizedStock>): TokenizedStock => ({ ...tokens[0], ...over })

describe('premiumPercent', () => {
  it('is positive for a premium and negative for a discount', () => {
    expect(premiumPercent({ price: 102, underlyingPrice: 100 })).toBeCloseTo(2)
    expect(premiumPercent({ price: 98, underlyingPrice: 100 })).toBeCloseTo(-2)
    expect(premiumPercent({ price: 100, underlyingPrice: 100 })).toBe(0)
  })

  it('is null, not zero, when either price is unavailable', () => {
    expect(premiumPercent({ price: 100, underlyingPrice: null })).toBeNull()
    expect(premiumPercent({ price: null, underlyingPrice: 100 })).toBeNull()
    expect(premiumPercent({ price: 100, underlyingPrice: 0 })).toBeNull()
  })

  it('has fixtures covering both the available and unavailable cases', () => {
    const results = tokens.map(premiumPercent)
    expect(results.some((r) => r === null)).toBe(true)
    expect(results.some((r) => r !== null)).toBe(true)
  })
})

describe('distinctIssuers', () => {
  it('derives issuers from the payload in first-seen order', () => {
    expect(distinctIssuers(tokens)).toEqual(['xStocks', 'Ondo'])
    expect(distinctIssuers([make({ issuer: 'Acme' })])).toEqual(['Acme'])
    expect(distinctIssuers([])).toEqual([])
  })
})

describe('selectHighlights', () => {
  it('picks the largest market cap and the biggest mover, independent of array order', () => {
    const { spotlight, mover } = selectHighlights(tokens)
    expect(spotlight?.token.symbol).toBe('NVDAx')
    expect(mover?.token.symbol).toBe('COINon')
    const reversed = selectHighlights([...tokens].reverse())
    expect(reversed.spotlight?.token.symbol).toBe('NVDAx')
    expect(reversed.mover?.token.symbol).toBe('COINon')
  })

  it('never uses the spotlight token as the mover', () => {
    const a = make({ marketCap: 10, change24h: 9 })
    const b = make({ marketCap: 5, change24h: 1 })
    const result = selectHighlights([a, b])
    expect(result.spotlight).toBe(a)
    expect(result.mover).toBe(b)
  })

  it('omits cards without a candidate', () => {
    expect(selectHighlights([])).toEqual({ spotlight: null, mover: null })
    const only = make({ marketCap: 5, change24h: 3 })
    expect(selectHighlights([only])).toEqual({ spotlight: only, mover: null })
    const unknown = make({ marketCap: null, change24h: null })
    expect(selectHighlights([unknown])).toEqual({ spotlight: null, mover: null })
  })
})
