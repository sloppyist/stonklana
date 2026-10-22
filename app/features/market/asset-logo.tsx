import { Image } from 'expo-image'
import { useEffect, useState } from 'react'
import { View } from 'react-native'
import type { AssetRef } from '@/features/snapshot/types'
import { assetMark } from './asset-identity'
import { TokenMark } from './ui'

/**
 * An asset's logo from the contract's `logoUrl`, falling back to the slug-coloured letter mark when
 * there is no URL or the image fails to load. Pre-render only emits the image markup with a URL
 * string; nothing here fetches in Node.
 */
export function AssetLogo({
  asset,
  size = 42,
  round = false,
}: {
  asset: Pick<AssetRef, 'slug' | 'name' | 'logoUrl'>
  size?: number
  round?: boolean
}) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null)
  const url = asset.logoUrl
  useEffect(() => setFailedUrl(null), [url])
  if (!url || failedUrl === url) return <TokenMark {...assetMark(asset)} size={size} round={round} />
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: round ? size / 2 : size * 0.29,
        overflow: 'hidden',
        flexShrink: 0,
      }}
    >
      <Image
        testID="asset-logo-image"
        accessibilityIgnoresInvertColors
        source={{ uri: url }}
        contentFit="cover"
        onError={() => setFailedUrl(url)}
        style={{ width: size, height: size }}
      />
    </View>
  )
}
