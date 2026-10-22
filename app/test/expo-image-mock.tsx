import { Image as NativeImage, type ImageProps } from 'react-native'

/**
 * Test stand-in for `expo-image`, whose real entry pulls in expo-asset internals the Vitest
 * resolver cannot load. Renders react-native's Image so tests can read `source` and fire `onError`.
 */
export function Image({ source, style, onError, testID }: ImageProps & { contentFit?: string }) {
  return <NativeImage source={source} style={style} onError={onError} testID={testID} />
}
