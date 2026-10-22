import { PropsWithChildren } from 'react'
import {
  Platform,
  Pressable,
  StyleSheet,
  View,
  type PressableStateCallbackType,
  type StyleProp,
  type ViewStyle,
} from 'react-native'

/**
 * The verified URL if it is safe to open, else `null`. URLs come from the snapshot, which verifies
 * them upstream; the app never builds one from a slug. Anything that is not http(s) is treated as
 * absent so a malformed payload cannot hand the browser a `javascript:` target.
 */
export function linkTarget(url: string | null | undefined): string | null {
  if (!url) return null
  try {
    const { protocol } = new URL(url)
    return protocol === 'https:' || protocol === 'http:' ? url : null
  } catch {
    return null
  }
}

/** Opens in the in-app browser on native. Loaded lazily so the module never runs during web pre-render. */
export async function openExternal(url: string) {
  const WebBrowser = await import('expo-web-browser')
  await WebBrowser.openBrowserAsync(url)
}

type LinkStyle = StyleProp<ViewStyle> | ((state: PressableStateCallbackType) => StyleProp<ViewStyle>)

type Props = PropsWithChildren<{
  /** Verified link-out; `null` renders a plain, non-pressable container with no affordance. */
  url: string | null | undefined
  label: string
  style?: LinkStyle
  onHoverIn?: () => void
  onHoverOut?: () => void
}>

/**
 * A row or button that links out to a verified URL: a real `<a href target=_blank rel=noopener>` on
 * web, an in-app browser on native. With no usable URL it is an inert `View`.
 */
export function ExternalLink({ url, label, style, onHoverIn, onHoverOut, children }: Props) {
  const href = linkTarget(url)
  if (!href) {
    const resolved = typeof style === 'function' ? style({ pressed: false } as PressableStateCallbackType) : style
    return <View style={StyleSheet.flatten(resolved)}>{children}</View>
  }
  const platformProps =
    Platform.OS === 'web'
      ? ({ href, hrefAttrs: { target: '_blank', rel: 'noopener noreferrer' } } as Record<string, unknown>)
      : { onPress: () => void openExternal(href) }
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={label}
      onHoverIn={onHoverIn}
      onHoverOut={onHoverOut}
      style={style}
      {...platformProps}
    >
      {children}
    </Pressable>
  )
}
