import { Link } from 'expo-router'
import { useMemo, useState } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { isGain, matchesQuery, sortNullsLast } from '@/features/market/numbers'
import { colors, mono, ui, UNAVAILABLE, usd } from '@/constants/theme'
import { useStonkDetail } from '@/features/snapshot/hooks'
import { SnapshotNotFoundError } from '@/features/snapshot/transport'
import type { AssetRef, StonkDetailPayload } from '@/features/snapshot/types'
import { AppFrame } from './app-frame'
import { assetMark } from './asset-identity'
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

type Coin = StonkDetailPayload['coins'][number]

/** The contract caps `coins` at the top 50 by market cap; the screen never shows more. */
export const MAX_COINS = 50

export function StonkDetailScreen({ slug }: { slug: string }) {
  const { data: snapshot, error } = useStonkDetail(slug)
  if (snapshot) return <StonkDetail key={slug} detail={snapshot.data} />
  if (error instanceof SnapshotNotFoundError) return <NotFound />
  // Loading and failure states belong to the data-lifecycle ticket; until then, just the frame.
  return <AppFrame>{null}</AppFrame>
}

function NotFound() {
  return (
    <AppFrame>
      <View style={{ paddingVertical: 70, gap: 24 }}>
        <Text accessibilityRole="header" style={ui.title}>
          Outside this orbit.
        </Text>
        <Text style={ui.body}>This stock is not in the supported collection.</Text>
        <Link href="/" asChild>
          <Pressable accessibilityRole="link" style={{ minHeight: 44, justifyContent: 'center' }}>
            <Text style={{ color: colors.lime }}>Back to the stonks board</Text>
          </Pressable>
        </Link>
      </View>
    </AppFrame>
  )
}

function StonkDetail({ detail }: { detail: StonkDetailPayload }) {
  const { stock } = detail
  const compact = useViewportWidth() < 900
  const [selected, setSelected] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState('Market cap')
  const capped = useMemo(() => detail.coins.slice(0, MAX_COINS), [detail.coins])
  const coins = sortNullsLast(capped, (coin) =>
    sort === '24h volume' ? coin.volume24h : sort === 'Liquidity' ? coin.liquidity : coin.marketCap,
  )
  const visible = coins.filter((coin) => matchesQuery(query, coin.coin.name, coin.coin.symbol))
  const hidden = Math.max(detail.totalPaired - capped.length, 0)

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
          <TokenMark {...assetMark(stock)} size={compact ? 58 : 68} />
          <View style={{ gap: 8, flex: 1 }}>
            <View style={[ui.row, { gap: 10, flexWrap: 'wrap' }]}>
              <Text accessibilityRole="header" style={[s.title, compact && { fontSize: 36 }]}>
                {stock.name}
              </Text>
              <Pill accent>{stock.symbol}</Pill>
            </View>
            <Text style={ui.body}>
              Tokenized price {usd(detail.price)}
              {detail.priceWrapper ? ` · ${detail.priceWrapper.token.symbol} on ${detail.priceWrapper.issuer}` : ''}
            </Text>
          </View>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`View ${stock.name} stock on CoinGecko`}
          onPress={() => setSelected(`${stock.name} · ${stock.symbol}`)}
          style={s.stockLink}
        >
          <Text style={{ color: colors.text, fontSize: 12 }}>View stock on CoinGecko</Text>
          <Icon name="external" size={15} color={colors.lime} />
        </Pressable>
      </View>
      <View style={[s.overview, compact && { flexDirection: 'column' }]}>
        <View style={[s.chartCard, compact && { padding: 18 }]}>
          <View style={[ui.row, { gap: compact ? 10 : 28 }]}>
            <Metric label="MEME MCAP" value={usd(detail.memeMarketCap)} />
            <Metric label="24H VOLUME" value={usd(detail.volume24h)} />
            <Metric label="LIQUIDITY" value={usd(detail.liquidity)} />
          </View>
          <View style={[ui.rule, { marginVertical: 22 }]} />
          <View style={ui.between}>
            <Text style={[ui.label, { fontSize: 9 }]}>PAIRED-MEME ACTIVITY</Text>
            <Text style={{ color: colors.dim, fontSize: 9 }}>7 DAYS</Text>
          </View>
          <View style={{ marginTop: 10 }}>
            {detail.activity7d ? (
              <Sparkline data={detail.activity7d} positive={isGain(detail.change24h)} height={108} fill />
            ) : (
              <Text style={{ color: colors.dim, fontSize: 11, paddingVertical: 40, textAlign: 'center' }}>
                Activity history unavailable
              </Text>
            )}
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
              <TokenMark {...assetMark(stock)} size={42} round />
              <Text style={s.diagramLabel}>{stock.symbol} token</Text>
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
              {hidden > 0
                ? `Showing ${capped.length} of ${detail.totalPaired} pairs · main liquidity only`
                : `${detail.totalPaired} pairs · main liquidity only`}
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
            key={coin.coin.slug}
            coin={coin}
            stock={stock}
            compact={compact}
            onPress={() => setSelected(`${coin.coin.name} · ${coin.coin.symbol}`)}
          />
        ))}
        {!visible.length && <EmptyResults onReset={() => setQuery('')} />}
        {hidden > 0 && (
          <View style={s.capNote}>
            <Text style={{ color: colors.muted, fontSize: 11 }}>
              Showing the top {capped.length} by market cap. {hidden} more paired{' '}
              {hidden === 1 ? 'coin is' : 'coins are'} not shown.
            </Text>
          </View>
        )}
      </View>
      <View style={[ui.row, { gap: 8, marginTop: 18, alignItems: 'flex-start' }]}>
        <Icon name="info" size={14} />
        <Text style={{ color: colors.dim, fontSize: 11, lineHeight: 18, flex: 1 }}>
          Pairings come from main liquidity pools and are not verified listings. Tap a memecoin to preview its CoinGecko
          handoff.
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
  coin: Coin
  stock: AssetRef
  compact: boolean
  onPress: () => void
}) {
  const [hovered, setHovered] = useState(false)
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`View ${coin.coin.name} on CoinGecko`}
      onPress={onPress}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      style={({ pressed }) => [s.memeRow, (hovered || pressed) && { backgroundColor: '#20271C' }]}
    >
      <View style={ui.row}>
        <View style={[ui.row, { flex: 1, gap: compact ? 9 : 13, minWidth: 0 }]}>
          <TokenMark {...assetMark(coin.coin)} size={compact ? 35 : 41} round />
          <View style={{ flexShrink: 1, gap: 6 }}>
            <Text numberOfLines={1} style={s.coinName}>
              {coin.coin.name}
            </Text>
            <Text numberOfLines={1} style={s.pairLabel}>
              {coin.coin.symbol}
              <Text style={{ color: colors.lime }}> / {stock.symbol}</Text>
            </Text>
          </View>
        </View>
        <View style={[s.priceColumn, { alignItems: 'flex-end', gap: 6 }]}>
          <Text style={s.number}>{usd(coin.price)}</Text>
          <Change value={coin.change24h} small />
        </View>
        {!compact && (
          <>
            <Text style={[s.number, s.column]}>{usd(coin.volume24h)}</Text>
            <Text style={[s.number, s.column]}>{usd(coin.liquidity)}</Text>
            <View style={[s.column, { alignItems: 'flex-end', gap: 6 }]}>
              <Text style={s.number}>{usd(coin.marketCap)}</Text>
              <Text style={{ color: colors.dim, fontSize: 9 }}>{holdersLabel(coin.holders)}</Text>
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
          <Text style={s.mobileMetricLabel}>{holdersLabel(coin.holders, true)}</Text>
          <Icon name="external" size={12} />
        </View>
      )}
    </Pressable>
  )
}

function holdersLabel(holders: number | null, short = false) {
  if (holders === null) return `Holders ${UNAVAILABLE.toLowerCase()}`
  return short ? `${(holders / 1000).toFixed(1)}K holders` : `${holders.toLocaleString('en-US')} holders`
}

const s = StyleSheet.create({
  capNote: { padding: 14, borderTopWidth: 1, borderTopColor: colors.border },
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
