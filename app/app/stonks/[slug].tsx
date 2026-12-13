import { Redirect, useLocalSearchParams } from 'expo-router'
import { resolveStonkSlug } from '@/constants/mint-map'
import { StonkDetailScreen } from '@/features/market/stonk-detail-screen'
import { staticStonkParams } from '@/features/snapshot/static-slugs'

export function generateStaticParams() {
  return staticStonkParams()
}

export default function StonkRoute() {
  const { slug } = useLocalSearchParams<{ slug: string }>()
  // A ticker or wrapper symbol (`/stonks/nvda`) goes to the stock's page; unknown slugs fall through
  // to the screen's "Outside this orbit." state.
  const canonical = resolveStonkSlug(slug)
  if (canonical && canonical !== slug) {
    return <Redirect href={{ pathname: '/stonks/[slug]', params: { slug: canonical } }} />
  }
  return <StonkDetailScreen slug={slug} />
}
