import { Link, useLocalSearchParams } from 'expo-router'
import { Pressable, Text, View } from 'react-native'
import { colors, ui } from '@/constants/theme'
import { AppFrame } from '@/features/market/app-frame'
import { stocks } from '@/features/market/sample-data'
import { StonkDetailScreen } from '@/features/market/stonk-detail-screen'

export function generateStaticParams() {
  return stocks.map((stock) => ({ slug: stock.slug }))
}

export default function StonkRoute() {
  const { slug } = useLocalSearchParams<{ slug: string }>()
  const stock = stocks.find((entry) => entry.slug === slug)
  if (!stock) {
    return (
      <AppFrame>
        <View style={{ paddingVertical: 70, gap: 24 }}>
          <Text style={ui.title}>Outside this orbit.</Text>
          <Text style={ui.body}>This stock is not in the sample collection.</Text>
          <Link href="/" asChild>
            <Pressable accessibilityRole="link" style={{ minHeight: 44, justifyContent: 'center' }}>
              <Text style={{ color: colors.lime }}>Back to the stonks board</Text>
            </Pressable>
          </Link>
        </View>
      </AppFrame>
    )
  }
  return <StonkDetailScreen key={stock.slug} stock={stock} />
}
