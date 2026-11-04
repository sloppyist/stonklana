import { describe, expect, it } from 'vitest'
import { formatUnits, toBaseUnits } from './amounts'

describe('amounts', () => {
  it('parses decimal text to exact base units and rejects bad input', () => {
    expect(toBaseUnits('0.1', 9)).toBe(100_000_000n)
    expect(toBaseUnits('1,000.5', 6)).toBe(1_000_500_000n)
    expect(toBaseUnits('.5', 6)).toBe(500_000n)
    expect(toBaseUnits('5.', 6)).toBe(5_000_000n)
    for (const bad of ['', '0', 'abc', '1.0000001', '-1', '1e3']) expect(toBaseUnits(bad, 6)).toBeNull()
  })
  it('formats base units without float error', () => {
    expect(formatUnits(306_942_750_000n, 5)).toBe('3,069,427.5')
    expect(formatUnits(9_264_942n, 6)).toBe('9.264942')
    expect(formatUnits(1n, 9)).toBe('<0.000001')
    expect(formatUnits(0n, 6)).toBe('0')
  })
})
