import { useLocalSearchParams } from 'expo-router'
import { StonkDetailScreen } from '@/features/market/stonk-detail-screen'
import { staticStonkSlugs } from '@/features/snapshot/static-slugs'

export function generateStaticParams() {
  return staticStonkSlugs().map((slug) => ({ slug }))
}

export default function StonkRoute() {
  const { slug } = useLocalSearchParams<{ slug: string }>()
  return <StonkDetailScreen slug={slug} />
}
