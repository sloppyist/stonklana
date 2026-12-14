import { WatchlistRecap } from './watchlist-recap'
import { stockKey } from '../../../proxy/shared/watchlist'
import { useWatchlist, WatchStar } from './watchlist'
import { Link } from 'expo-router'
import { useMemo, useState } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { isGain, matchesQuery, sortNullsLast, sumKnown } from '@/features/market/numbers'
import { amount, colors, mono, percent, ui, UNAVAILABLE } from '@/constants/theme'
import { useStonks } from '@/features/snapshot/hooks'
import type { StonksPayload } from '@/features/snapshot/types'
import { AppFrame } from './app-frame'
import { AssetLogo } from './asset-logo'
import { CommunityCard } from './community-card'
import { ExternalLink, linkTarget } from './external-link'
import {
  EmptyState,
  ErrorState,
  Provenance,
  RefreshFailedStrip,
  SkeletonBlock,
  SkeletonRows,
  useSnapshotView,
} from './snapshot-state'
import {
  Change,
  Chips,
  EmptyResults,
  Icon,
  Metric,
  OrbitArtwork,
  SearchField,
  SolanaMark,
  Sparkline,
  TokenMark,
} from './ui'
import { useViewportWidth } from './use-viewport-width'

type StockEntry = StonksPayload['stocks'][number]

/** Real rendered row heights (incl. the 1px top border), so skeletons do not reflow into data. */
const STONK_ROW = 81
const STONK_ROW_COMPACT = 76

/**
 * Leader rule: the stock with the highest known paired-meme `volume24h`; ties go to the earlier
 * entry in payload order. Stocks without a volume are never chosen over one that has it. If no
 * stock has a volume the first entry leads, with its volume shown as unavailable. `null` only for
 * an empty payload.
 */
export function selectLeader(stocks: readonly StockEntry[]): StockEntry | null {
  return sortNullsLast(stocks, (entry) => entry.volume24h)[0] ?? null
}

export function StonksScreen({ watchlistFirst = false }: { watchlistFirst?: boolean } = {}) {
  // Static web export has no query parameters or saved stars during hydration.
  const stars = useWatchlist()
  const showRecapFirst = watchlistFirst && !!stars?.length
  const width = useViewportWidth()
  const compact = width < 900
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState('24h volume')
  const { view, pull } = useSnapshotView(useStonks())
  const snapshot = view.phase === 'ready' ? view.snapshot : undefined
  const loading = view.phase === 'loading'
  const stocks = useMemo(() => snapshot?.data.stocks ?? [], [snapshot])
  const primary = (stock: StockEntry) =>
    sort === 'Meme market cap' ? stock.memeMarketCap : sort === 'Liquidity' ? stock.liquidity : stock.volume24h
  const ranked = sortNullsLast(stocks, primary)
  const visible = ranked.filter((stock) => matchesQuery(query, stock.stock.name, stock.stock.symbol))
  const leader = selectLeader(stocks)
  const volumeTotal = sumKnown(stocks.map((stock) => stock.volume24h))
  const pairTotal = sumKnown(stocks.map((stock) => stock.pairCount))
  const partial = snapshot ? !snapshot.coverage.complete : false
  // A column whose source is off for the whole snapshot is hidden, not labelled on every row (U-04).
  const hasTrend = stocks.some((stock) => !!stock.activity7d)

  // Cold error (§8.1): the error replaces the page content; the frame chrome stays navigable.
  if (view.phase === 'error') {
    return (
      <AppFrame {...pull}>
        <ErrorState what="the stonks board" onRetry={view.retry} retrying={view.retrying} />
      </AppFrame>
    )
  }

  return (
    <AppFrame {...pull} sources={snapshot?.sources}>
      {view.phase === 'ready' && view.refreshError !== null && (
        <RefreshFailedStrip
          what="the stonks board"
          lastSucceededAt={view.lastSucceededAt}
          asOf={view.snapshot.observedFrom}
          onRetry={view.retry}
          onDismiss={view.dismissStrip}
          retrying={view.retrying}
        />
      )}
      {showRecapFirst && (
        <View style={{ marginBottom: 28 }}>
          <WatchlistRecap stocks={stocks} />
        </View>
      )}
      <View style={[s.hero, compact && { flexDirection: 'column', gap: 18 }]}>
        <View style={[s.heroIntro, compact && { gap: 10 }]}>
          {!compact && (
            <View style={[ui.row, { gap: 10 }]}>
              <View style={s.eyebrowLine} />
              <Text style={ui.label}>WHERE STOCKS MEET CULTURE</Text>
            </View>
          )}
          <Text accessibilityRole="header" style={[s.headline, compact && { fontSize: 28, lineHeight: 32 }]}>
            Wall Street.{'\n'}
            <Text style={{ color: colors.lime }}>Meet meme street.</Text>
          </Text>
          <Text style={[ui.body, { maxWidth: 380, fontSize: compact ? 14 : 15 }]}>
            Follow the stocks pulling memecoins into their orbit. See the action. Find the pairings.
          </Text>
          {!compact && (
            <View style={[ui.row, { gap: 8, marginTop: 5 }]}>
              <SolanaMark />
              <Text style={{ color: colors.muted, fontSize: 11 }}>Solana only</Text>
              <Text style={{ color: colors.dim, marginHorizontal: 5 }}>·</Text>
              <Text style={{ color: colors.muted, fontSize: 11 }}>No wallet needed</Text>
            </View>
          )}
        </View>
        {leader ? (
          <LeaderCard leader={leader} compact={compact} showOrbit={width >= 360} />
        ) : (
          <LeaderEmpty compact={compact} phase={view.phase} />
        )}
      </View>

      <View style={[s.summary, compact && { marginTop: 18, paddingVertical: 14, gap: 12 }]}>
        {(loading || volumeTotal !== null) && (
          <>
            <Metric
              label={compact ? 'MEME VOLUME' : 'PAIRED-MEME VOLUME · 24H'}
              value={amount(volumeTotal)}
              loading={loading}
            />
            <View style={s.summaryDivider} />
          </>
        )}
        {(loading || pairTotal !== null) && (
          <>
            <Metric label="MEME PAIRS" value={String(pairTotal ?? '—')} loading={loading} />
            <View style={s.summaryDivider} />
          </>
        )}
        <Metric
          label={compact ? 'STOCKS' : 'STOCKS IN ORBIT'}
          value={snapshot ? String(stocks.length).padStart(2, '0') : UNAVAILABLE}
          loading={loading}
        />
      </View>
      {snapshot && (
        <View style={{ marginTop: 14 }}>
          <Provenance snapshot={snapshot} />
        </View>
      )}

      {!showRecapFirst && !!stars?.length && <WatchlistRecap stocks={stocks} />}
      <View style={[ui.between, { marginTop: 32, marginBottom: 18, gap: 20 }]}>
        <View style={[ui.row, { gap: 10 }]}>
          <Text accessibilityRole="header" style={ui.title}>
            The stonks board
          </Text>
          {snapshot && <Text style={s.count}>{stocks.length}</Text>}
        </View>
        {!compact && (
          <View style={{ width: 250 }}>
            <SearchField value={query} onChangeText={setQuery} placeholder="Find a stock or ticker" />
          </View>
        )}
      </View>
      <Text style={[ui.body, { fontSize: 13, marginBottom: 14 }]}>
        Real stocks ranked by how much memecoin trading is paired with them on Solana. Open one to see its coins. For
        tokens that track a stock&apos;s price, see the Tokenized stocks tab.
      </Text>
      {compact && (
        <View style={{ marginBottom: 12 }}>
          <SearchField value={query} onChangeText={setQuery} placeholder="Find a stock or ticker" />
        </View>
      )}
      <View style={[ui.between, { gap: 12, marginBottom: 14 }]}>
        <Chips options={['24h volume', 'Meme market cap', 'Liquidity']} value={sort} onChange={setSort} />
        {!compact && <Text style={ui.label}>HIGH TO LOW</Text>}
      </View>
      <View style={s.board}>
        {snapshot && stocks.length === 0 ? (
          <EmptyState
            title="The board is empty"
            body="No stock has paired memecoins in the current snapshot. This is not an error — check back soon."
          />
        ) : (
          <>
            <View style={[s.tableHeader, compact && { paddingHorizontal: 12 }]}>
              <View style={{ width: 32 }} />
              <Text style={[ui.label, { width: compact ? 25 : 40 }]}>#</Text>
              <Text style={[ui.label, { flex: 1 }]}>STOCK</Text>
              {!compact && (
                <>
                  <Text style={[ui.label, { width: 132 }]}>TOP MEMES</Text>
                  <Text style={[ui.label, s.dataColumn]}>24H VOLUME</Text>
                  <Text style={[ui.label, s.dataColumn]}>MEME MCAP</Text>
                  {hasTrend && <Text style={[ui.label, { width: 98, textAlign: 'right' }]}>ACTIVITY · 7D</Text>}
                  <View style={{ width: 35 }} />
                </>
              )}
              {compact && <Text style={[ui.label, { textAlign: 'right' }]}>{sort.toUpperCase()}</Text>}
            </View>
            {visible.map((stock) => (
              <StockRow
                key={stock.stock.slug}
                stock={stock}
                rank={ranked.indexOf(stock) + 1}
                compact={compact}
                value={primary(stock)}
                showTrend={hasTrend}
              />
            ))}
            {loading && <SkeletonRows rowHeight={compact ? STONK_ROW_COMPACT : STONK_ROW} compact={compact} />}
            {snapshot && visible.length === 0 && (
              <EmptyResults
                onReset={() => {
                  setQuery('')
                  setSort('24h volume')
                }}
              />
            )}
          </>
        )}
      </View>
      <View style={[ui.row, { alignItems: 'flex-start', gap: 9, marginTop: 18 }]}>
        <Icon name="info" size={15} />
        <Text style={{ flex: 1, color: colors.dim, fontSize: 11, lineHeight: 18 }}>
          Meme action is based on coins whose main liquidity pairs with a tokenized stock. Pairing is not backing or
          company endorsement. All figures are drawn from the current snapshot.
          {partial ? ' Totals cover only the coins with data in this snapshot.' : ''}
        </Text>
      </View>
      {/* With no stars yet, the recap is only a hint: it goes below the board, not above it (U-10). */}
      {!stars?.length && <WatchlistRecap stocks={stocks} />}
      <CommunityCard />
    </AppFrame>
  )
}

function LeaderCard({ leader, compact, showOrbit }: { leader: StockEntry; compact: boolean; showOrbit: boolean }) {
  const { stock } = leader
  return (
    <Link href={{ pathname: '/stonks/[slug]', params: { slug: stock.slug } }} asChild>
      <Pressable
        accessibilityRole="link"
        accessibilityLabel={`Explore ${stock.name} pairings`}
        style={StyleSheet.flatten([s.leaderCard, compact && { width: '100%', minHeight: 0, padding: 20 }])}
      >
        {showOrbit && (
          <View style={s.orbit}>
            <OrbitArtwork />
          </View>
        )}
        <View style={[ui.row, { gap: 7 }]}>
          <View style={s.leaderDot} />
          <Text style={s.leaderLabel}>MOST MEME ACTION</Text>
        </View>
        <View style={[ui.row, { gap: 12, marginTop: 20 }]}>
          <AssetLogo asset={stock} size={44} />
          <View>
            <Text style={s.leaderName}>{stock.name}</Text>
            <Text style={s.leaderSymbol}>
              {stock.symbol} · {leader.pairCount} paired {leader.pairCount === 1 ? 'meme' : 'memes'}
            </Text>
          </View>
        </View>
        <View style={{ marginTop: 25, gap: 5 }}>
          <Text style={s.leaderLabel}>PAIRED-MEME VOLUME · 24H</Text>
          <Text style={s.leaderValue}>{amount(leader.volume24h)}</Text>
        </View>
        <View style={[ui.between, { marginTop: 16 }]}>
          <Text style={s.leaderGrowth}>{leaderFootnote(leader)}</Text>
          <View style={s.leaderArrow}>
            <Icon name="arrow" color={colors.lime} size={18} />
          </View>
        </View>
      </Pressable>
    </Link>
  )
}

/**
 * The leader card's last line (U-08): growth when it is known and not a collapse, otherwise the top
 * paired meme, so the biggest element on the screen never ends on a gap or a -95%.
 */
export function leaderFootnote(leader: StockEntry): string {
  const growth = leader.volumeGrowth24h
  if (growth !== null && growth > -50) return `${percent(growth)} vs. previous 24h`
  const top = leader.topMemes[0]
  return top ? `Top meme: ${top.name}` : ''
}

/** Shown when the payload has no stocks: nothing to link to, so nothing is claimed. */
function LeaderEmpty({ compact, phase }: { compact: boolean; phase: 'loading' | 'ready' }) {
  if (phase !== 'ready') {
    return (
      <View style={StyleSheet.flatten([s.leaderCard, compact && { width: '100%', minHeight: 0, padding: 20 }])}>
        <View style={[ui.row, { gap: 7 }]}>
          <View style={s.leaderDot} />
          <Text style={s.leaderLabel}>MOST MEME ACTION</Text>
        </View>
        <View style={{ marginTop: 24, gap: 14 }}>
          <SkeletonBlock width="60%" height={26} radius={8} />
          <SkeletonBlock width="35%" height={12} radius={6} />
          <SkeletonBlock width="75%" height={38} radius={8} />
        </View>
      </View>
    )
  }
  return (
    <View style={StyleSheet.flatten([s.leaderCard, compact && { width: '100%', minHeight: 0, padding: 20 }])}>
      <View style={[ui.row, { gap: 7 }]}>
        <View style={s.leaderDot} />
        <Text style={s.leaderLabel}>MOST MEME ACTION</Text>
      </View>
      <Text style={[s.leaderName, { marginTop: 20 }]}>No stocks yet</Text>
      <Text style={s.leaderSymbol}>No stock has paired memecoins in this snapshot.</Text>
    </View>
  )
}

function StockRow({
  stock,
  rank,
  compact,
  value,
  showTrend,
}: {
  stock: StockEntry
  rank: number
  compact: boolean
  value: number | null
  showTrend: boolean
}) {
  const [hovered, setHovered] = useState(false)
  return (
    <View style={[ui.row, { borderTopWidth: 1, borderTopColor: colors.border }]}>
      <WatchStar id={stockKey(stock.stock.slug)} label={stock.stock.symbol} />
      <Link href={{ pathname: '/stonks/[slug]', params: { slug: stock.stock.slug } }} asChild>
        <Pressable
          accessibilityRole="link"
          accessibilityLabel={`View ${stock.stock.name} paired memecoins`}
          onHoverIn={() => setHovered(true)}
          onHoverOut={() => setHovered(false)}
          style={StyleSheet.flatten([
            s.stockRow,
            { flex: 1, paddingLeft: compact ? 0 : 10, paddingRight: compact ? 12 : 22 },
            hovered && { backgroundColor: '#20271C' },
          ])}
        >
          <Text style={[s.rank, { width: compact ? 25 : 40 }, rank === 1 && { color: colors.lime }]}>
            {String(rank).padStart(2, '0')}
          </Text>
          <View style={[ui.row, { flex: 1, gap: compact ? 10 : 13, minWidth: 0 }]}>
            <AssetLogo asset={stock.stock} size={compact ? 37 : 42} />
            <View style={{ flexShrink: 1, gap: 5 }}>
              <Text numberOfLines={1} style={s.stockName}>
                {stock.stock.name}
              </Text>
              <Text style={s.stockSymbol}>
                {stock.stock.symbol}
                <Text style={{ color: colors.dim, fontFamily: undefined }}>
                  {' '}
                  · {stock.pairCount} {stock.pairCount === 1 ? 'meme' : 'memes'}
                </Text>
              </Text>
            </View>
          </View>
          {!compact && (
            <>
              <View style={[ui.row, { width: 132 }]}>
                {stock.topMemes.slice(0, 3).map((meme, index) => {
                  return (
                    <View
                      key={meme.slug}
                      style={{
                        marginLeft: index ? -7 : 0,
                        borderRadius: 30,
                        borderWidth: 3,
                        borderColor: hovered ? '#20271C' : colors.panel,
                      }}
                    >
                      <AssetLogo asset={meme} size={27} round />
                    </View>
                  )
                })}
                <Text style={{ color: colors.dim, fontSize: 11, marginLeft: 5 }}>
                  +{Math.max(stock.pairCount - 3, 0)}
                </Text>
              </View>
              <View style={[s.dataColumn, { gap: 6 }]}>
                <Text style={s.dataText}>{amount(stock.volume24h)}</Text>
                <Change small value={stock.change24h} />
              </View>
              <Text style={[s.dataText, s.dataColumn]}>{amount(stock.memeMarketCap)}</Text>
              {showTrend && (
                <View style={{ width: 82, marginLeft: 16 }}>
                  {stock.activity7d ? (
                    <Sparkline data={stock.activity7d} positive={isGain(stock.change24h)} height={32} />
                  ) : (
                    <Text style={{ color: colors.dim, fontSize: 11, textAlign: 'right' }}>—</Text>
                  )}
                </View>
              )}
              <View style={{ width: 35, alignItems: 'flex-end' }}>
                <Icon name="chevron" size={15} />
              </View>
            </>
          )}
          {compact && (
            <View style={{ alignItems: 'flex-end', gap: 7, paddingLeft: 8 }}>
              <Text style={s.dataText}>{amount(value)}</Text>
              <Change small value={stock.change24h} />
            </View>
          )}
        </Pressable>
      </Link>
    </View>
  )
}

const s = StyleSheet.create({
  hero: { flexDirection: 'row', alignItems: 'stretch', gap: 50 },
  heroIntro: { flex: 1.2, justifyContent: 'center', gap: 20 },
  eyebrowLine: { width: 22, height: 2, backgroundColor: colors.lime },
  headline: { color: colors.text, fontSize: 54, lineHeight: 59, letterSpacing: -2.5, fontWeight: '700' },
  leaderCard: {
    flex: 1,
    backgroundColor: colors.lime,
    borderRadius: 18,
    padding: 24,
    minHeight: 272,
    overflow: 'hidden',
  },
  orbit: { position: 'absolute', right: -15, top: 25, width: '57%', height: 210, opacity: 0.88 },
  leaderDot: { width: 5, height: 5, borderRadius: 5, backgroundColor: colors.ink },
  leaderLabel: { color: '#4A5C32', fontSize: 11, fontWeight: '700', letterSpacing: 1.4 },
  leaderName: { color: colors.ink, fontSize: 27, fontWeight: '700', letterSpacing: -1 },
  leaderSymbol: { color: '#4A5C32', fontSize: 12, marginTop: 4 },
  leaderValue: { color: colors.ink, fontSize: 39, fontWeight: '600', letterSpacing: -1.5 },
  leaderGrowth: { color: '#405529', fontSize: 12, fontWeight: '500' },
  leaderArrow: {
    backgroundColor: colors.ink,
    borderRadius: 28,
    width: 34,
    height: 34,
    alignItems: 'center',
    justifyContent: 'center',
  },
  summary: {
    marginTop: 35,
    flexDirection: 'row',
    gap: 28,
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderColor: colors.border,
    paddingVertical: 25,
  },
  summaryDivider: { width: 1, backgroundColor: colors.border, marginVertical: 3 },
  count: {
    backgroundColor: colors.raised,
    borderRadius: 6,
    color: colors.muted,
    fontSize: 11,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  board: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 12,
    overflow: 'hidden',
    backgroundColor: colors.panel,
  },
  tableHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 22,
    paddingVertical: 16,
    backgroundColor: '#151914',
  },
  stockRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 22,
    paddingVertical: 19,
  },
  rank: { color: colors.dim, fontSize: 11, fontFamily: mono },
  stockName: { color: colors.text, fontSize: 14, fontWeight: '600' },
  stockSymbol: { color: colors.muted, fontSize: 11, fontFamily: mono },
  dataColumn: { width: 120, textAlign: 'right', alignItems: 'flex-end' },
  dataText: { color: colors.text, fontSize: 12, fontFamily: mono },
})
