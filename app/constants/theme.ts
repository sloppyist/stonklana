import { Platform, StyleSheet } from 'react-native'

export const colors = {
  bg: '#101310',
  panel: '#191D18',
  raised: '#22271F',
  border: '#2D3329',
  text: '#F3F5EB',
  muted: '#A3AA9A',
  // #8E967F: 5.5:1 on panel, AA for small text (was #79816F, 4.2:1; UX audit U-14)
  dim: '#8E967F',
  lime: '#D4F88A',
  limeDark: '#1E2915',
  green: '#B7E881',
  red: '#F3A196',
  amber: '#E9C46A',
  ink: '#17200F',
}

export const mono = Platform.select({ ios: 'Menlo', android: 'monospace', default: 'monospace' })

export const ui = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center' },
  between: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  label: { color: colors.muted, fontSize: 11, fontWeight: '600', letterSpacing: 1.2, textTransform: 'uppercase' },
  body: { color: colors.muted, fontSize: 14, lineHeight: 22 },
  title: { color: colors.text, fontSize: 26, fontWeight: '700', letterSpacing: -0.9 },
  rule: { height: 1, backgroundColor: colors.border },
  number: { color: colors.text, fontFamily: mono, fontVariant: ['tabular-nums'] },
})

/** Missing-value convention: `usd(null)` is "Unavailable", `percent(null)` is an em dash. */
export const UNAVAILABLE = 'Unavailable'
export const DASH = '—'

export function usd(value: number | null | undefined) {
  if (value == null || !Number.isFinite(value)) return UNAVAILABLE
  if (value === 0) return '$0.00'
  if (value >= 1e9) return `$${(value / 1e9).toFixed(2)}B`
  if (value >= 1e6) return `$${(value / 1e6).toFixed(1)}M`
  if (value >= 1e3) return `$${(value / 1e3).toFixed(1)}K`
  return `$${value.toFixed(value < 0.01 ? 6 : value < 1 ? 4 : 2)}`
}

/**
 * An aggregate dollar amount (volume, market cap, liquidity): never a price-style "$0.001107".
 * Amounts under $1 read "<$1", zero reads "$0" (UX audit U-07). Prices keep `usd`.
 */
export function amount(value: number | null | undefined) {
  if (value == null || !Number.isFinite(value)) return UNAVAILABLE
  if (value === 0) return '$0'
  if (value < 1) return '<$1'
  return usd(value)
}

/** True when a change rounds to 0.00%: shown unsigned and neutral, never "-0.00%". */
export function isFlat(value: number) {
  return Math.abs(value) < 0.005
}

export function percent(value: number | null | undefined) {
  if (value == null || !Number.isFinite(value)) return DASH
  if (isFlat(value)) return '0.00%'
  return `${value >= 0 ? '+' : ''}${value.toFixed(2)}%`
}
