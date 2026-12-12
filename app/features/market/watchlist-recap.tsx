import { Link } from 'expo-router'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { colors, ui, usd } from '@/constants/theme'
import { useStonkDetail, useTokenizedStocks } from '@/features/snapshot/hooks'
import type { StonksPayload } from '@/features/snapshot/types'
import {
  chartMove,
  priceHighlight,
  pairKey,
  stockKey,
  tokenKey,
  volumeHighlight,
} from '../../../proxy/shared/watchlist'
import { type Star, useWatchlist, WatchStar } from './watchlist'

function PairMove({ slug, id }: { slug: string; id: string }) {
  const query = useStonkDetail(slug)
  const row = query.data?.data.coins.find((coin) => pairKey(slug, coin) === id)
  return (
    <Text style={ui.body}>
      {query.isPending ? 'Loading…' : (priceHighlight(row?.weekMove, row?.change24h) ?? 'Price change unavailable')}
    </Text>
  )
}

function TokenMove({ id }: { id: string }) {
  const query = useTokenizedStocks()
  const row = query.data?.data.tokens.find((token) => tokenKey(token.mint) === id)
  return (
    <Text style={ui.body}>
      {query.isPending
        ? 'Loading…'
        : (priceHighlight(chartMove(row?.sparkline7d ?? []), row?.change24h, true) ?? 'Price change unavailable')}
    </Text>
  )
}

function RecapRow({ item, stocks }: { item: Star; stocks: StonksPayload['stocks'] }) {
  const [kind, slug] = item.id.split('/')
  const stock = kind === 'stock' ? stocks.find((row) => stockKey(row.stock.slug) === item.id) : undefined
  return (
    <View style={[ui.row, { borderTopWidth: 1, borderTopColor: colors.border }]}>
      <WatchStar {...item} />
      <Link href={kind === 'token' ? '/stocks' : { pathname: '/stonks/[slug]', params: { slug } }} asChild>
        <Pressable
          accessibilityRole="link"
          style={StyleSheet.flatten([
            ui.between,
            { flex: 1, flexWrap: 'wrap', minHeight: 48, paddingVertical: 8, gap: 6 },
          ])}
        >
          <Text style={{ color: colors.text, fontWeight: '700' }}>{item.label}</Text>
          {kind === 'pair' ? (
            <PairMove slug={slug} id={item.id} />
          ) : kind === 'token' ? (
            <TokenMove id={item.id} />
          ) : (
            <Text style={ui.body}>{(stock && volumeHighlight(stock, usd)) ?? 'Volume unavailable'}</Text>
          )}
        </Pressable>
      </Link>
    </View>
  )
}

export function WatchlistRecap({ stocks }: { stocks: StonksPayload['stocks'] }) {
  const stars = useWatchlist()
  if (!stars?.length)
    return <Text style={[ui.body, { marginTop: 18 }]}>Star stocks or paired memes to see your weekly recap here.</Text>
  return (
    <View style={{ marginTop: 20, backgroundColor: colors.panel, borderRadius: 14, padding: 14 }}>
      <Text accessibilityRole="header" style={[ui.label, { color: colors.lime, marginBottom: 12 }]}>
        YOUR WEEKLY WATCHLIST
      </Text>
      {stars.map((item) => (
        <RecapRow key={item.id} item={item} stocks={stocks} />
      ))}
    </View>
  )
}
