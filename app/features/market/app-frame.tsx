import { Link, usePathname } from 'expo-router'
import { PropsWithChildren, useState } from 'react'
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { colors, ui } from '@/constants/theme'
import type { DataSource } from '@/features/snapshot/types'
import { PushRecapToggle } from '@/features/push/push-recap-toggle'
import { DEXSCREENER_URL, usedSources } from './data-sources'
import { ExternalLink } from './external-link'
import { Action, BrandMark, Icon, RedditMark, Sheet, SolanaMark, XMark } from './ui'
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
          <View style={[ui.row, { gap: 8 }]}>
            {SOCIAL_LINKS.map((link) => (
              <ExternalLink key={link.id} url={link.url} label={link.label} style={s.socialButton}>
                {link.id === 'x' ? <XMark size={16} color={colors.text} /> : <RedditMark size={18} color={colors.text} />}
              </ExternalLink>
            ))}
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
            <Text style={s.footerText}>Where the trenches meet stonks.</Text>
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
            {used.coingecko && <Text style={s.footerText}> and </Text>}
            {used.coingecko && (
              <ExternalLink url={GECKOTERMINAL_URL} label="GeckoTerminal" style={s.footerLink}>
                <Text style={[s.footerText, s.footerLinkText]}>GeckoTerminal</Text>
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
        <Sheet title="Where the trenches meet stonks." kicker="ABOUT THIS DATA" onClose={() => setShowInfo(false)}>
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
            {marketDataSentence(used)} Prices refresh regularly; pairings are re-checked less often.
            {' \u201cAs of\u201d'} is the age of the oldest source reading here — not when your device loaded it. A
            stale badge means a scheduled refresh was missed. Data can be delayed, incomplete or wrong. Information, not
            financial advice.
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
          <Text style={ui.body}>A pairing implies neither ownership nor endorsement.</Text>
          <Text style={ui.body}>{ownershipSentence(used)}</Text>
          <Text style={ui.body}>Follow @stonklana — tell us what to build next.</Text>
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
  'Discover stonks: see which stocks get the most memecoin action.',
  'Each stock’s page lists its paired memecoins.',
  'Tokenized stocks are stocks as tokens on Solana — not the shares themselves.',
]

function marketDataSentence({ coingecko, dexscreener }: Used) {
  if (coingecko && dexscreener) {
    return 'Market data: CoinGecko. On-chain pool data: GeckoTerminal, with gaps filled from DEX Screener.'
  }
  if (dexscreener) return 'Market and pool data: DEX Screener.'
  return 'Market data: CoinGecko. On-chain pool data: GeckoTerminal.'
}

function attributionSentence({ coingecko, dexscreener }: Used) {
  const parts: string[] = []
  const names: string[] = []
  if (coingecko) {
    parts.push(
      'Powered by CoinGecko API — market data from CoinGecko (coingecko.com/en/api); on-chain data from GeckoTerminal (geckoterminal.com).',
    )
    names.push('CoinGecko', 'GeckoTerminal')
  }
  if (dexscreener) {
    parts.push('Pair and price data from DEX Screener (dexscreener.com).')
    names.push('DEX Screener')
  }
  parts.push(`Stonklana is independent and is not affiliated with or endorsed by ${names.join(' or ')}.`)
  return parts.join(' ')
}

function ownershipSentence({ coingecko, dexscreener }: Used) {
  if (coingecko && dexscreener) {
    return 'CoinGecko API and its data are the property of CoinGecko, and DEX Screener data is the property of DEX Screener. Use at your own risk; neither is liable for its use.'
  }
  if (dexscreener) {
    return 'DEX Screener data is the property of DEX Screener. Use at your own risk; DEX Screener is not liable for its use.'
  }
  return 'CoinGecko API and its data are the property of CoinGecko. Use at your own risk; CoinGecko is not liable for its use.'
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
  socialButton: {
    width: 38,
    height: 38,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.panel,
    alignItems: 'center',
    justifyContent: 'center',
  },
  infoButton: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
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
