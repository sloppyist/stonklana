import { Link, usePathname } from 'expo-router'
import { PropsWithChildren, useState } from 'react'
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { colors, ui } from '@/constants/theme'
import type { DataSource } from '@/features/snapshot/types'
import { PushRecapToggle } from '@/features/push/push-recap-toggle'
import { DEXSCREENER_URL, usedSources } from './data-sources'
import { ExternalLink } from './external-link'
import { Action, BrandMark, Icon, Sheet, SolanaMark } from './ui'
import { useViewportWidth } from './use-viewport-width'

const COINGECKO_API_URL = 'https://www.coingecko.com/en/api?utm_source=stonklana&utm_medium=referral'
const COINGECKO_URL = 'https://www.coingecko.com/en/api'
const GECKOTERMINAL_URL = 'https://www.geckoterminal.com'
const DEXSCREENER_ATTRIBUTION_URL = `${DEXSCREENER_URL}/?utm_source=stonklana&utm_medium=referral`
export const SOCIAL_LINKS = [
  { id: 'x', name: 'X', handle: '@stonklana on X', label: 'Stonklana on X', url: 'https://x.com/stonklana' },
  {
    id: 'reddit',
    name: 'Reddit',
    handle: 'r/stonklana',
    label: 'Stonklana on Reddit',
    url: 'https://www.reddit.com/r/stonklana',
  },
] as const

type AppFrameProps = PropsWithChildren<{
  /** Pull-to-refresh handler supplied by the screen; the frame owns the scroll container. */
  onRefresh?: () => void | Promise<unknown>
  refreshing?: boolean
  /** Suppliers of the data on screen (the snapshot's `sources`); drives the attribution. Unknown = CoinGecko. */
  sources?: readonly DataSource[]
}>

export function AppFrame({ children, onRefresh, refreshing = false, sources }: AppFrameProps) {
  const used = usedSources(sources)
  const width = useViewportWidth()
  const compact = width < 720
  const pathname = usePathname()
  const [showInfo, setShowInfo] = useState(false)
  const tab = pathname === '/stocks' ? 'stocks' : 'stonks'
  const navigation = (
    <View style={[s.tabs, compact && s.mobileTabs]}>
      {(
        [
          { href: '/', label: 'Meme pairs', id: 'stonks', icon: 'chart' },
          { href: '/stocks', label: 'Tokenized stocks', id: 'stocks', icon: 'layers' },
        ] as const
      ).map((item) => (
        <Link key={item.id} href={item.href} asChild>
          <Pressable
            accessibilityRole="link"
            accessibilityLabel={item.label}
            accessibilityState={{ selected: tab === item.id }}
            style={StyleSheet.flatten([s.tab, compact && { flex: 1 }, tab === item.id && s.activeTab])}
          >
            <Icon name={item.icon} size={18} color={tab === item.id ? colors.lime : colors.muted} />
            <Text style={[s.tabText, tab === item.id && { color: colors.lime }]}>{item.label}</Text>
          </Pressable>
        </Link>
      ))}
    </View>
  )
  return (
    <SafeAreaView edges={['top', 'left', 'right']} style={s.root}>
      <View style={s.headerBorder}>
        <View style={[s.header, compact && { height: 76, paddingHorizontal: 20 }]}>
          <Link href="/" asChild>
            <Pressable
              accessibilityRole="link"
              accessibilityLabel="Stonklana home"
              style={StyleSheet.flatten([ui.row, { gap: 8, minHeight: 44 }])}
            >
              <BrandMark size={29} />
              <Text style={s.wordmark}>
                stonklana<Text style={{ color: colors.lime }}>.</Text>
              </Text>
            </Pressable>
          </Link>
          {!compact && navigation}
          <View style={[ui.row, { gap: 14 }]}>
            {/* Shown on phones too: the footer icon sits below every list (UX audit U-12). */}
            <Pressable
              accessibilityLabel="About this data"
              accessibilityRole="button"
              onPress={() => setShowInfo(true)}
              style={s.infoButton}
            >
              <Icon name="info" size={19} />
            </Pressable>
          </View>
        </View>
      </View>
      <ScrollView
        testID="screen-scroll"
        style={{ flex: 1 }}
        contentContainerStyle={[s.content, compact && { paddingHorizontal: 20, paddingTop: 26 }]}
        keyboardShouldPersistTaps="handled"
        refreshControl={
          onRefresh ? (
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => void onRefresh()}
              tintColor={colors.lime}
              colors={[colors.lime]}
              progressBackgroundColor={colors.panel}
            />
          ) : undefined
        }
      >
        {children}
        <View style={[s.footer, compact && { alignItems: 'flex-start' }]}>
          <View style={[ui.row, { gap: 7 }]}>
            <SolanaMark />
            <Text style={s.footerText}>On Solana. In your orbit.</Text>
            <Text style={s.footerText}> · Follow </Text>
            {SOCIAL_LINKS.map((link, i) => (
              <View key={link.id} style={ui.row}>
                {i > 0 && <Text style={s.footerText}> · </Text>}
                <ExternalLink url={link.url} label={link.label} style={s.footerLink}>
                  <Text style={[s.footerText, s.footerLinkText]}>{link.name}</Text>
                </ExternalLink>
              </View>
            ))}
          </View>
          <View style={[ui.row, { gap: 4 }]}>
            <Text style={s.footerText}>Data provided by </Text>
            {used.coingecko && (
              <ExternalLink url={COINGECKO_API_URL} label="CoinGecko" style={s.footerLink}>
                <Text style={[s.footerText, s.footerLinkText]}>CoinGecko</Text>
              </ExternalLink>
            )}
            {used.coingecko && used.dexscreener && <Text style={s.footerText}> and </Text>}
            {used.dexscreener && (
              <ExternalLink url={DEXSCREENER_ATTRIBUTION_URL} label="DEX Screener" style={s.footerLink}>
                <Text style={[s.footerText, s.footerLinkText]}>DEX Screener</Text>
              </ExternalLink>
            )}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="About this data"
              onPress={() => setShowInfo(true)}
              style={s.footerInfo}
            >
              <Icon name="info" size={13} />
            </Pressable>
          </View>
        </View>
      </ScrollView>
      {compact && (
        <SafeAreaView edges={['bottom']} style={s.bottomNav}>
          {navigation}
        </SafeAreaView>
      )}
      {showInfo && (
        <Sheet title="Stocks. Memes. One orbit." kicker="ABOUT THIS DATA" onClose={() => setShowInfo(false)}>
          <View style={{ gap: 8 }}>
            {ABOUT_POINTS.map((point) => (
              <View key={point} style={[ui.row, { gap: 10, alignItems: 'flex-start' }]}>
                <Text style={[ui.body, { color: colors.lime }]}>•</Text>
                <Text style={[ui.body, { flex: 1 }]}>{point}</Text>
              </View>
            ))}
          </View>
          <PushRecapToggle />
          <Text style={[ui.label, { marginTop: 4 }]}>SOURCES AND FRESHNESS</Text>
          <Text style={ui.body}>
            {marketDataSentence(used)} Prices and volumes refresh regularly, and which memecoins pair to which stock is
            re-checked less often.
            {' \u201cAs of\u201d'} shows the age of the oldest source reading behind a screen, not when your device last
            loaded it, and a stale badge appears when a scheduled refresh has been missed. Data can be delayed,
            incomplete or wrong. It is information, not financial advice.
          </Text>
          <Text style={ui.body}>{attributionSentence(used)}</Text>
          <View style={[ui.row, { gap: 10, flexWrap: 'wrap' }]}>
            {used.coingecko && (
              <ExternalLink url={COINGECKO_URL} label="CoinGecko" style={s.aboutLink}>
                <Text style={s.aboutLinkText}>CoinGecko</Text>
              </ExternalLink>
            )}
            {used.coingecko && (
              <ExternalLink url={GECKOTERMINAL_URL} label="GeckoTerminal" style={s.aboutLink}>
                <Text style={s.aboutLinkText}>GeckoTerminal</Text>
              </ExternalLink>
            )}
            {used.dexscreener && (
              <ExternalLink url={DEXSCREENER_ATTRIBUTION_URL} label="DEX Screener" style={s.aboutLink}>
                <Text style={s.aboutLinkText}>DEX Screener</Text>
              </ExternalLink>
            )}
          </View>
          <Text style={[ui.label, { marginTop: 4 }]}>WHAT A PAIRING MEANS</Text>
          <Text style={ui.body}>A liquidity pairing does not imply equity ownership or company endorsement.</Text>
          <Text style={ui.body}>{ownershipSentence(used)}</Text>
          <Text style={ui.body}>Follow Stonklana for updates and to tell us what to build next.</Text>
          <View style={[ui.row, { gap: 10, flexWrap: 'wrap' }]}>
            {SOCIAL_LINKS.map((link) => (
              <ExternalLink key={link.id} url={link.url} label={link.label} style={s.aboutLink}>
                <Text style={s.aboutLinkText}>{link.handle}</Text>
              </ExternalLink>
            ))}
          </View>
          <Action onPress={() => setShowInfo(false)}>Got it</Action>
        </Sheet>
      )}
    </SafeAreaView>
  )
}

type Used = ReturnType<typeof usedSources>

/** Which suppliers the About sheet names follows what the snapshot says was used. */
/** The three views in one line each, ahead of the sources and caveats (UX audit U-12). */
const ABOUT_POINTS = [
  'Stonks ranks stocks by the memecoins trading against their tokens.',
  'Each stock’s page lists the memecoins in its orbit, from their main liquidity pools.',
  'Tokenized stocks shows the stocks themselves as tokens on Solana.',
]

function marketDataSentence({ coingecko, dexscreener }: Used) {
  if (coingecko && dexscreener) {
    return 'Market data is provided by CoinGecko and on-chain pool data by GeckoTerminal, with gaps filled and extra pairs added from DEX Screener.'
  }
  if (dexscreener) return 'Market and on-chain pool data is provided by DEX Screener.'
  return 'Market data is provided by CoinGecko and on-chain pool data by GeckoTerminal.'
}

function attributionSentence({ coingecko, dexscreener }: Used) {
  const parts: string[] = []
  const names: string[] = []
  if (coingecko) {
    parts.push(
      'Powered by CoinGecko API. Market data provided by CoinGecko (coingecko.com/en/api). On-chain data provided by GeckoTerminal (geckoterminal.com).',
    )
    names.push('CoinGecko', 'GeckoTerminal')
  }
  if (dexscreener) {
    parts.push('Pair and price data provided by DEX Screener (dexscreener.com).')
    names.push('DEX Screener')
  }
  parts.push(`Stonklana is independent and is not affiliated with or endorsed by ${names.join(' or ')}.`)
  return parts.join(' ')
}

function ownershipSentence({ coingecko, dexscreener }: Used) {
  if (coingecko && dexscreener) {
    return 'CoinGecko API and its data are the property of CoinGecko, and DEX Screener data is the property of DEX Screener. Use of this app is at your own risk, and neither has any liability for how this information is used.'
  }
  if (dexscreener) {
    return 'DEX Screener data is the property of DEX Screener. Use of this app is at your own risk, and DEX Screener has no liability for how this information is used.'
  }
  return 'CoinGecko API and its data are the property of CoinGecko. Use of this app is at your own risk, and CoinGecko has no liability for how this information is used.'
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  headerBorder: { borderBottomWidth: 1, borderBottomColor: colors.border },
  header: {
    width: '100%',
    maxWidth: 1160,
    alignSelf: 'center',
    paddingHorizontal: 30,
    height: 88,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 18,
  },
  wordmark: { color: colors.text, fontSize: 25, fontWeight: '800', letterSpacing: -1.2 },
  tabs: {
    flexDirection: 'row',
    gap: 7,
    padding: 5,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 12,
    backgroundColor: '#141713',
  },
  tab: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 8,
    minHeight: 42,
    paddingHorizontal: 17,
    borderRadius: 8,
  },
  tabText: { color: colors.muted, fontSize: 12, fontWeight: '600' },
  activeTab: { backgroundColor: colors.limeDark },
  mobileTabs: { borderWidth: 0, backgroundColor: 'transparent', padding: 0, gap: 10 },
  bottomNav: {
    backgroundColor: colors.panel,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 10,
  },
  infoButton: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  content: {
    width: '100%',
    maxWidth: 1160,
    alignSelf: 'center',
    paddingHorizontal: 30,
    paddingTop: 40,
    paddingBottom: 18,
  },
  footer: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    marginTop: 36,
    paddingTop: 18,
  },
  footerText: { color: colors.dim, fontSize: 11 },
  footerLink: { minHeight: 44, justifyContent: 'center' },
  footerLinkText: { color: colors.muted, textDecorationLine: 'underline' },
  aboutLink: {
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: 14,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 8,
  },
  aboutLinkText: { color: colors.lime, fontSize: 12, fontWeight: '600' },
  footerInfo: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
})
