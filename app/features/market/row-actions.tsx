import type { PropsWithChildren } from 'react'
import { StyleSheet, View } from 'react-native'

/** Width of the trailing actions column on wide tables; headers reserve the same space. */
export const ROW_ACTIONS_WIDTH = 200
/** Wide enough for a source link, an image button and Buy side by side. */
export const ROW_ACTIONS_WIDTH_WIDE = 300

/**
 * A list row's actions (source link, image, Buy) on one line: a trailing column on wide layouts, a
 * single right-aligned line under the row on compact ones (UX audit U-05 / U-13).
 */
export function RowActions({
  compact,
  width = ROW_ACTIONS_WIDTH,
  children,
}: PropsWithChildren<{ compact: boolean; width?: number }>) {
  return <View style={compact ? s.compact : [s.wide, { width }]}>{children}</View>
}

const s = StyleSheet.create({
  compact: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    flexWrap: 'wrap',
    gap: 14,
    minHeight: 44,
    paddingHorizontal: 18,
    paddingBottom: 14,
  },
  wide: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 12,
    paddingRight: 18,
  },
})
