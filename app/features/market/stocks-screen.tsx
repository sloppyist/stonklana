import { useState } from 'react'
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { isGain, matchesQuery, sortNullsLast, sumKnown } from '@/features/market/numbers'
import { colors, mono, ui, usd } from '@/constants/theme'
import { AppFrame } from './app-frame'
import { stockTokens, StockToken } from './sample-data'
import {
  AssetPreview,
  Change,
  Chips,
  EmptyResults,
  Icon,
  Metric,
  SearchField,
  Sheet,
  SolanaMark,
  Sparkline,
  TokenMark,
} from './ui'
import { useViewportWidth } from './use-viewport-width'

export function StocksScreen() {
  const compact = useViewportWidth() < 900
  const [query, setQuery] = useState('')
  const [issuer, setIssuer] = useState('All issuers')
  const [sort, setSort] = useState('Market cap')
  const [showSort, setShowSort] = useState(false)
  const [selected, setSelected] = useState<string | null>(null)
  const ranked = sortNullsLast(stockTokens, (token) =>
    sort === '24h change' ? token.change : sort === '24h volume' ? token.volume : token.marketCap,
  )
  const visible = ranked.filter(
    (token) => (issuer === 'All issuers' || token.issuer === issuer) && matchesQuery(query, token.name, token.symbol),
  )
  const highlights = (
    <>
      <Spotlight
        token={stockTokens[0]}
        label="IN THE SPOTLIGHT"
        onPress={() => setSelected('NVIDIA · NVDAx')}
        compact={compact}
      />
      <Spotlight
        token={stockTokens[5]}
        label="TOP MOVER · 24H"
        onPress={() => setSelected('Coinbase · COINon')}
        compact={compact}
        mover
      />
    </>
  )

  return (
    <AppFrame>
      <View style={[ui.row, { gap: 8, marginBottom: 18 }]}>
        <SolanaMark />
        <Text style={ui.label}>EQUITIES, REIMAGINED ON-CHAIN</Text>
      </View>
      <View style={[ui.between, { gap: 20 }]}>
        <Text accessibilityRole="header" style={[s.headline, compact && { fontSize: 39, lineHeight: 44 }]}>
          Stocks, on <Text style={{ color: colors.lime }}>Solana.</Text>
        </Text>
        {!compact && (
          <View style={s.networkBadge}>
            <SolanaMark />
            <Text style={s.networkLabel}>SOLANA NETWORK</Text>
          </View>
        )}
      </View>
      <Text style={[ui.body, { marginTop: 14, maxWidth: 580, fontSize: 15 }]}>
        Familiar companies. A different way to explore them.{compact ? '\n' : ' '}Discover their tokenized counterparts
        in one place.
      </Text>
      <View style={[s.stats, compact && { flexWrap: 'wrap', gap: 24, padding: 22 }]}>
        <View style={compact ? { width: '43%' } : { flex: 1 }}>
          <Metric
            label="TOKEN MARKET CAP"
            value={usd(sumKnown(stockTokens.map((token) => token.marketCap)))}
            note="Solana sample collection"
          />
        </View>
        <View style={compact ? { width: '43%' } : { flex: 1 }}>
          <Metric
            label="24H VOLUME"
            value={usd(sumKnown(stockTokens.map((token) => token.volume)))}
            note="Across listed tokens"
          />
        </View>
        <View style={compact ? { width: '43%' } : { flex: 0.8 }}>
          <Metric label="STOCK TOKENS" value="07" note="Illustrative listings" />
        </View>
        <View style={compact ? { width: '43%' } : { flex: 0.7 }}>
          <Metric label="ISSUERS" value="02" note="xStocks & Ondo" />
        </View>
      </View>
      {compact ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ gap: 12, paddingVertical: 2 }}
          style={{ marginTop: 24 }}
        >
          {highlights}
        </ScrollView>
      ) : (
        <View style={s.highlights}>{highlights}</View>
      )}
      <View style={[ui.between, { marginTop: 32, marginBottom: 18, gap: 12 }]}>
        <View>
          <Text accessibilityRole="header" style={ui.title}>
            The stock collection
          </Text>
          <Text style={[ui.body, { fontSize: 11, marginTop: 4 }]}>Token prices, not underlying share prices</Text>
        </View>
        {!compact && (
          <View style={{ width: 250 }}>
            <SearchField value={query} onChangeText={setQuery} placeholder="Search stocks or symbols" />
          </View>
        )}
      </View>
      {compact && (
        <View style={{ marginBottom: 12 }}>
          <SearchField value={query} onChangeText={setQuery} placeholder="Search stocks or symbols" />
        </View>
      )}
      <View style={[ui.between, { gap: 8, marginBottom: 14, flexWrap: 'wrap' }]}>
        <View style={{ flexShrink: 1 }}>
          <Chips options={['All issuers', 'xStocks', 'Ondo']} value={issuer} onChange={setIssuer} />
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Sort tokens by ${sort}`}
          onPress={() => setShowSort(true)}
          style={s.sort}
        >
          <Text style={{ color: colors.muted, fontSize: 11 }}>{sort}</Text>
          <Icon name="down" size={13} />
        </Pressable>
      </View>
      <View style={s.table}>
        <View style={s.tableHeader}>
          <Text style={[ui.label, { flex: 1 }]}>ASSET / ISSUER</Text>
          <Text style={[ui.label, s.priceColumn]}>TOKEN PRICE</Text>
          {!compact && (
            <>
              <Text style={[ui.label, s.column]}>24H VOLUME</Text>
              <Text style={[ui.label, s.column]}>TOKEN MCAP</Text>
              <Text style={[ui.label, { width: 120, textAlign: 'right' }]}>LAST 7 DAYS</Text>
              <View style={{ width: 34 }} />
            </>
          )}
        </View>
        {visible.map((token) => (
          <TokenRow
            key={token.id}
            token={token}
            compact={compact}
            onPress={() => setSelected(`${token.name} · ${token.symbol}`)}
          />
        ))}
        {!visible.length && (
          <EmptyResults
            onReset={() => {
              setQuery('')
              setIssuer('All issuers')
            }}
          />
        )}
      </View>
      <View style={[ui.row, { gap: 8, marginTop: 17, alignItems: 'flex-start' }]}>
        <Icon name="external" size={14} />
        <Text style={{ color: colors.dim, fontSize: 11, lineHeight: 18, flex: 1 }}>
          Asset details will open on CoinGecko in the MVP. Tokenized assets carry issuer-specific rights and risks; they
          are not the underlying shares.
        </Text>
      </View>
      {selected && <AssetPreview name={selected} onClose={() => setSelected(null)} />}
      {showSort && (
        <Sheet kicker="LOCAL PREVIEW FILTER" title="Sort the collection" onClose={() => setShowSort(false)}>
          {['Market cap', '24h volume', '24h change'].map((option) => (
            <Pressable
              key={option}
              accessibilityRole="button"
              onPress={() => {
                setSort(option)
                setShowSort(false)
              }}
              style={[s.sortOption, option === sort && { borderColor: colors.lime }]}
            >
              <Text style={{ color: option === sort ? colors.lime : colors.text }}>{option}</Text>
              <Icon name="arrow" size={17} />
            </Pressable>
          ))}
        </Sheet>
      )}
    </AppFrame>
  )
}

function Spotlight({
  token,
  label,
  onPress,
  compact,
  mover = false,
}: {
  token: StockToken
  label: string
  onPress: () => void
  compact: boolean
  mover?: boolean
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Preview ${token.name} on CoinGecko`}
      onPress={onPress}
      style={({ pressed }) => [
        s.spotlight,
        compact ? { width: 290 } : { flex: 1 },
        mover && { backgroundColor: '#1D2419', borderColor: '#3A4930' },
        pressed && { opacity: 0.8 },
      ]}
    >
      <View style={ui.between}>
        <View style={[ui.row, { gap: 7 }]}>
          <Icon name={mover ? 'chart' : 'stocks'} size={14} color={colors.lime} />
          <Text style={[ui.label, { color: colors.lime, fontSize: 9 }]}>{label}</Text>
        </View>
        <Icon name="external" size={14} />
      </View>
      <View style={[ui.row, { marginTop: 20, gap: 10 }]}>
        <TokenMark {...token} size={34} />
        <View>
          <Text style={s.tokenName}>{token.name}</Text>
          <Text style={[s.symbol, { marginTop: 4 }]}>{token.symbol}</Text>
        </View>
      </View>
      <View style={[ui.between, { marginTop: 17, gap: 20 }]}>
        <View style={{ gap: 7 }}>
          <Text style={s.spotPrice}>{usd(token.price)}</Text>
          <Change value={token.change} />
        </View>
        <View style={{ width: compact ? 110 : 150 }}>
          <Sparkline data={token.trend} fill height={58} />
        </View>
      </View>
    </Pressable>
  )
}

function TokenRow({ token, compact, onPress }: { token: StockToken; compact: boolean; onPress: () => void }) {
  const [hovered, setHovered] = useState(false)
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`View ${token.name} ${token.symbol} on CoinGecko`}
      onPress={onPress}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      style={({ pressed }) => [s.tokenRow, (hovered || pressed) && { backgroundColor: '#20271C' }]}
    >
      <View style={[ui.row, { flex: 1, gap: compact ? 10 : 14, minWidth: 0 }]}>
        <TokenMark {...token} size={compact ? 36 : 42} />
        <View style={{ gap: 5, flexShrink: 1 }}>
          <Text numberOfLines={1} style={s.tokenName}>
            {token.name}
          </Text>
          <View style={[ui.row, { gap: 7, flexWrap: 'wrap' }]}>
            <Text style={s.symbol}>{token.symbol}</Text>
            <Text style={s.issuer}>{token.issuer}</Text>
          </View>
        </View>
      </View>
      <View style={[s.priceColumn, { alignItems: 'flex-end', gap: 6 }]}>
        <Text style={s.number}>{usd(token.price)}</Text>
        <Change value={token.change} small />
      </View>
      {!compact && (
        <>
          <Text style={[s.number, s.column]}>{usd(token.volume)}</Text>
          <Text style={[s.number, s.column]}>{usd(token.marketCap)}</Text>
          <View style={{ width: 100, marginLeft: 20 }}>
            <Sparkline data={token.trend} positive={isGain(token.change)} height={33} />
          </View>
          <View style={{ width: 34, alignItems: 'flex-end' }}>
            <Icon name="external" size={13} />
          </View>
        </>
      )}
    </Pressable>
  )
}

const s = StyleSheet.create({
  headline: { color: colors.text, fontSize: 52, letterSpacing: -2, fontWeight: '700' },
  networkBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 13,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 8,
  },
  networkLabel: { color: colors.muted, fontSize: 10, letterSpacing: 1 },
  stats: {
    flexDirection: 'row',
    gap: 30,
    padding: 26,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 13,
    marginTop: 28,
    backgroundColor: '#151914',
  },
  highlights: { flexDirection: 'row', gap: 16, marginTop: 24 },
  spotlight: {
    padding: 22,
    backgroundColor: colors.panel,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 13,
  },
  spotPrice: { color: colors.text, fontSize: 27, fontWeight: '500', letterSpacing: -1 },
  sort: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 44,
    paddingHorizontal: 12,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 8,
  },
  table: {
    backgroundColor: colors.panel,
    borderWidth: 1,
    borderColor: colors.border,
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
  tokenRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 18,
    paddingVertical: 18,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  tokenName: { color: colors.text, fontSize: 14, fontWeight: '600' },
  symbol: { color: colors.muted, fontSize: 10, fontFamily: mono },
  issuer: {
    fontSize: 9,
    color: colors.muted,
    backgroundColor: colors.raised,
    borderRadius: 3,
    paddingHorizontal: 5,
    paddingVertical: 2,
  },
  number: { color: colors.text, fontFamily: mono, fontSize: 12 },
  column: { width: 125, textAlign: 'right' },
  priceColumn: { width: 108, textAlign: 'right' },
  sortOption: {
    minHeight: 48,
    padding: 14,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 8,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
})
