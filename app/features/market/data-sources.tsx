import { StyleSheet, Text } from 'react-native'
import { colors } from '@/constants/theme'
import type { DataSource, RowSource } from '@/features/snapshot/types'
import { ExternalLink, linkTarget } from './external-link'
import { Icon } from './ui'

export const DEXSCREENER_URL = 'https://dexscreener.com'

/**
 * The suppliers behind what is on screen. A snapshot from an older proxy (no `sources`) or an
 * empty list is CoinGecko, which is all such a proxy used.
 */
export function usedSources(sources: readonly DataSource[] | undefined): { coingecko: boolean; dexscreener: boolean } {
  if (!sources || sources.length === 0) return { coingecko: true, dexscreener: false }
  return { coingecko: sources.includes('coingecko'), dexscreener: sources.includes('dexscreener') }
}

/** Whether a row's figures include DexScreener's. */
export const suppliedByDexScreener = (source: RowSource | undefined) => source === 'dexscreener' || source === 'mixed'

/**
 * "View on DexScreener" for a row that DexScreener supplied (and only then). A sibling of the row,
 * never nested in it, because the row itself may already be a CoinGecko link.
 */
export function DexScreenerLink({
  url,
  source,
  name,
}: {
  url: string | null | undefined
  source: RowSource | undefined
  name: string
}) {
  if (!suppliedByDexScreener(source) || !linkTarget(url)) return null
  return (
    <ExternalLink url={url} label={`View ${name} on DexScreener`} style={s.link}>
      <Text style={s.text}>View on DexScreener</Text>
      <Icon name="external" size={12} />
    </ExternalLink>
  )
}

const s = StyleSheet.create({
  link: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 6,
    paddingHorizontal: 18,
  },
  text: { color: colors.muted, fontSize: 11, textDecorationLine: 'underline' },
})
