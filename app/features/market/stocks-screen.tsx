import { tokenKey } from '../../../proxy/shared/watchlist'
import { WatchStar } from './watchlist'
import { useMemo, useState } from 'react'
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import { isGain, matchesQuery, sortNullsLast } from '@/features/market/numbers'
import { colors, mono, percent, ui, UNAVAILABLE, usd, amount } from '@/constants/theme'
import { useTokenizedStocks } from '@/features/snapshot/hooks'
import { BUY_ROW_HEIGHT, BuyButton } from '@/features/swap/swap-host'
import type { TokenizedStock } from '@/features/snapshot/types'
import { AppFrame } from './app-frame'
import { DexScreenerLink } from './data-sources'
import { RowActions, ROW_ACTIONS_WIDTH } from './row-actions'
import { AssetLogo } from './asset-logo'
import { ExternalLink, linkTarget } from './external-link'
import { EmptyState, ErrorState, Provenance, RefreshFailedStrip, SkeletonRows, useSnapshotView } from './snapshot-state'
import { distinctIssuers, premiumPercent, selectHighlights, sessionLabels } from './tokenized-stocks'
import { Change, Chips, EmptyResults, Icon, Metric, SearchField, Sheet, SolanaMark, Sparkline } from './ui'
import { useViewportWidth } from './use-viewport-width'

/** Real rendered row heights (incl. the 1px top border), so skeletons do not reflow into data. */
// Compact rows carry an actions line when swaps are configured (BUY_ROW_HEIGHT is 0 otherwise);
// wide rows hold their actions in a trailing column.
const TOKEN_ROW = 79
const TOKEN_ROW_COMPACT = 103 + BUY_ROW_HEIGHT

/** Solana-scoped total; states how many wrappers contributed when the volume source is incomplete. */
function volumeNote(coverage: { tokensWithData: number; tokensTotal: number } | undefined) {
  const base = 'Solana pools'
  if (coverage && coverage.tokensWithData < coverage.tokensTotal) {
    return `${base} · ${coverage.tokensWithData} of ${coverage.tokensTotal} tokens`
  }
  return base
}

export function StocksScreen() {
  const compact = useViewportWidth() < 900
  const [query, setQuery] = useState('')
  const [issuer, setIssuer] = useState('All issuers')
  const [sort, setSort] = useState('Market cap')
  const [showSort, setShowSort] = useState(false)
  const { view, pull } = useSnapshotView(useTokenizedStocks())
  const snapshot = view.phase === 'ready' ? view.snapshot : undefined
  const loading = view.phase === 'loading'
  const payload = snapshot?.data
  const partial = snapshot ? !snapshot.coverage.complete : false
  const tokens = payload?.tokens
  const all = useMemo(() => tokens ?? [], [tokens])
  const issuers = useMemo(() => distinctIssuers(all), [all])
  // A refreshed payload may drop the issuer being filtered on; fall back rather than show nothing.
  const activeIssuer = issuers.includes(issuer) ? issuer : 'All issuers'
  const ranked = sortNullsLast(all, (token) =>
    sort === '24h change' ? token.change24h : sort === '24h volume' ? token.volume24h : token.marketCap,
  )
  const visible = ranked.filter(
    (token) =>
      (activeIssuer === 'All issuers' || token.issuer === activeIssuer) &&
      matchesQuery(query, token.token.name, token.token.symbol),
  )
  // No equity reference feed in this snapshot: hide premium / discount instead of "Unavailable" on every row (U-04).
  const hasDeviation = all.some((token) => premiumPercent(token) !== null)
  const { spotlight, mover } = selectHighlights(all)
  const highlights = (
    <>
      {spotlight && <Spotlight token={spotlight} label="IN THE SPOTLIGHT" compact={compact} />}
      {mover && <Spotlight token={mover} label="TOP MOVER · 24H" compact={compact} mover />}
    </>
  )

  // Cold error (§8.1): the error replaces the page content; the frame chrome stays navigable.
  if (view.phase === 'error') {
    return (
      <AppFrame {...pull}>
        <ErrorState what="the tokenized stocks" onRetry={view.retry} retrying={view.retrying} />
      </AppFrame>
    )
  }

  return (
    <AppFrame {...pull} sources={snapshot?.sources}>
      {view.phase === 'ready' && view.refreshError !== null && (
        <RefreshFailedStrip
          what="the tokenized stocks"
          lastSucceededAt={view.lastSucceededAt}
          asOf={view.snapshot.observedFrom}
          onRetry={view.retry}
          onDismiss={view.dismissStrip}
          retrying={view.retrying}
        />
      )}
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
        {(loading || payload?.totals.marketCap != null) && (
          <View style={compact ? { width: '43%' } : { flex: 1 }}>
            <Metric
              label="MARKET CAP · ALL CHAINS"
              value={amount(payload?.totals.marketCap)}
              note="All chains"
              loading={loading}
            />
          </View>
        )}
        {(loading || payload?.totals.volume24h != null) && (
          <View style={compact ? { width: '43%' } : { flex: 1 }}>
            <Metric
              label="24H VOLUME"
              value={amount(payload?.totals.volume24h)}
              note={volumeNote(payload?.totals.volumeCoverage)}
              loading={loading}
            />
          </View>
        )}
        <View style={compact ? { width: '43%' } : { flex: 0.8 }}>
          <Metric
            label="STOCK TOKENS"
            value={count(payload && all.length)}
            note="Tracked on Solana"
            loading={loading}
          />
        </View>
        <View style={compact ? { width: '43%' } : { flex: 0.7 }}>
          <Metric
            label="ISSUERS"
            value={count(payload && issuers.length)}
            note={issuers.join(' & ')}
            loading={loading}
          />
        </View>
      </View>
      {snapshot && (
        <View style={{ marginTop: 14 }}>
          <Provenance snapshot={snapshot} />
        </View>
      )}
      {!spotlight && !mover ? null : compact ? (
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
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text accessibilityRole="header" style={ui.title}>
            The stock collection
          </Text>
          <Text style={[ui.body, { fontSize: 11, marginTop: 4 }]}>
            Tokenized stocks are tokens on Solana made to track a real stock&apos;s price, not the shares themselves.
            These are token prices, not underlying share prices.
            {hasDeviation && ' Premium / discount compares the Solana token price with the equity reference price.'}
          </Text>
        </View>
        {!compact && (
          <View style={{ width: 250, flexShrink: 0 }}>
            <SearchField value={query} onChangeText={setQuery} placeholder="Search stocks or symbols" />
          </View>
        )}
      </View>
      {compact && (
        <View style={{ marginBottom: 12 }}>
          <SearchField value={query} onChangeText={setQuery} placeholder="Search stocks or symbols" />
        </View>
      )}
      {/* No wrap: a wrapped sort control overflows the row's measured height on Android and ends up under the table. */}
      <View style={[ui.between, { gap: 8, marginBottom: 14 }]}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Chips options={['All issuers', ...issuers]} value={activeIssuer} onChange={setIssuer} />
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
        {payload && all.length === 0 ? (
          <EmptyState
            title="No tokenized stocks yet"
            body="No tokenized stocks are listed in the current snapshot. This is not an error — check back soon."
          />
        ) : (
          <>
            <View style={s.tableHeader}>
              <Text style={[ui.label, { flex: 1 }]}>ASSET / ISSUER</Text>
              <Text style={[ui.label, s.priceColumn]}>TOKEN PRICE</Text>
              {!compact && (
                <>
                  <Text style={[ui.label, s.column]}>24H VOLUME</Text>
                  <Text style={[ui.label, s.column]}>MCAP · ALL CHAINS</Text>
                  {hasDeviation && <Text style={[ui.label, s.deviationColumn]}>PREMIUM / DISCOUNT</Text>}
                  <Text style={[ui.label, { width: 120, textAlign: 'right' }]}>LAST 7 DAYS</Text>
                  <View style={{ width: 34 }} />
                  <View style={{ width: ROW_ACTIONS_WIDTH - 18 }} />
                </>
              )}
            </View>
            {visible.map((token) => (
              <View key={token.mint}>
                <TokenRow token={token} compact={compact} showDeviation={hasDeviation} />
              </View>
            ))}
            {loading && <SkeletonRows rowHeight={compact ? TOKEN_ROW_COMPACT : TOKEN_ROW} compact={compact} />}
            {payload && !visible.length && (
              <EmptyResults
                onReset={() => {
                  setQuery('')
                  setIssuer('All issuers')
                }}
              />
            )}
          </>
        )}
      </View>
      <View style={[ui.row, { gap: 8, marginTop: 17, alignItems: 'flex-start' }]}>
        <Icon name="external" size={14} />
        <Text style={{ color: colors.dim, fontSize: 11, lineHeight: 18, flex: 1 }}>
          Rows with a CoinGecko page link out to it. Tokenized assets carry issuer-specific rights and risks; they are
          not the underlying shares.{partial ? ' Totals cover only the tokens with data in this snapshot.' : ''}
        </Text>
      </View>
      {showSort && (
        <Sheet kicker="SORT" title="Sort tokenized stocks" onClose={() => setShowSort(false)}>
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
  compact,
  mover = false,
}: {
  token: TokenizedStock
  label: string
  compact: boolean
  mover?: boolean
}) {
  return (
    <ExternalLink
      url={token.token.coingeckoUrl}
      label={`View ${token.token.name} on CoinGecko`}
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
          <Text style={[ui.label, { color: colors.lime }]}>{label}</Text>
        </View>
        {linkTarget(token.token.coingeckoUrl) && <Icon name="external" size={14} />}
      </View>
      <View style={[ui.row, { marginTop: 20, gap: 10 }]}>
        <AssetLogo asset={token.token} size={34} />
        <View>
          <Text style={s.tokenName}>{token.token.name}</Text>
          <Text style={[s.symbol, { marginTop: 4 }]}>{token.token.symbol}</Text>
        </View>
      </View>
      <View style={[ui.between, { marginTop: 17, gap: 20 }]}>
        <View style={{ gap: 7 }}>
          <Text style={s.spotPrice}>{usd(token.price)}</Text>
          <Change value={token.change24h} />
        </View>
        <View style={{ width: compact ? 110 : 150 }}>
          <Sparkline data={token.sparkline7d} fill height={58} />
        </View>
      </View>
    </ExternalLink>
  )
}

function TokenRow({
  token,
  compact,
  showDeviation,
}: {
  token: TokenizedStock
  compact: boolean
  showDeviation: boolean
}) {
  const [hovered, setHovered] = useState(false)
  const actions = (
    <RowActions compact={compact}>
      <DexScreenerLink
        url={token.dexscreenerUrl}
        source={token.source}
        name={`${token.token.name} ${token.token.symbol}`}
      />
      <BuyButton
        secondary
        label="Buy"
        target={{
          wrapper: { issuer: token.issuer },
          mint: token.mint,
          symbol: token.token.symbol,
          name: token.token.name,
        }}
      />
    </RowActions>
  )
  return (
    <View style={s.tokenWrap}>
      <View style={ui.row}>
        <WatchStar id={tokenKey(token.mint)} label={token.token.symbol} />
        <View style={{ flex: 1 }}>
          <ExternalLink
            url={token.token.coingeckoUrl}
            label={`View ${token.token.name} ${token.token.symbol} on CoinGecko`}
            onHoverIn={() => setHovered(true)}
            onHoverOut={() => setHovered(false)}
            style={({ pressed }) => [
              s.tokenRow,
              { paddingLeft: 0 },
              (hovered || pressed) && { backgroundColor: '#20271C' },
            ]}
          >
            <View style={[ui.row, { flex: 1, gap: compact ? 10 : 14, minWidth: 0 }]}>
              <AssetLogo asset={token.token} size={compact ? 36 : 42} />
              <View style={{ gap: 5, flexShrink: 1 }}>
                <Text numberOfLines={1} style={s.tokenName}>
                  {token.token.name}
                </Text>
                <View style={[ui.row, { gap: 7, flexWrap: 'wrap' }]}>
                  <Text style={s.symbol}>{token.token.symbol}</Text>
                  <Text style={s.issuer}>{token.issuer}</Text>
                </View>
              </View>
            </View>
            <View style={[s.priceColumn, { alignItems: 'flex-end', gap: 6 }]}>
              <Text style={s.number}>{usd(token.price)}</Text>
              <Change value={token.change24h} small />
              {compact && showDeviation && <Deviation token={token} align="flex-end" />}
            </View>
            {!compact && (
              <>
                <Text style={[s.number, s.column]}>{amount(token.volume24h)}</Text>
                <Text style={[s.number, s.column]}>{amount(token.marketCap)}</Text>
                {showDeviation && (
                  <View style={s.deviationColumn}>
                    <Deviation token={token} align="flex-end" />
                  </View>
                )}
                <View style={{ width: 100, marginLeft: 20 }}>
                  <Sparkline data={token.sparkline7d} positive={isGain(token.change24h)} height={33} />
                </View>
                <View style={{ width: 34, alignItems: 'flex-end' }}>
                  {linkTarget(token.token.coingeckoUrl) && <Icon name="external" size={13} />}
                </View>
              </>
            )}
          </ExternalLink>
        </View>
        {!compact && actions}
      </View>
      {compact && actions}
    </View>
  )
}

/** Zero-padded count, as the header has always shown it; unavailable until a payload arrives. */
function count(value: number | undefined) {
  return value === undefined ? UNAVAILABLE : String(value).padStart(2, '0')
}

/**
 * Premium (+) / discount (-) of the Solana wrapper price against the equity reference price, with
 * the market session beside it. Deliberately neutral-coloured (it is not a gain) and never a price.
 */
function Deviation({ token, align }: { token: TokenizedStock; align: 'flex-end' | 'flex-start' }) {
  const deviation = premiumPercent(token)
  return (
    <View
      accessible
      accessibilityLabel={
        deviation === null
          ? `Premium or discount to equity price unavailable. ${sessionLabels[token.marketSession]}`
          : `${deviation >= 0 ? 'Premium' : 'Discount'} to equity price ${percent(deviation)}. ${sessionLabels[token.marketSession]}`
      }
      style={{ alignItems: align, gap: 3 }}
    >
      <Text style={[s.number, deviation === null && { color: colors.dim }]}>
        {deviation === null ? UNAVAILABLE : percent(deviation)}
      </Text>
      <Text style={{ color: colors.dim, fontSize: 11 }}>{sessionLabels[token.marketSession]}</Text>
    </View>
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
  networkLabel: { color: colors.muted, fontSize: 11, letterSpacing: 1 },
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
  tokenWrap: { borderTopWidth: 1, borderTopColor: colors.border },
  tokenRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 18,
    paddingVertical: 18,
  },
  tokenName: { color: colors.text, fontSize: 14, fontWeight: '600' },
  symbol: { color: colors.muted, fontSize: 11, fontFamily: mono },
  issuer: {
    fontSize: 11,
    color: colors.muted,
    backgroundColor: colors.raised,
    borderRadius: 3,
    paddingHorizontal: 5,
    paddingVertical: 2,
  },
  number: { color: colors.text, fontFamily: mono, fontSize: 12 },
  column: { width: 130, textAlign: 'right' },
  priceColumn: { width: 108, textAlign: 'right' },
  deviationColumn: { width: 170, alignItems: 'flex-end', textAlign: 'right' },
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
