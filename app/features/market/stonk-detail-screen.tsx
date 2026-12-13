import { stockKey, pairKey } from '../../../proxy/shared/watchlist'
import { WatchStar } from './watchlist'
import { Link } from 'expo-router'
import { useMemo, useState } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { isGain, matchesQuery, sortNullsLast } from '@/features/market/numbers'
import { colors, mono, ui, UNAVAILABLE, usd, amount } from '@/constants/theme'
import { Generator } from '@/features/generator/generator'
import { useFlags } from '@/features/snapshot/flags'
import { useStonkDetail } from '@/features/snapshot/hooks'
import { BuyButton } from '@/features/swap/swap-host'
import { mintOf } from '@/features/swap/tokens'
import { SnapshotNotFoundError } from '@/features/snapshot/transport'
import type { AssetRef, StonkDetailPayload } from '@/features/snapshot/types'
import { AppFrame } from './app-frame'
import { DexScreenerLink } from './data-sources'
import { RowActions, ROW_ACTIONS_WIDTH_WIDE } from './row-actions'
import { AssetLogo } from './asset-logo'
import { ExternalLink, linkTarget } from './external-link'
import {
  EmptyState,
  ErrorState,
  Provenance,
  RefreshFailedStrip,
  SkeletonBlock,
  SkeletonRows,
  useSnapshotView,
  type SnapshotView,
} from './snapshot-state'
import { Change, Chips, EmptyResults, Icon, Metric, Pill, SearchField, SolanaMark, Sparkline, TokenMark } from './ui'
import { useViewportWidth } from './use-viewport-width'

type Coin = StonkDetailPayload['coins'][number]

/** Liquidity under which a Buy carries a "Low liquidity" chip, so the risk shows before the tap (U-05). */
export const LOW_LIQUIDITY_USD = 10_000

/** The contract caps `coins` at the top 50 by market cap; the screen never shows more. */
export const MAX_COINS = 50

/** Real rendered row heights (incl. the 1px top border), so skeletons do not reflow into data. */
const MEME_ROW = 82
const MEME_ROW_COMPACT = 118

type PullProps = { onRefresh: () => Promise<void>; refreshing: boolean }

export function StonkDetailScreen({ slug }: { slug: string }) {
  const query = useStonkDetail(slug)
  const { view, pull } = useSnapshotView(query)
  if (view.phase === 'ready') return <StonkDetail key={slug} detail={view.snapshot.data} view={view} pull={pull} />
  if (query.error instanceof SnapshotNotFoundError) return <NotFound />
  return <DetailPlaceholder view={view} pull={pull} />
}

/** Cold load or cold failure: the frame and back-link render; rows are skeletons or an error state. */
function DetailPlaceholder({ view, pull }: { view: SnapshotView<StonkDetailPayload>; pull: PullProps }) {
  const compact = useViewportWidth() < 900
  return (
    <AppFrame {...pull}>
      <BackLink name={null} />
      {view.phase === 'error' ? (
        <ErrorState what="this stock" onRetry={view.retry} retrying={view.retrying} />
      ) : (
        <>
          <View style={[ui.row, { gap: 16 }]}>
            <SkeletonBlock width={compact ? 58 : 68} height={compact ? 58 : 68} radius={compact ? 29 : 34} />
            <View style={{ gap: 12 }}>
              <SkeletonBlock width={compact ? 180 : 260} height={compact ? 30 : 38} radius={8} />
              <SkeletonBlock width={160} height={12} />
            </View>
          </View>
          <View style={[s.overview, compact && { flexDirection: 'column' }]}>
            <View style={[s.chartCard, compact && { padding: 18 }]}>
              <View style={[ui.row, { gap: compact ? 10 : 28 }]}>
                <Metric label="MEME MCAP" value="" loading />
                <Metric label="24H VOLUME" value="" loading />
                <Metric label="LIQUIDITY" value="" loading />
              </View>
            </View>
          </View>
          <View style={[s.table, { marginTop: 32 }]}>
            <SkeletonRows rowHeight={compact ? MEME_ROW_COMPACT : MEME_ROW} compact={compact} />
          </View>
        </>
      )}
    </AppFrame>
  )
}

function BackLink({ name }: { name: string | null }) {
  return (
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
      {name !== null && (
        <>
          <Text style={{ color: colors.dim, fontSize: 12 }}>/</Text>
          <Text style={{ color: colors.text, fontSize: 12 }}>{name}</Text>
        </>
      )}
    </View>
  )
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

function StonkDetail({
  detail,
  view,
  pull,
}: {
  detail: StonkDetailPayload
  view: Extract<SnapshotView<StonkDetailPayload>, { phase: 'ready' }>
  pull: PullProps
}) {
  const { stock } = detail
  const { imageGenerator } = useFlags()
  const [target, setTarget] = useState<{ coinSlug?: string } | null>(null)
  if (!imageGenerator && target) setTarget(null)
  const compact = useViewportWidth() < 900
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState('Market cap')
  const capped = useMemo(() => detail.coins.slice(0, MAX_COINS), [detail.coins])
  const coins = sortNullsLast(capped, (coin) =>
    sort === '24h volume' ? coin.volume24h : sort === 'Liquidity' ? coin.liquidity : coin.marketCap,
  )
  const visible = coins.filter((coin) => matchesQuery(query, coin.coin.name, coin.coin.symbol))
  const hidden = Math.max(detail.totalPaired - capped.length, 0)
  const partial = !view.snapshot.coverage.complete
  // Aggregates with no valid inputs are omitted rather than shown as zero or "Unavailable".
  const totals = (
    [
      ['MEME MCAP', detail.memeMarketCap],
      ['24H VOLUME', detail.volume24h],
      ['LIQUIDITY', detail.liquidity],
    ] as const
  ).filter(([, value]) => value !== null)

  return (
    <AppFrame {...pull} sources={view.snapshot.sources}>
      {view.refreshError !== null && (
        <RefreshFailedStrip
          what={stock.name}
          lastSucceededAt={view.lastSucceededAt}
          asOf={view.snapshot.observedFrom}
          onRetry={view.retry}
          onDismiss={view.dismissStrip}
          retrying={view.retrying}
        />
      )}
      <BackLink name={stock.name} />
      <View style={[ui.between, { gap: 20 }, compact && { flexDirection: 'column', alignItems: 'flex-start' }]}>
        <View style={[ui.row, { gap: 16 }]}>
          <AssetLogo asset={stock} size={compact ? 58 : 68} />
          <View style={{ gap: 8, flex: 1 }}>
            <View style={[ui.row, { gap: 10, flexWrap: 'wrap' }]}>
              <Text accessibilityRole="header" style={[s.title, compact && { fontSize: 36 }]}>
                {stock.name}
              </Text>
              <Pill accent>{stock.symbol}</Pill>
              <WatchStar id={stockKey(stock.slug)} label={stock.symbol} />
            </View>
            <Text style={ui.body}>
              Tokenized price {usd(detail.price)}
              {detail.priceWrapper ? ` · ${detail.priceWrapper.token.symbol} on ${detail.priceWrapper.issuer}` : ''}
            </Text>
          </View>
        </View>
        <View style={[ui.row, { gap: 10, flexWrap: 'wrap' }]}>
          {imageGenerator && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Generate an image for ${stock.name}`}
              style={s.generate}
              onPress={() => setTarget({})}
            >
              <Text style={s.generateLabel}>✦ Generate an image</Text>
            </Pressable>
          )}
          <BuyButton
            label={`Buy ${detail.priceWrapper?.token.symbol ?? ''}`.trim()}
            target={
              detail.priceWrapper
                ? {
                    wrapper: { stockSlug: stock.slug },
                    mint: detail.priceWrapper.mint,
                    symbol: detail.priceWrapper.token.symbol,
                    name: detail.priceWrapper.token.name,
                  }
                : null
            }
          />
          {linkTarget(stock.coingeckoUrl) && (
            <ExternalLink url={stock.coingeckoUrl} label={`View ${stock.name} stock on CoinGecko`} style={s.stockLink}>
              <Text style={{ color: colors.text, fontSize: 12 }}>View stock on CoinGecko</Text>
              <Icon name="external" size={15} color={colors.lime} />
            </ExternalLink>
          )}
        </View>
      </View>
      <View style={[s.overview, compact && { flexDirection: 'column' }]}>
        <View style={[s.chartCard, compact && { padding: 18 }]}>
          {totals.length > 0 && (
            <View style={[ui.row, { gap: compact ? 10 : 28 }]}>
              {totals.map(([label, value]) => (
                <Metric key={label} label={label} value={amount(value)} />
              ))}
            </View>
          )}
          <View style={{ marginTop: totals.length > 0 ? 18 : 0 }}>
            <Provenance snapshot={view.snapshot} />
          </View>
          {/* No history in this snapshot: the block is left out, not shown empty (U-04). */}
          {detail.activity7d && (
            <>
              <View style={[ui.rule, { marginVertical: 22 }]} />
              <View style={ui.between}>
                <Text style={ui.label}>PAIRED-MEME ACTIVITY</Text>
                <Text style={{ color: colors.dim, fontSize: 11 }}>7 DAYS</Text>
              </View>
              <View style={{ marginTop: 10 }}>
                <Sparkline data={detail.activity7d} positive={isGain(detail.change24h)} height={108} fill />
              </View>
              <View style={ui.between}>
                <Text style={{ color: colors.dim, fontSize: 11 }}>7 days ago</Text>
                <Text style={{ color: colors.dim, fontSize: 11 }}>Today</Text>
              </View>
            </>
          )}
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
              <AssetLogo asset={stock} size={42} round />
              <Text style={s.diagramLabel}>{stock.symbol} token</Text>
            </View>
          </View>
          <Text style={{ color: '#B1C39E', fontSize: 12, lineHeight: 20 }}>
            The other side of each memecoin’s main liquidity pool is a tokenized representation of {stock.name}.
          </Text>
          <Text style={{ color: '#A5B397', fontSize: 11, lineHeight: 17, marginTop: 9 }}>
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
              <View style={{ width: ROW_ACTIONS_WIDTH_WIDE - 18 }} />
            </>
          )}
        </View>
        {visible.map((coin) => (
          <View key={coin.coin.slug}>
            <MemeRow
              coin={coin}
              stock={stock}
              compact={compact}
              onGenerate={imageGenerator ? () => setTarget({ coinSlug: coin.coin.slug }) : undefined}
            />
          </View>
        ))}
        {detail.coins.length === 0 ? (
          <EmptyState
            title="No paired memecoins indexed yet"
            body="No memecoin currently pairs its main liquidity with this stock’s token. This is not an error."
          />
        ) : (
          !visible.length && <EmptyResults onReset={() => setQuery('')} />
        )}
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
          Pairings come from main liquidity pools and are not verified listings. Tap a memecoin to open its CoinGecko
          page ↗; “DEX Screener” opens its pool.
          {partial ? ' Totals cover only the coins with data in this snapshot.' : ''}
        </Text>
      </View>
      {imageGenerator && target && (
        <Generator detail={view.snapshot} coinSlug={target.coinSlug} onClose={() => setTarget(null)} />
      )}
    </AppFrame>
  )
}

function MemeRow({
  coin,
  stock,
  compact,
  onGenerate,
}: {
  coin: Coin
  stock: AssetRef
  compact: boolean
  onGenerate?: () => void
}) {
  const [hovered, setHovered] = useState(false)
  const mint = mintOf(coin, coin.coin)
  const lowLiquidity = coin.liquidity !== null && coin.liquidity < LOW_LIQUIDITY_USD
  const actions = (
    <RowActions compact={compact} width={ROW_ACTIONS_WIDTH_WIDE}>
      <DexScreenerLink url={coin.dexscreenerUrl} source={coin.source} name={coin.coin.name} />
      {onGenerate && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Generate an image for ${coin.coin.name}`}
          onPress={onGenerate}
          style={s.generate}
        >
          <Text style={s.generateLabel}>✦ Image</Text>
        </Pressable>
      )}
      {mint && (
        <BuyButton
          secondary
          label="Buy"
          target={{ mint, symbol: coin.coin.symbol, name: coin.coin.name, liquidityUsd: coin.liquidity }}
        />
      )}
    </RowActions>
  )
  return (
    <View style={s.memeWrap}>
      <View style={ui.row}>
        <WatchStar id={pairKey(stock.slug, coin)} label={`${coin.coin.symbol} / ${stock.symbol}`} />
        <View style={{ flex: 1 }}>
          <ExternalLink
            url={coin.coin.coingeckoUrl}
            label={`View ${coin.coin.name} on CoinGecko`}
            onHoverIn={() => setHovered(true)}
            onHoverOut={() => setHovered(false)}
            style={({ pressed }) => [
              s.memeRow,
              { paddingLeft: 0 },
              (hovered || pressed) && { backgroundColor: '#20271C' },
            ]}
          >
            <View style={ui.row}>
              <View style={[ui.row, { flex: 1, gap: compact ? 9 : 13, minWidth: 0 }]}>
                <AssetLogo asset={coin.coin} size={compact ? 35 : 41} round />
                <View style={{ flexShrink: 1, gap: 6 }}>
                  <Text numberOfLines={1} style={s.coinName}>
                    {coin.coin.name}
                  </Text>
                  <View style={[ui.row, { gap: 8, flexWrap: 'wrap' }]}>
                    <Text numberOfLines={1} style={s.pairLabel}>
                      {coin.coin.symbol}
                      <Text style={{ color: colors.lime }}> / {stock.symbol}</Text>
                    </Text>
                    {lowLiquidity && <Text style={s.lowLiquidity}>Low liquidity</Text>}
                  </View>
                </View>
              </View>
              <View style={[s.priceColumn, { alignItems: 'flex-end', gap: 6 }]}>
                <Text style={s.number}>{usd(coin.price)}</Text>
                <Change value={coin.change24h} small />
              </View>
              {!compact && (
                <>
                  <Text style={[s.number, s.column]}>{amount(coin.volume24h)}</Text>
                  <Text style={[s.number, s.column]}>{amount(coin.liquidity)}</Text>
                  <View style={[s.column, { alignItems: 'flex-end', gap: 6 }]}>
                    <Text style={s.number}>{amount(coin.marketCap)}</Text>
                    {coin.holders !== null && (
                      <Text style={{ color: colors.dim, fontSize: 11 }}>{holdersLabel(coin.holders)}</Text>
                    )}
                  </View>
                  <View style={{ width: 32, alignItems: 'flex-end' }}>
                    {linkTarget(coin.coin.coingeckoUrl) && <Icon name="external" size={13} />}
                  </View>
                </>
              )}
            </View>
            {compact && (
              <View style={s.mobileMetrics}>
                <Text style={s.mobileMetricLabel}>
                  MCAP <Text style={s.mobileMetricValue}>{amount(coin.marketCap)}</Text>
                </Text>
                <Text style={s.mobileMetricLabel}>
                  LIQ <Text style={s.mobileMetricValue}>{amount(coin.liquidity)}</Text>
                </Text>
                {coin.holders !== null && <Text style={s.mobileMetricLabel}>{holdersLabel(coin.holders, true)}</Text>}
                {linkTarget(coin.coin.coingeckoUrl) && <Icon name="external" size={12} />}
              </View>
            )}
          </ExternalLink>
        </View>
        {!compact && actions}
      </View>
      {compact && actions}
    </View>
  )
}

function holdersLabel(holders: number, short = false) {
  return short ? `${(holders / 1000).toFixed(1)}K holders` : `${holders.toLocaleString('en-US')} holders`
}

const s = StyleSheet.create({
  generate: {
    minHeight: 44,
    minWidth: 44,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 14,
    backgroundColor: colors.limeDark,
    borderRadius: 8,
  },
  generateLabel: { color: colors.lime, fontSize: 13, fontWeight: '600' },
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
  diagramLabel: { fontSize: 11, color: '#CBDCBD' },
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
  memeWrap: { borderTopWidth: 1, borderTopColor: colors.border },
  memeRow: { paddingVertical: 20, paddingHorizontal: 18 },
  coinName: { color: colors.text, fontSize: 14, fontWeight: '600' },
  pairLabel: { color: colors.muted, fontSize: 11, fontFamily: mono },
  lowLiquidity: {
    color: colors.amber,
    fontSize: 11,
    borderWidth: 1,
    borderColor: '#5B4D22',
    borderRadius: 5,
    paddingHorizontal: 5,
    paddingVertical: 1,
    overflow: 'hidden',
  },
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
  mobileMetricLabel: { color: colors.dim, fontSize: 11 },
  mobileMetricValue: { color: colors.muted, fontFamily: mono, fontSize: 11 },
})
