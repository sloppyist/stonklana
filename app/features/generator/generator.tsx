import { useRef, useState } from 'react'
import {
  ActivityIndicator,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import type Svg from 'react-native-svg'
import { colors, ui } from '@/constants/theme'
import { ExternalLink } from '@/features/market/external-link'
import { useNow } from '@/features/market/snapshot-state'
import { useStonks, useTokenizedStocks } from '@/features/snapshot/hooks'
import type { Envelope, StonkDetailPayload } from '@/features/snapshot/types'
import { capturePng, ImageCard } from './image-card'
import { ShareActions } from './share-actions'
import { MemeCard, memeSize } from './meme-card'
import { imageStats, customStat, type Stat } from './stats'
import { captionLimit, templates, type Template } from './templates'

type Props = {
  detail: Envelope<StonkDetailPayload>
  coinSlug?: string
  onClose: () => void
}

export function Generator({ detail, coinSlug, onClose }: Props) {
  const now = useNow()
  const coin = detail.data.coins.find((row) => row.coin.slug === coinSlug)
  return (
    <Modal animationType="slide" onRequestClose={onClose}>
      <SafeAreaView style={s.frame}>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={s.body}>
          <View style={[ui.between, { gap: 12 }]}>
            <Pressable accessibilityRole="button" onPress={onClose} style={s.close}>
              <Text style={ui.body}>✕ Close</Text>
            </Pressable>
            <Text numberOfLines={1} style={[ui.body, { flexShrink: 1 }]}>
              {coin?.coin.name ?? detail.data.stock.name} · Solana
            </Text>
          </View>
          <Text accessibilityRole="header" style={ui.title}>
            Make a meme
          </Text>
          {coinSlug === undefined ? (
            <StockEditor detail={detail} now={now} />
          ) : (
            <Editor
              asset={coin?.coin.symbol ?? detail.data.stock.symbol}
              stats={imageStats({ detail, coinSlug, now })}
            />
          )}
        </ScrollView>
      </SafeAreaView>
    </Modal>
  )
}

function StockEditor({ detail, now }: Pick<Props, 'detail'> & { now: number | null }) {
  const board = useStonks()
  const wrappers = useTokenizedStocks()
  // The extra boards only add stats. Never block the editor on them, or on their failure.
  const loading = board.isPending || wrappers.isPending
  return (
    <Editor
      asset={detail.data.stock.symbol}
      loadingMore={loading}
      failed={!loading && (board.isError || wrappers.isError)}
      stats={imageStats({ detail, now, board: board.data, wrappers: wrappers.data })}
    />
  )
}

// Future search entry point. No client, requests or suggestions are enabled.
const SHOW_AI_DATA_SEARCH = false
const NO_STAT = '\u0000none'

function Editor({
  stats,
  asset,
  loadingMore = false,
  failed = false,
}: {
  stats: Stat[]
  asset: string
  loadingMore?: boolean
  failed?: boolean
}) {
  const svg = useRef<Svg>(null)
  const [selected, setSelected] = useState<string>()
  const [caption, setCaption] = useState('')
  const [image, setImage] = useState<string>()
  const [loaded, setLoaded] = useState<number | string>()
  const [error, setError] = useState('')
  const [template, setTemplate] = useState<Template>()
  function choose(next?: Template, photo?: string) {
    setTemplate(next)
    setImage(photo)
  }
  const [value, setValue] = useState('')
  const [context, setContext] = useState('')
  const custom = selected === 'Custom'
  const stat = custom ? customStat(asset, value, context) : stats.find((item) => item.label === selected)
  const plain = selected === NO_STAT

  async function pick() {
    setError('')
    try {
      const { launchImageLibraryAsync } = await import('expo-image-picker')
      const result = await launchImageLibraryAsync({ mediaTypes: ['images'], base64: Platform.OS === 'web' })
      if (result.canceled) return
      const asset = result.assets[0]
      if (Platform.OS === 'web') {
        URL.revokeObjectURL(asset.uri)
        if (!asset.base64 || !/^image\/(png|jpeg|webp)$/.test(asset.mimeType ?? ''))
          throw new Error('Unsupported format')
        choose(undefined, `data:${asset.mimeType};base64,${asset.base64}`)
      } else choose(undefined, asset.uri)
    } catch {
      setError('Couldn’t open that photo. Try a JPEG or PNG.')
    }
  }

  function option(name: string, active: boolean, action: () => void) {
    return (
      <Pressable
        key={name}
        accessibilityRole="button"
        accessibilityState={{ selected: active }}
        onPress={action}
        style={[s.option, active && s.active]}
      >
        <Text style={{ fontSize: 13, color: active ? colors.lime : colors.text }}>{name}</Text>
      </Pressable>
    )
  }

  return (
    <>
      <Text style={ui.label}>1 · Template</Text>
      <View style={s.options}>
        {option('Stonklana', !template && image === undefined, () => choose())}
        {templates.map((item) => option(item.name, template === item, () => choose(item)))}
        {option('＋ Upload', typeof image === 'string', pick)}
      </View>
      {error ? (
        <Text accessibilityRole="alert" style={{ color: colors.red }}>
          {error}
        </Text>
      ) : null}
      <Text style={s.note}>Use a photo you have rights to. It stays on this device until shared.</Text>
      <Text style={ui.label}>2 · Pick a stat</Text>
      <View style={s.options}>
        {option('Custom', custom, () => setSelected('Custom'))}
        {SHOW_AI_DATA_SEARCH && (
          <Pressable accessibilityRole="button" disabled style={s.option}>
            <Text style={s.note}>AI data search</Text>
          </Pressable>
        )}
        {stats.map((item) => option(item.label, item === stat, () => setSelected(item.label)))}
        {option('No stat', plain, () => setSelected(NO_STAT))}
      </View>
      {custom && (
        <>
          <TextInput
            accessibilityLabel="Custom stat"
            style={s.input}
            maxLength={40}
            placeholder="Enter your own stat"
            placeholderTextColor={colors.dim}
            value={value}
            onChangeText={setValue}
          />
          <TextInput
            accessibilityLabel="Stat context"
            style={s.input}
            maxLength={44}
            placeholder="Metric and dates (optional)"
            placeholderTextColor={colors.dim}
            value={context}
            onChangeText={setContext}
          />
          <Text style={s.note}>Custom figures are user-generated. Check them before sharing.</Text>
        </>
      )}
      {loadingMore ? (
        <View accessibilityLiveRegion="polite" style={[ui.row, { gap: 10 }]}>
          <ActivityIndicator color={colors.lime} />
          <Text style={s.note}>Loading more figures — you can start without them.</Text>
        </View>
      ) : failed ? (
        <Text style={s.note}>Couldn’t load more figures. Reopen to retry, or make one without a stat.</Text>
      ) : !stats.length ? (
        <Text style={s.note}>No fresh figures for this asset. You can still make one without a stat.</Text>
      ) : null}
      <Text style={ui.label}>3 · Your caption</Text>
      {template && <Text style={s.note}>First line on top; new line for the punchline.</Text>}
      <TextInput
        accessibilityLabel="Your caption"
        style={s.input}
        multiline
        maxLength={captionLimit}
        placeholder="Add a caption"
        placeholderTextColor={colors.dim}
        value={caption}
        onChangeText={setCaption}
      />
      {(stat || plain) && (
        <>
          {template ? (
            <MemeCard ref={svg} stat={stat ?? null} asset={asset} caption={caption} template={template} />
          ) : (
            <ImageCard
              ref={svg}
              stat={stat ?? null}
              asset={asset}
              caption={caption}
              image={image}
              onLoad={() => setLoaded(image)}
            />
          )}
          {stat && stat.label !== 'Custom' && stat.source === 'CoinGecko' && (
            <ExternalLink
              label="Data provided by CoinGecko"
              url="https://www.coingecko.com/en/api?utm_source=stonklana&utm_medium=referral"
              style={s.close}
            >
              <Text style={[s.note, { textDecorationLine: 'underline' }]}>Data provided by CoinGecko</Text>
            </ExternalLink>
          )}
          {stat && stat.source === 'GeckoTerminal' && (
            <ExternalLink
              label="On-chain data provided by GeckoTerminal"
              url="https://www.geckoterminal.com"
              style={s.close}
            >
              <Text style={[s.note, { textDecorationLine: 'underline' }]}>On-chain data provided by GeckoTerminal</Text>
            </ExternalLink>
          )}
          {stat && stat.source === 'DexScreener' && (
            <ExternalLink
              label="Data provided by DEX Screener"
              url="https://dexscreener.com/?utm_source=stonklana&utm_medium=referral"
              style={s.close}
            >
              <Text style={[s.note, { textDecorationLine: 'underline' }]}>Data provided by DEX Screener</Text>
            </ExternalLink>
          )}
          {stat && stat.source === 'CoinGecko + DexScreener' && (
            <View style={[ui.row, { gap: 4, flexWrap: 'wrap', justifyContent: 'center' }]}>
              <Text style={s.note}>Data provided by </Text>
              <ExternalLink
                label="CoinGecko"
                url="https://www.coingecko.com/en/api?utm_source=stonklana&utm_medium=referral"
                style={s.close}
              >
                <Text style={[s.note, { textDecorationLine: 'underline' }]}>CoinGecko</Text>
              </ExternalLink>
              <Text style={s.note}> and </Text>
              <ExternalLink
                label="DEX Screener"
                url="https://dexscreener.com/?utm_source=stonklana&utm_medium=referral"
                style={s.close}
              >
                <Text style={[s.note, { textDecorationLine: 'underline' }]}>DEX Screener</Text>
              </ExternalLink>
            </View>
          )}
          {image === undefined || image === loaded ? (
            <ShareActions capture={() => capturePng(svg.current, template ? memeSize : undefined)} caption={caption} />
          ) : (
            <Text style={ui.body}>Loading image…</Text>
          )}
        </>
      )}
    </>
  )
}

const s = StyleSheet.create({
  frame: { flex: 1, backgroundColor: colors.bg },
  body: { padding: 20, gap: 14, width: '100%', maxWidth: 540, alignSelf: 'center' },
  close: { minHeight: 44, justifyContent: 'center' },
  options: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  option: {
    minHeight: 44,
    paddingHorizontal: 14,
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 10,
    backgroundColor: colors.panel,
  },
  active: { borderColor: colors.lime, backgroundColor: colors.limeDark },
  note: { color: colors.muted, fontSize: 12, lineHeight: 18 },
  input: {
    borderRadius: 12,
    backgroundColor: colors.panel,
    padding: 14,
    color: colors.text,
    fontSize: 16,
    minHeight: 60,
  },
})
