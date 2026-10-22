import { useLocalSearchParams } from 'expo-router'
import { StonkDetailScreen } from '@/features/market/stonk-detail-screen'
import { staticStonkParams } from '@/features/snapshot/static-slugs'

export function generateStaticParams() {
  return staticStonkParams()
}

export default function StonkRoute() {
  const { slug } = useLocalSearchParams<{ slug: string }>()
  return <StonkDetailScreen slug={slug} />
}
