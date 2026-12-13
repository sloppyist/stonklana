import { describe, expect, it } from 'vitest'
import { amount, percent, usd } from '@/constants/theme'
import { isGain, matchesQuery, sortNullsLast, sumKnown } from '@/features/market/numbers'
import { stockTokens, StockToken } from '@/features/market/sample-data'

const emptyToken: StockToken = {
  ...stockTokens[0],
  id: 'empty',
  issuer: null,
  price: null,
  change: null,
  marketCap: null,
  volume: null,
  trend: [],
}

describe('formatters', () => {
  it('render missing values as Unavailable / em dash, never NaN', () => {
    expect(usd(null)).toBe('Unavailable')
    expect(usd(undefined)).toBe('Unavailable')
    expect(usd(Number.NaN)).toBe('Unavailable')
    expect(percent(null)).toBe('—')
    expect(percent(Number.NaN)).toBe('—')
    expect(usd(0)).toBe('$0.00')
    expect(usd(0.00128)).toBe('$0.001280')
    expect(percent(0)).toBe('0.00%')
  })

  it('renders a row whose every metric is missing without NaN', () => {
    const rendered = [emptyToken.price, emptyToken.change, emptyToken.marketCap, emptyToken.volume].map(
      (value, index) => (index === 1 ? percent(value) : usd(value)),
    )
    expect(rendered.join(' ')).not.toContain('NaN')
    expect(rendered).toEqual(['Unavailable', '—', 'Unavailable', 'Unavailable'])
  })
})

describe('sortNullsLast', () => {
  const rows = [
    { id: 'a', v: 1 as number | null },
    { id: 'n1', v: null },
    { id: 'c', v: 3 },
    { id: 'n2', v: null },
    { id: 'b', v: 2 },
    { id: 'b2', v: 2 },
  ]

  it('orders present values and appends missing ones last in input order', () => {
    expect(sortNullsLast(rows, (r) => r.v).map((r) => r.id)).toEqual(['c', 'b', 'b2', 'a', 'n1', 'n2'])
    expect(sortNullsLast(rows, (r) => r.v, 'asc').map((r) => r.id)).toEqual(['a', 'b', 'b2', 'c', 'n1', 'n2'])
  })

  it('is deterministic, does not mutate its input, and treats NaN as missing', () => {
    const once = sortNullsLast(rows, (r) => r.v)
    expect(sortNullsLast(once, (r) => r.v)).toEqual(once)
    expect(rows[0].id).toBe('a')
    expect(sortNullsLast([{ v: Number.NaN }, { v: 1 }], (r) => r.v)).toEqual([{ v: 1 }, { v: Number.NaN }])
  })

  it('keeps an all-missing list in its original order', () => {
    const list = [emptyToken, { ...emptyToken, id: 'empty2' }]
    expect(sortNullsLast(list, (t) => t.marketCap).map((t) => t.id)).toEqual(['empty', 'empty2'])
  })
})

describe('other helpers', () => {
  it('sumKnown skips missing values and returns null when none are known', () => {
    expect(sumKnown([1, null, 2, undefined])).toBe(3)
    expect(sumKnown([null, undefined])).toBeNull()
    expect(sumKnown([])).toBeNull()
  })

  it('isGain is null for missing values', () => {
    expect(isGain(null)).toBeNull()
    expect(isGain(0)).toBe(true)
    expect(isGain(-1)).toBe(false)
  })

  it('matchesQuery tolerates missing identity fields', () => {
    expect(matchesQuery('nvda', emptyToken.name, null, undefined)).toBe(false)
    expect(matchesQuery('nvidia', emptyToken.name, null, undefined)).toBe(true)
    expect(matchesQuery('  ', null)).toBe(true)
  })
})

describe('aggregate amounts and flat changes (UX audit U-07)', () => {
  it('never shows a price-style figure for a volume, market cap or liquidity', () => {
    expect(amount(0.001107)).toBe('<$1')
    expect(amount(0)).toBe('$0')
    expect(amount(null)).toBe('Unavailable')
    expect(amount(213_800)).toBe('$213.8K')
  })
  it('shows a change that rounds to zero as an unsigned 0.00%', () => {
    expect(percent(-0.001)).toBe('0.00%')
    expect(percent(0.004)).toBe('0.00%')
    expect(percent(-0.35)).toBe('-0.35%')
    expect(percent(0.64)).toBe('+0.64%')
  })
})
