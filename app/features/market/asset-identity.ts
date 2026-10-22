import type { AssetRef } from '@/features/snapshot/types'

const palette = [
  { color: '#BDE984', ink: '#234715' },
  { color: '#F0D6CF', ink: '#B54032' },
  { color: '#DADDD9', ink: '#303830' },
  { color: '#C5D5F1', ink: '#3156A0' },
  { color: '#BFDEE6', ink: '#1E657A' },
  { color: '#C6CCF5', ink: '#3343B7' },
  { color: '#D1F688', ink: '#254826' },
  { color: '#EBC1C7', ink: '#842D38' },
]

/**
 * Letter mark for an asset with no logo (spec §8.3). The colour pair is derived from the slug
 * alone, so an asset keeps one identity across renders and sessions.
 */
export function assetMark(asset: Pick<AssetRef, 'slug' | 'name'>) {
  let hash = 0
  for (const char of asset.slug) hash = (hash * 31 + char.charCodeAt(0)) >>> 0
  return { mark: asset.name.trim().charAt(0).toUpperCase() || '?', ...palette[hash % palette.length] }
}
