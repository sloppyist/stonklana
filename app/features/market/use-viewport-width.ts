import { useEffect, useState } from 'react'
import { useWindowDimensions } from 'react-native'

// Width assumed by the static export and the first client render. It must match on both sides or
// React reports a hydration mismatch (#418) and keeps the stale server styles. It is phone-sized
// on purpose: the compact layout is fluid and fits any viewport, whereas the desktop layout
// overflows a phone until hydration finishes.
const SERVER_WIDTH = 390

/**
 * Viewport width that is safe to branch layout on. Returns a fixed phone width until the
 * component has mounted, so server HTML and the first client render are identical; the real
 * width takes over right after hydration and follows resizes.
 */
export function useViewportWidth(): number {
  const { width } = useWindowDimensions()
  const [mounted, setMounted] = useState(false)
  useEffect(() => setMounted(true), [])
  return mounted ? width : SERVER_WIDTH
}
