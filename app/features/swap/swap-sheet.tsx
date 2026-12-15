import { useMemo, useState } from 'react'
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from 'react-native'
import { colors, mono, ui } from '@/constants/theme'
import { ExternalLink } from '@/features/market/external-link'
import { Action, Sheet } from '@/features/market/ui'
import { useWallet } from '@/features/wallet/use-wallet'
import { isNoWalletError } from '@/features/wallet/wallet-types'
import { formatUnits } from './amounts'
import { swapConfig, type SwapConfig } from './config'
import { createSwapApi, matchFeeLabel, type SwapApi } from './jupiter'
import { matchesWrapper, PAY_TOKENS, type PayToken, type SwapTarget } from './tokens'
import { useSwap } from './use-swap'

const solscan = (signature: string) => `https://solscan.io/tx/${signature}`

/** Install links for a browser with no wallet. Wallets whose own swaps add a fee are left out on purpose. */
export const WALLET_INSTALL_LINKS = [
  { name: 'Backpack', url: 'https://backpack.app/downloads' },
  { name: 'Jupiter Wallet', url: 'https://jup.ag/wallet' },
] as const

/** Resolve the API once per config; `null` when the build has no swap backend. */
export function useSwapApi(config: SwapConfig, override?: SwapApi): SwapApi | null {
  return useMemo(() => (config.baseUrl ? (override ?? createSwapApi(config)) : null), [config, override])
}

type Props = { target: SwapTarget; onClose: () => void; config?: SwapConfig; api?: SwapApi }

export function SwapSheet({ target, onClose, config = swapConfig, api: apiOverride }: Props) {
  const api = useSwapApi(config, apiOverride)
  const title = `Swap ${target.symbol}`
  if (target.wrapper && !matchesWrapper(target))
    return (
      <Sheet title={title} kicker="VERIFY TOKEN" onClose={onClose}>
        <Text style={ui.body}>Token doesn’t match the verified stock mint. Trading unavailable.</Text>
      </Sheet>
    )
  if (!api) {
    return (
      <Sheet title={title} kicker="SWAP VIA JUPITER" onClose={onClose}>
        <Text style={ui.body}>Swaps are not available in this build.</Text>
      </Sheet>
    )
  }
  return <SwapBody key={target.mint} target={target} onClose={onClose} config={config} api={api} />
}

function SwapBody({
  target,
  onClose,
  config,
  api,
}: {
  target: SwapTarget
  onClose: () => void
  config: SwapConfig
  api: SwapApi
}) {
  const wallet = useWallet()
  const swap = useSwap({ target, api, config, wallet })
  const [connectError, setConnectError] = useState<'no-wallet' | 'failed' | null>(null)
  const [showDetails, setShowDetails] = useState(false)
  const { state, quote, gate, appFee } = swap
  const [pendingNotice, setPendingNotice] = useState('')
  const done = state.phase === 'confirmed' || state.phase === 'failed'
  const payToken = PAY_TOKENS[swap.pay]
  const outSymbol = swap.side === 'buy' ? target.symbol : payToken.symbol
  const inSymbol = swap.side === 'buy' ? payToken.symbol : target.symbol

  const footer = (
    <>
      {state.phase === 'quoted' && state.notice && (
        <Text accessibilityRole="alert" style={s.warn}>
          {state.notice}
        </Text>
      )}
      {quote && swap.outDecimals !== null && !done && (
        <View style={ui.between} testID="footer-receive">
          <Text style={s.small}>You receive (est.)</Text>
          <Text style={s.footerValue}>
            {formatUnits(quote.outAmount, swap.outDecimals)} {outSymbol}
          </Text>
        </View>
      )}
      {!done && !wallet.account && (
        <>
          <Action
            onPress={() => {
              setConnectError(null)
              wallet.connect().catch((e: unknown) => {
                // Wallet-library errors are Java/JS exception text; the user gets plain copy, the log gets the cause.
                console.warn('[swap] wallet connect failed', e)
                setConnectError(isNoWalletError(e) ? 'no-wallet' : 'failed')
              })
            }}
          >
            Connect wallet
          </Action>
          {connectError === 'failed' && (
            <Text style={s.error}>Couldn&apos;t connect. Open your wallet app and retry.</Text>
          )}
          {connectError === 'no-wallet' && (
            <View style={s.notice} accessibilityRole="alert">
              <Text style={s.noticeTitle}>No Solana wallet found in this browser</Text>
              <Text style={s.noticeText}>Install one, then reload this page and connect.</Text>
              <View style={[ui.row, { gap: 16, flexWrap: 'wrap' }]}>
                {WALLET_INSTALL_LINKS.map((w) => (
                  <ExternalLink key={w.name} url={w.url} label={`Install ${w.name}`} style={s.link}>
                    <Text style={{ color: colors.lime, fontSize: 13, fontWeight: '600' }}>{w.name} ↗</Text>
                  </ExternalLink>
                ))}
              </View>
            </View>
          )}
          <Text style={s.small}>Quotes work without connecting. Connecting signs nothing.</Text>
        </>
      )}
      {!done && wallet.account && (
        <ConfirmButton
          disabled={!swap.ready || !quote || state.phase !== 'quoted' || gate?.level === 'block' || !swap.acknowledged}
          label={
            state.phase === 'quoted' && quote
              ? `${swap.side === 'buy' ? 'Buy' : 'Sell'} ${target.symbol}`
              : state.phase === 'building'
                ? 'Preparing swap…'
                : state.phase === 'signing'
                  ? 'Review in wallet'
                  : state.phase === 'submitting'
                    ? 'Submitting…'
                    : 'Enter an amount'
          }
          onPress={() => void swap.confirm()}
        />
      )}
      {!done && wallet.account && (
        <View style={s.walletRow}>
          <Text style={s.small}>Wallet {shortAddress(wallet.account.address)}</Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Disconnect wallet"
            accessibilityState={{ disabled: swap.busy }}
            disabled={swap.busy}
            hitSlop={8}
            onPress={() => {
              setConnectError(null)
              wallet.disconnect().catch((e: unknown) => console.warn('[swap] wallet disconnect failed', e))
            }}
          >
            <Text style={[s.small, { color: colors.lime }, swap.busy && { opacity: 0.4 }]}>Disconnect</Text>
          </Pressable>
        </View>
      )}
      {done && !swap.pending && (
        <Action quiet onPress={state.phase === 'failed' ? swap.retry : onClose}>
          {state.phase === 'failed' ? 'Back to quote' : 'Done'}
        </Action>
      )}
    </>
  )

  return (
    <Sheet
      title={`${swap.side === 'buy' ? 'Buy' : 'Sell'} ${target.symbol}`}
      kicker="SWAP VIA JUPITER"
      onClose={swap.busy ? () => {} : onClose}
      footer={footer}
    >
      <Text style={s.small}>{target.name}</Text>
      <Text style={s.small}>
        {matchesWrapper(target) ? 'Verified stock mint' : 'Unverified token. Check the mint before trading.'}
      </Text>
      <Text selectable style={s.small}>
        {target.mint}
      </Text>
      <ExternalLink url={'https://solscan.io/token/' + target.mint} label="Verify token on Solscan">
        <Text style={s.small}>View mint on Solscan ↗</Text>
      </ExternalLink>
      {swap.pending && !swap.busy && (
        <View style={s.notice}>
          <Text style={s.noticeText}>A previous swap is still unverified. Check your wallet before trading again.</Text>
          {!swap.awaitingWallet && (
            <>
              <Link signature={swap.pending} />
              <Action
                onPress={() => {
                  setPendingNotice('Checking…')
                  void swap
                    .resolvePending()
                    .then(() => setPendingNotice('Still waiting for confirmation.'))
                    .catch(() => setPendingNotice('Status unavailable.'))
                }}
              >
                Check status
              </Action>
            </>
          )}
          <Action
            quiet
            onPress={() => void swap.resolvePending(true).catch(() => setPendingNotice('Could not clear this record.'))}
          >
            I checked the outcome in my wallet
          </Action>
          {pendingNotice && <Text style={s.small}>{pendingNotice}</Text>}
        </View>
      )}
      <View style={s.chips}>
        <View style={s.chipGroup}>
          {(['buy', 'sell'] as const).map((side) => (
            <Chip
              key={side}
              label={side === 'buy' ? 'Buy' : 'Sell'}
              on={swap.side === side}
              disabled={swap.busy || done}
              onPress={() => swap.setSide(side)}
            />
          ))}
        </View>
        <View style={s.chipGroup}>
          <Text style={s.chipLabel}>{swap.side === 'buy' ? 'Pay with' : 'Receive in'}</Text>
          {(['SOL', 'USDC'] as PayToken[]).map((token) => (
            <Chip
              key={token}
              label={token}
              on={swap.pay === token}
              disabled={swap.busy || done}
              onPress={() => swap.setPay(token)}
            />
          ))}
        </View>
      </View>
      <Text style={ui.label}>
        {swap.side === 'buy' ? `You pay (${payToken.symbol})` : `You sell (${target.symbol})`}
      </Text>
      <TextInput
        accessibilityLabel="Amount"
        value={swap.amountText}
        onChangeText={swap.setAmountText}
        editable={!swap.busy && !done}
        keyboardType="decimal-pad"
        placeholder="0.0"
        placeholderTextColor={colors.dim}
        style={s.input}
      />
      {swap.decimalsError && <Text style={s.error}>{swap.decimalsError}</Text>}
      {swap.amountInvalid && (
        <Text style={s.error}>Enter an amount with at most {swap.inDecimals} decimal places.</Text>
      )}

      {state.phase === 'quoting' && !quote && (
        <View style={[ui.row, { gap: 8 }]}>
          <ActivityIndicator color={colors.lime} />
          <Text style={s.small}>Getting a live quote…</Text>
        </View>
      )}
      {state.phase === 'quote-failed' && <Text style={s.error}>{state.message}</Text>}

      {quote && swap.outDecimals !== null && swap.inDecimals !== null && !done && (
        <View style={s.card} accessibilityLabel="Swap quote">
          <Row label="You pay" value={`${formatUnits(quote.inAmount, swap.inDecimals)} ${inSymbol}`} />
          <Row
            label="You receive (est.)"
            value={`${formatUnits(quote.outAmount, swap.outDecimals)} ${outSymbol}`}
            strong
          />
          <Row
            label="Price impact"
            value={quote.priceImpactPct === null ? 'Unavailable' : `${Math.abs(quote.priceImpactPct).toFixed(2)}%`}
            tone={gate?.level === 'block' ? 'bad' : gate?.level === 'warn' ? 'warn' : undefined}
          />
          <FeeRows
            quote={quote}
            appFee={appFee}
            outSymbol={outSymbol}
            outDecimals={swap.outDecimals}
            configured={config.feeMode === 'referral' && !!config.referralAccount}
            matchFee={config.feeMode === 'match' ? matchFeeLabel(quote.route) : null}
          />
          {config.feeMode === 'match' && (
            <Text style={s.small} testID="no-markup">
              No markup: you get at least Jupiter’s own quote.
            </Text>
          )}
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded: showDetails }}
            onPress={() => setShowDetails((v) => !v)}
            style={s.detailsToggle}
          >
            <Text style={[s.small, { color: colors.lime }]}>{showDetails ? 'Hide details' : 'Details'}</Text>
          </Pressable>
          {showDetails && (
            <>
              <Row
                label="Minimum after slippage"
                value={`${formatUnits(quote.minOutAmount, swap.outDecimals)} ${outSymbol}`}
              />
              <Row
                label="Route"
                value={quote.routeLabels.length ? quote.routeLabels.join(' → ') : (quote.router ?? 'Unavailable')}
              />
              <Row
                label="Slippage"
                value={quote.slippageBps ? `${(quote.slippageBps / 100).toFixed(2)}%` : 'Automatic'}
              />
            </>
          )}
          <Text style={s.small} testID="network-costs">
            Your wallet shows the network fee before signing. A one-time token-account deposit may apply for each new
            account, including USDC on a multi-hop route.
          </Text>
        </View>
      )}

      {gate && gate.level !== 'ok' && !done && (
        <View style={[s.notice, gate.level === 'block' ? s.noticeBad : s.noticeWarn]} accessibilityRole="alert">
          <Text style={s.noticeTitle}>{gate.level === 'block' ? 'Swap blocked' : 'Check this before you swap'}</Text>
          {gate.reasons.map((reason) => (
            <Text key={reason} style={s.noticeText}>
              {reason}
            </Text>
          ))}
          {gate.level === 'warn' && (
            <Pressable
              accessibilityRole="checkbox"
              accessibilityState={{ checked: swap.acknowledged }}
              onPress={swap.acknowledge}
              style={s.ack}
            >
              <Text style={s.noticeText}>{swap.acknowledged ? '☑' : '☐'} I understand — continue anyway</Text>
            </Pressable>
          )}
        </View>
      )}

      {state.phase === 'building' && <Progress text="Preparing your swap…" />}
      {state.phase === 'signing' && (
        <Progress text="Waiting for your wallet to sign. Nothing is sent until you approve." />
      )}
      {state.phase === 'submitting' && (
        <Progress
          text="Pending: submitted, waiting for confirmation."
          link={state.signature ? solscan(state.signature) : null}
        />
      )}
      {state.phase === 'confirmed' && (
        <View style={s.notice} accessibilityRole="alert">
          <Text style={[s.noticeTitle, { color: colors.green }]}>Swap confirmed</Text>
          <Link signature={state.signature} />
        </View>
      )}
      {state.phase === 'failed' && (
        <View style={[s.notice, s.noticeBad]} accessibilityRole="alert">
          <Text style={s.noticeTitle}>{state.maybeLanded ? 'Outcome unknown' : 'Swap failed'}</Text>
          <Text style={s.noticeText}>{state.message}</Text>
          {state.maybeLanded && (
            <Text style={s.noticeText}>
              This swap may still have gone through. Check your wallet or the transaction link before trying again.
            </Text>
          )}
          {!swap.pending && state.signature && <Link signature={state.signature} />}
        </View>
      )}

      <Text style={s.fine}>
        Your wallet signs; Stonklana never holds funds or keys. Powered by Jupiter. Not investment advice — memecoins
        and tokenized assets can lose all value.
      </Text>
    </Sheet>
  )
}

function FeeRows({
  quote,
  appFee,
  outSymbol,
  outDecimals,
  configured,
  matchFee,
}: {
  quote: { feeBps: number | null }
  appFee: { applied: boolean; bps: number; amountOut: bigint | null; exact: boolean } | null
  outSymbol: string
  outDecimals: number
  configured: boolean
  matchFee: string | null
}) {
  if (matchFee !== null) return <Row label="Fee" value={matchFee} />
  if (!configured || !appFee) {
    return <Row label="Stonklana fee" value="None" />
  }
  if (!appFee.applied) return <Row label="Stonklana fee" value="Not charged on this swap" />
  const amount =
    appFee.amountOut === null
      ? ''
      : ` (${appFee.exact ? '' : '≈ '}${formatUnits(appFee.amountOut, outDecimals)} ${outSymbol})`
  return (
    <>
      <Row label="Stonklana fee" value={`${appFee.bps} bps · ${(appFee.bps / 100).toFixed(2)}%${amount}`} />
      {quote.feeBps !== null && <Row label="Total fees in this quote" value={`${quote.feeBps} bps`} />}
    </>
  )
}

function Link({ signature }: { signature: string }) {
  return (
    <ExternalLink url={solscan(signature)} label="View transaction on Solscan" style={s.link}>
      <Text style={{ color: colors.lime, fontSize: 12 }}>View on Solscan</Text>
    </ExternalLink>
  )
}

function Progress({ text, link }: { text: string; link?: string | null }) {
  return (
    <View style={[ui.row, { gap: 8, flexWrap: 'wrap' }]} accessibilityLiveRegion="polite">
      <ActivityIndicator color={colors.lime} />
      <Text style={[s.small, { flex: 1 }]}>{text}</Text>
      {link && (
        <ExternalLink url={link} label="View transaction on Solscan" style={s.link}>
          <Text style={{ color: colors.lime, fontSize: 12 }}>View on Solscan</Text>
        </ExternalLink>
      )}
    </View>
  )
}

const shortAddress = (address: string) => `${address.slice(0, 4)}…${address.slice(-4)}`

function ConfirmButton({ label, disabled, onPress }: { label: string; disabled: boolean; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={[s.confirm, disabled && { opacity: 0.4 }]}
    >
      <Text style={{ color: colors.ink, fontWeight: '700', fontSize: 14 }}>{label}</Text>
    </Pressable>
  )
}

function Chip({
  label,
  on,
  disabled,
  onPress,
}: {
  label: string
  on: boolean
  disabled: boolean
  onPress: () => void
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: on, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={[s.chip, on && { backgroundColor: colors.lime }]}
    >
      <Text style={{ color: on ? colors.ink : colors.text, fontSize: 12, fontWeight: '600' }}>{label}</Text>
    </Pressable>
  )
}

function Row({
  label,
  value,
  strong,
  tone,
}: {
  label: string
  value: string
  strong?: boolean
  tone?: 'warn' | 'bad'
}) {
  const color = tone === 'bad' ? colors.red : tone === 'warn' ? colors.amber : colors.text
  return (
    <View style={[ui.between, { gap: 12, alignItems: 'flex-start' }]}>
      <Text style={s.small}>{label}</Text>
      <Text
        style={{
          color,
          fontFamily: mono,
          fontSize: strong ? 14 : 12,
          fontWeight: strong ? '700' : '400',
          flexShrink: 1,
          textAlign: 'right',
        }}
      >
        {value}
      </Text>
    </View>
  )
}

const s = StyleSheet.create({
  small: { color: colors.muted, fontSize: 12, lineHeight: 18 },
  walletRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  fine: { color: colors.muted, fontSize: 11, lineHeight: 16, marginTop: 6 },
  footerValue: { color: colors.text, fontFamily: mono, fontSize: 14, fontWeight: '700' },
  chipGroup: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  chipLabel: { color: colors.muted, fontSize: 11, fontWeight: '600', letterSpacing: 1, textTransform: 'uppercase' },
  detailsToggle: { minHeight: 36, justifyContent: 'center', alignSelf: 'flex-start' },
  error: { color: colors.red, fontSize: 12 },
  warn: { color: colors.amber, fontSize: 12 },
  chips: { flexDirection: 'row', alignItems: 'center', columnGap: 22, rowGap: 10, flexWrap: 'wrap' },
  chip: {
    minHeight: 36,
    paddingHorizontal: 14,
    justifyContent: 'center',
    borderRadius: 18,
    backgroundColor: colors.raised,
  },
  input: {
    minHeight: 48,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 8,
    paddingHorizontal: 14,
    color: colors.text,
    fontFamily: mono,
    fontSize: 18,
    backgroundColor: colors.panel,
  },
  card: {
    gap: 10,
    padding: 14,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 10,
    backgroundColor: colors.panel,
  },
  notice: { gap: 6, padding: 14, borderWidth: 1, borderColor: colors.border, borderRadius: 10 },
  noticeWarn: { borderColor: colors.amber },
  noticeBad: { borderColor: colors.red },
  noticeTitle: { color: colors.text, fontWeight: '700', fontSize: 13 },
  noticeText: { color: colors.muted, fontSize: 12, lineHeight: 18 },
  ack: { minHeight: 44, justifyContent: 'center' },
  link: { minHeight: 44, justifyContent: 'center' },
  confirm: {
    minHeight: 48,
    borderRadius: 10,
    backgroundColor: colors.lime,
    alignItems: 'center',
    justifyContent: 'center',
  },
})
