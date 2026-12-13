import { createContext, useCallback, useContext, useMemo, useState, type PropsWithChildren } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { colors } from '@/constants/theme'
import { swapConfig } from './config'
import { SwapSheet } from './swap-sheet'
import { isMint, type SwapTarget } from './tokens'

const OpenSwapContext = createContext<((target: SwapTarget) => void) | null>(null)

/** Root host: one sheet for the whole app. Renders nothing (and mounts no wallet hook) until a Buy is tapped. */
export function SwapHost({ children }: PropsWithChildren) {
  const [target, setTarget] = useState<SwapTarget | null>(null)
  const open = useCallback((next: SwapTarget) => setTarget(next), [])
  const value = useMemo(() => (swapConfig.baseUrl ? open : null), [open])
  return (
    <OpenSwapContext.Provider value={value}>
      {children}
      {target && <SwapSheet target={target} onClose={() => setTarget(null)} />}
    </OpenSwapContext.Provider>
  )
}

/** Buy affordance. Absent (null) when swaps are not configured or the asset has no known mint. */
/** Extra row height a `row` Buy button adds under a list row (button 44 + 14 padding); skeletons add it when swaps are on. */
export const BUY_ROW_HEIGHT = swapConfig.baseUrl ? 58 : 0

export function BuyButton({
  target,
  label,
  row = false,
  secondary = false,
}: {
  target: SwapTarget | null
  label?: string
  row?: boolean
  /** List rows use the outline style: one lime primary per screen, not one per row (UX audit U-05). */
  secondary?: boolean
}) {
  const open = useContext(OpenSwapContext)
  if (!open || !target || !isMint(target.mint)) return null
  const button = (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Buy ${target.name}`}
      onPress={() => open(target)}
      style={[s.button, secondary && s.secondary]}
    >
      <Text style={[s.text, secondary && { color: colors.lime }]}>{label ?? 'Buy'}</Text>
    </Pressable>
  )
  return row ? <View style={s.row}>{button}</View> : button
}

const s = StyleSheet.create({
  row: { alignItems: 'flex-end', paddingHorizontal: 18, paddingBottom: 14 },
  button: {
    minHeight: 44,
    minWidth: 64,
    paddingHorizontal: 16,
    borderRadius: 8,
    backgroundColor: colors.lime,
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondary: { backgroundColor: 'transparent', borderWidth: 1, borderColor: '#5E7A3A', minHeight: 40 },
  text: { color: colors.ink, fontWeight: '700', fontSize: 12 },
})
