import { Link } from 'expo-router'
import { useState } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { isGain, matchesQuery, sortNullsLast } from '@/features/market/numbers'
import { colors, mono, ui, usd } from '@/constants/theme'
import { AppFrame } from './app-frame'
import { pairedCoins, PairedCoin, Stock } from './sample-data'
import {
  AssetPreview,
  Change,
  Chips,
  EmptyResults,
  Icon,
  Metric,
  Pill,
  SearchField,
  SolanaMark,
  Sparkline,
  TokenMark,
} from './ui'
import { useViewportWidth } from './use-viewport-width'

export function StonkDetailScreen({ stock }: { stock: Stock }) {
  const compact = useViewportWidth() < 900
  const [selected, setSelected] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState('Market cap')
  const coins = sortNullsLast(pairedCoins(stock), (coin) =>
    sort === '24h volume' ? coin.volume : sort === 'Liquidity' ? coin.liquidity : coin.marketCap,
  )
  const visible = coins.filter((coin) => matchesQuery(query, coin.name, coin.symbol))

  return (
    <AppFrame>
      <View style={[ui.row, { gap: 9, marginTop: -9, marginBottom: 22 }]}>
        <Link href="/" asChild>
          <Pressable
            accessibilityRole="link"
            accessibilityLabel="Back to stonks"
            style={StyleSheet.flatten([ui.row, { gap: 8, minHeight: 44 }])}
          >
            <Icon name="back" size={16} />
            <Text style={{ color: colors.muted, fontSize: 12 }}>Stonks</Text>
          </Pressable>
        </Link>
        <Text style={{ color: colors.dim, fontSize: 12 }}>/</Text>
        <Text style={{ color: colors.text, fontSize: 12 }}>{stock.name}</Text>
      </View>
      <View style={[ui.between, { gap: 20 }, compact && { flexDirection: 'column', alignItems: 'flex-start' }]}>
        <View style={[ui.row, { gap: 16 }]}>
          <TokenMark {...stock} size={compact ? 58 : 68} />
          <View style={{ gap: 8, flex: 1 }}>
            <View style={[ui.row, { gap: 10, flexWrap: 'wrap' }]}>
              <Text accessibilityRole="header" style={[s.title, compact && { fontSize: 36 }]}>
                {stock.name}
              </Text>
              <Pill accent>{stock.ticker}</Pill>
            </View>
            <Text style={ui.body}>Tokenized price {usd(stock.price)} · Sample</Text>
          </View>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`View ${stock.name} stock on CoinGecko`}
          onPress={() => setSelected(`${stock.name} · ${stock.ticker}`)}
          style={s.stockLink}
        >
          <Text style={{ color: colors.text, fontSize: 12 }}>View stock on CoinGecko</Text>
          <Icon name="external" size={15} color={colors.lime} />
        </Pressable>
      </View>
      <View style={[s.overview, compact && { flexDirection: 'column' }]}>
        <View style={[s.chartCard, compact && { padding: 18 }]}>
          <View style={[ui.row, { gap: compact ? 10 : 28 }]}>
            <Metric label="MEME MCAP" value={usd(stock.marketCap)} />
            <Metric label="24H VOLUME" value={usd(stock.volume)} />
            <Metric label="LIQUIDITY" value={usd(stock.liquidity)} />
          </View>
          <View style={[ui.rule, { marginVertical: 22 }]} />
          <View style={ui.between}>
            <Text style={[ui.label, { fontSize: 9 }]}>PAIRED-MEME ACTIVITY</Text>
            <Text style={{ color: colors.dim, fontSize: 9 }}>7 DAYS · SAMPLE</Text>
          </View>
          <View style={{ marginTop: 10 }}>
            <Sparkline data={stock.trend} positive={isGain(stock.change)} height={108} fill />
          </View>
          <View style={ui.between}>
            <Text style={{ color: colors.dim, fontSize: 9 }}>7 days ago</Text>
            <Text style={{ color: colors.dim, fontSize: 9 }}>Today</Text>
          </View>
        </View>
        <View style={[s.relationship, compact && { width: '100%' }]}>
          <View style={[ui.row, { gap: 8 }]}>
            <Icon name="link" size={16} color={colors.lime} />
            <Text style={[ui.label, { color: colors.lime }]}>THE LIQUIDITY CONNECTION</Text>
          </View>
          <View style={[ui.row, { justifyContent: 'center', gap: 18, marginVertical: 24 }]}>
            <View style={{ alignItems: 'center', gap: 9 }}>
              <TokenMark mark="m" color="#D9BE94" ink="#503D1E" size={42} round />
              <Text style={s.diagramLabel}>Memecoin</Text>
            </View>
            <View
              style={{ width: 55, borderTopWidth: 1, borderTopColor: '#597044', alignItems: 'center', marginTop: -16 }}
            >
              <View style={{ backgroundColor: '#202C19', marginTop: -10, paddingHorizontal: 7 }}>
                <Icon name="link" size={18} color={colors.lime} />
              </View>
            </View>
            <View style={{ alignItems: 'center', gap: 9 }}>
              <TokenMark {...stock} size={42} round />
              <Text style={s.diagramLabel}>{stock.ticker} token</Text>
            </View>
          </View>
          <Text style={{ color: '#B1C39E', fontSize: 12, lineHeight: 20 }}>
            The other side of each memecoin’s main liquidity pool is a tokenized representation of {stock.name}.
          </Text>
          <Text style={{ color: '#A5B397', fontSize: 10, lineHeight: 17, marginTop: 9 }}>
            A pairing is not stock ownership, backing, or company endorsement.
          </Text>
        </View>
      </View>
      <View style={[ui.between, { gap: 15, marginTop: 32, marginBottom: 18 }]}>
        <View>
          <Text accessibilityRole="header" style={ui.title}>
            In {stock.name}’s orbit
          </Text>
          <View style={[ui.row, { gap: 6, marginTop: 8 }]}>
            <SolanaMark />
            <Text style={{ color: colors.muted, fontSize: 11 }}>
              {coins.length} illustrative pairs · main liquidity only
            </Text>
          </View>
        </View>
        {!compact && (
          <View style={{ width: 240 }}>
            <SearchField value={query} onChangeText={setQuery} placeholder="Find a paired memecoin" />
          </View>
        )}
      </View>
      {compact && (
        <View style={{ marginBottom: 12 }}>
          <SearchField value={query} onChangeText={setQuery} placeholder="Find a paired memecoin" />
        </View>
      )}
      <View style={{ marginBottom: 14 }}>
        <Chips options={['Market cap', '24h volume', 'Liquidity']} value={sort} onChange={setSort} />
      </View>
      <View style={s.table}>
        <View style={s.tableHeader}>
          <Text style={[ui.label, { flex: 1 }]}>MEME / MAIN PAIR</Text>
          <Text style={[ui.label, s.priceColumn]}>PRICE / 24H</Text>
          {!compact && (
            <>
              <Text style={[ui.label, s.column]}>24H VOLUME</Text>
              <Text style={[ui.label, s.column]}>LIQUIDITY</Text>
              <Text style={[ui.label, s.column]}>MEME MCAP</Text>
              <View style={{ width: 32 }} />
            </>
          )}
        </View>
        {visible.map((coin) => (
          <MemeRow
            key={coin.symbol}
            coin={coin}
            stock={stock}
            compact={compact}
            onPress={() => setSelected(`${coin.name} · ${coin.symbol}`)}
          />
        ))}
        {!visible.length && <EmptyResults onReset={() => setQuery('')} />}
      </View>
      <View style={[ui.row, { gap: 8, marginTop: 18, alignItems: 'flex-start' }]}>
        <Icon name="info" size={14} />
        <Text style={{ color: colors.dim, fontSize: 11, lineHeight: 18, flex: 1 }}>
          Illustrative pairings and prices, not verified listings. The preview shows a selection of the sample
          ecosystem. Tap a memecoin to preview its CoinGecko handoff.
        </Text>
      </View>
      {selected && <AssetPreview name={selected} onClose={() => setSelected(null)} />}
    </AppFrame>
  )
}

function MemeRow({
  coin,
  stock,
  compact,
  onPress,
}: {
  coin: PairedCoin
  stock: Stock
  compact: boolean
  onPress: () => void
}) {
  const [hovered, setHovered] = useState(false)
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`View ${coin.name} on CoinGecko`}
      onPress={onPress}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      style={({ pressed }) => [s.memeRow, (hovered || pressed) && { backgroundColor: '#20271C' }]}
    >
      <View style={ui.row}>
        <View style={[ui.row, { flex: 1, gap: compact ? 9 : 13, minWidth: 0 }]}>
          <TokenMark {...coin} size={compact ? 35 : 41} round />
          <View style={{ flexShrink: 1, gap: 6 }}>
            <Text numberOfLines={1} style={s.coinName}>
              {coin.name}
            </Text>
            <Text numberOfLines={1} style={s.pairLabel}>
              {coin.symbol}
              <Text style={{ color: colors.lime }}> / {stock.ticker}</Text>
            </Text>
          </View>
        </View>
        <View style={[s.priceColumn, { alignItems: 'flex-end', gap: 6 }]}>
          <Text style={s.number}>{usd(coin.price)}</Text>
          <Change value={coin.change} small />
        </View>
        {!compact && (
          <>
            <Text style={[s.number, s.column]}>{usd(coin.volume)}</Text>
            <Text style={[s.number, s.column]}>{usd(coin.liquidity)}</Text>
            <View style={[s.column, { alignItems: 'flex-end', gap: 6 }]}>
              <Text style={s.number}>{usd(coin.marketCap)}</Text>
              <Text style={{ color: colors.dim, fontSize: 9 }}>{coin.holders.toLocaleString('en-US')} holders</Text>
            </View>
            <View style={{ width: 32, alignItems: 'flex-end' }}>
              <Icon name="external" size={13} />
            </View>
          </>
        )}
      </View>
      {compact && (
        <View style={s.mobileMetrics}>
          <Text style={s.mobileMetricLabel}>
            MCAP <Text style={s.mobileMetricValue}>{usd(coin.marketCap)}</Text>
          </Text>
          <Text style={s.mobileMetricLabel}>
            LIQ <Text style={s.mobileMetricValue}>{usd(coin.liquidity)}</Text>
          </Text>
          <Text style={s.mobileMetricLabel}>{(coin.holders / 1000).toFixed(1)}K holders</Text>
          <Icon name="external" size={12} />
        </View>
      )}
    </Pressable>
  )
}

const s = StyleSheet.create({
  title: { color: colors.text, fontSize: 43, fontWeight: '700', letterSpacing: -1.5 },
  stockLink: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
    paddingHorizontal: 17,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.panel,
    borderRadius: 8,
  },
  overview: { flexDirection: 'row', gap: 18, marginTop: 28 },
  chartCard: {
    flex: 1,
    padding: 24,
    backgroundColor: colors.panel,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 13,
  },
  relationship: {
    width: 320,
    padding: 23,
    borderWidth: 1,
    borderColor: '#3C4F2C',
    borderRadius: 13,
    backgroundColor: '#202C19',
  },
  diagramLabel: { fontSize: 10, color: '#CBDCBD' },
  table: {
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.panel,
    borderRadius: 12,
    overflow: 'hidden',
  },
  tableHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 18,
    paddingVertical: 16,
    backgroundColor: '#151914',
  },
  column: { width: 123, textAlign: 'right' },
  priceColumn: { width: 112, textAlign: 'right' },
  memeRow: { paddingVertical: 20, paddingHorizontal: 18, borderTopWidth: 1, borderTopColor: colors.border },
  coinName: { color: colors.text, fontSize: 14, fontWeight: '600' },
  pairLabel: { color: colors.muted, fontSize: 9, fontFamily: mono },
  number: { color: colors.text, fontSize: 12, fontFamily: mono },
  mobileMetrics: {
    marginTop: 16,
    paddingTop: 13,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 6,
  },
  mobileMetricLabel: { color: colors.dim, fontSize: 9 },
  mobileMetricValue: { color: colors.muted, fontFamily: mono, fontSize: 9 },
})
