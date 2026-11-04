/** Decimal string -> base units. `null` for empty, malformed, zero, or more fraction digits than the token has. */
export function toBaseUnits(text: string, decimals: number): bigint | null {
  const t = text.trim().replace(/,/g, '')
  if (!/^(\d+\.?\d*|\.\d+)$/.test(t)) return null
  const [whole = '0', frac = ''] = t.split('.')
  if (frac.length > decimals) return null
  const value = BigInt(whole || '0') * 10n ** BigInt(decimals) + BigInt(frac.padEnd(decimals, '0') || '0')
  return value > 0n ? value : null
}

/** Base units -> readable decimal, trimmed to `maxFraction` places (tiny non-zero amounts show as "<0.0001"-style). */
export function formatUnits(value: bigint, decimals: number, maxFraction = 6): string {
  const base = 10n ** BigInt(decimals)
  const whole = value / base
  const frac = (value % base).toString().padStart(decimals, '0')
  const shown = frac.slice(0, maxFraction).replace(/0+$/, '')
  if (value > 0n && whole === 0n && shown === '') return `<${(10 ** -maxFraction).toFixed(maxFraction)}`
  return `${whole.toLocaleString('en-US')}${shown ? `.${shown}` : ''}`
}
