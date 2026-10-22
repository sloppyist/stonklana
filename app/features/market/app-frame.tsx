import { Link, usePathname } from 'expo-router'
import { PropsWithChildren, useState } from 'react'
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { colors, ui } from '@/constants/theme'
import { ExternalLink } from './external-link'
import { Action, BrandMark, Icon, Sheet, SolanaMark } from './ui'
import { useViewportWidth } from './use-viewport-width'

const COINGECKO_API_URL = 'https://www.coingecko.com/en/api?utm_source=stonklana&utm_medium=referral'
const COINGECKO_URL = 'https://www.coingecko.com/en/api'
const GECKOTERMINAL_URL = 'https://www.geckoterminal.com'

type AppFrameProps = PropsWithChildren<{
  /** Pull-to-refresh handler supplied by the screen; the frame owns the scroll container. */
  onRefresh?: () => void | Promise<unknown>
  refreshing?: boolean
}>

export function AppFrame({ children, onRefresh, refreshing = false }: AppFrameProps) {
  const width = useViewportWidth()
  const compact = width < 720
  const pathname = usePathname()
  const [showInfo, setShowInfo] = useState(false)
  const tab = pathname === '/stocks' ? 'stocks' : 'stonks'
  const navigation = (
    <View style={[s.tabs, compact && s.mobileTabs]}>
      {(
        [
          { href: '/', label: 'Stonks', id: 'stonks', icon: 'chart' },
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
            {!compact && (
              <Pressable
                accessibilityLabel="About this data"
                accessibilityRole="button"
                onPress={() => setShowInfo(true)}
                style={s.infoButton}
              >
                <Icon name="info" size={19} />
              </Pressable>
            )}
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
          </View>
          <View style={[ui.row, { gap: 4 }]}>
            <Text style={s.footerText}>Data provided by </Text>
            <ExternalLink url={COINGECKO_API_URL} label="CoinGecko" style={s.footerLink}>
              <Text style={[s.footerText, s.footerLinkText]}>CoinGecko</Text>
            </ExternalLink>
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
          <Text style={ui.body}>
            Stonklana connects three views: stocks ranked by paired-memecoin activity, their main-liquidity pairs, and
            tokenized stocks on Solana.
          </Text>
          <Text style={ui.body}>
            Market data is provided by CoinGecko and on-chain pool data by GeckoTerminal. Prices and volumes refresh about
            every minute; which memecoins pair to which stock is re-checked about every half hour.
            {' \u201cAs of\u201d'} shows the age of the oldest source reading behind a screen, not when your device last
            loaded it, and a stale badge appears after two minutes. Data can be delayed, incomplete or wrong. It is
            information, not financial advice.
          </Text>
          <Text style={ui.body}>
            Powered by CoinGecko API. Market data provided by CoinGecko (coingecko.com/en/api). On-chain data provided
            by GeckoTerminal (geckoterminal.com). Stonklana is independent and is not affiliated with or endorsed by
            CoinGecko or GeckoTerminal.
          </Text>
          <View style={[ui.row, { gap: 10, flexWrap: 'wrap' }]}>
            <ExternalLink url={COINGECKO_URL} label="CoinGecko" style={s.aboutLink}>
              <Text style={s.aboutLinkText}>CoinGecko</Text>
            </ExternalLink>
            <ExternalLink url={GECKOTERMINAL_URL} label="GeckoTerminal" style={s.aboutLink}>
              <Text style={s.aboutLinkText}>GeckoTerminal</Text>
            </ExternalLink>
          </View>
          <Text style={ui.body}>A liquidity pairing does not imply equity ownership or company endorsement.</Text>
          <Text style={ui.body}>
            CoinGecko API and its data are the property of CoinGecko. Use of this app is at your own risk, and CoinGecko
            has no liability for how this information is used.
          </Text>
          <Action onPress={() => setShowInfo(false)}>Got it</Action>
        </Sheet>
      )}
    </SafeAreaView>
  )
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
