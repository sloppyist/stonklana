import { getBase58Decoder, getTransactionDecoder } from '@solana/kit'
import { Base64 } from 'js-base64'
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react'
import type { UseWalletReturn } from '@/features/wallet/wallet-types'
import { toBaseUnits } from './amounts'
import type { SwapConfig } from './config'
import { assessSwap, type Gate } from './honesty'
import { appFeeSummary, type Order, type SwapApi } from './jupiter'
import { initialSwapState, MAX_QUOTE_DRIFT_BPS, outputDriftBps, swapReducer, type SwapState } from './swap-machine'
import { fetchMintDecimals, PAY_TOKENS, type PayToken, type SwapTarget } from './tokens'

export type Side = 'buy' | 'sell'
const QUOTE_DEBOUNCE_MS = 600
const QUOTE_REFRESH_MS = 20_000

/** The taker's own signature from signed wire bytes, so a Solscan link exists even if `/execute` is unclear. */
export function signatureFor(signed: Uint8Array, taker: string): string | null {
  try {
    const sig = getTransactionDecoder().decode(signed).signatures[taker as never]
    return sig ? getBase58Decoder().decode(sig) : null
  } catch {
    return null
  }
}

const message = (error: unknown, fallback: string) =>
  error instanceof Error && error.message ? error.message : fallback

export function useSwap({
  target,
  api,
  config,
  wallet,
}: {
  target: SwapTarget
  api: SwapApi
  config: Pick<SwapConfig, 'feeMode' | 'referralAccount' | 'feeBps'>
  wallet: Pick<UseWalletReturn, 'account' | 'signTransaction'>
}) {
  const [side, setSide] = useState<Side>('buy')
  const [pay, setPay] = useState<PayToken>('SOL')
  const [amountText, setAmountText] = useState('')
  const [state, dispatch] = useReducer(swapReducer, initialSwapState)
  const [ackKey, setAckKey] = useState<string | null>(null)
  const [targetDecimals, setTargetDecimals] = useState<number | null>(null)
  const [decimalsError, setDecimalsError] = useState<string | null>(null)
  const [tick, setTick] = useState(0)
  const phase = useRef<SwapState['phase']>('idle')
  phase.current = state.phase

  useEffect(() => {
    let live = true
    setDecimalsError(null)
    fetchMintDecimals(api.decimals, target.mint).then(
      (d) => live && setTargetDecimals(d),
      (e) => live && setDecimalsError(message(e, 'Could not read this token’s details.')),
    )
    return () => {
      live = false
    }
  }, [api, target.mint])

  const payToken = PAY_TOKENS[pay]
  const inDecimals = side === 'buy' ? payToken.decimals : targetDecimals
  const outDecimals = side === 'buy' ? targetDecimals : payToken.decimals
  const amount = useMemo(
    () => (inDecimals === null ? null : toBaseUnits(amountText, inDecimals)),
    [amountText, inDecimals],
  )
  const inputMint = side === 'buy' ? payToken.mint : target.mint
  const outputMint = side === 'buy' ? target.mint : payToken.mint

  // The inputs of the last quote request: a timer refresh of the same inputs keeps the sheet's notice.
  const quotedInputs = useRef<string | null>(null)
  // Quote-only (no taker) while typing; the transaction is requested once, on the user's confirm press.
  useEffect(() => {
    const p = phase.current
    if (p !== 'idle' && p !== 'quoted' && p !== 'quote-failed' && p !== 'quoting') return
    if (amount === null) {
      dispatch({ type: 'reset' })
      return
    }
    const inputs = `${amount}|${inputMint}|${outputMint}`
    const refresh = quotedInputs.current === inputs
    quotedInputs.current = inputs
    const controller = new AbortController()
    const timer = setTimeout(() => {
      dispatch({ type: 'quote-start', refresh })
      api.order({ inputMint, outputMint, amount }, controller.signal).then(
        (quote) => !controller.signal.aborted && dispatch({ type: 'quote-ok', quote }),
        (e) =>
          !controller.signal.aborted && dispatch({ type: 'quote-fail', message: message(e, 'Could not get a quote.') }),
      )
    }, QUOTE_DEBOUNCE_MS)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [api, amount, inputMint, outputMint, tick])

  useEffect(() => {
    const id = setInterval(() => {
      if (phase.current === 'quoted' || phase.current === 'quote-failed') setTick((t) => t + 1)
    }, QUOTE_REFRESH_MS)
    return () => clearInterval(id)
  }, [])

  const quote: Order | null =
    state.phase === 'quoted' || state.phase === 'building'
      ? state.quote
      : state.phase === 'quoting'
        ? state.previous
        : state.phase === 'signing' || state.phase === 'submitting'
          ? state.order
          : null

  const gate: Gate | null = useMemo(
    () =>
      quote
        ? assessSwap({
            impactPct: quote.priceImpactPct,
            tradeUsd: quote.inUsdValue,
            liquidityUsd: target.liquidityUsd ?? null,
          })
        : null,
    [quote, target.liquidityUsd],
  )
  const gateKey = gate ? gate.reasons.join('|') : ''
  const acknowledged = gate?.level !== 'warn' || ackKey === gateKey
  const appFee = useMemo(
    () => (quote ? appFeeSummary({ ...quote, outputMint }, config) : null),
    [quote, config, outputMint],
  )

  const confirm = useCallback(async () => {
    const taker = wallet.account?.address
    if (state.phase !== 'quoted' || !taker || amount === null || !gate || gate.level === 'block' || !acknowledged)
      return
    const shown = state.quote
    dispatch({ type: 'confirm' })
    let order: Order
    try {
      order = await api.order({ inputMint, outputMint, amount, taker })
    } catch (e) {
      dispatch({ type: 'build-fail', message: message(e, 'Could not prepare the swap.'), quote: shown })
      return
    }
    if (!order.transaction) {
      dispatch({
        type: 'build-fail',
        message: order.errorMessage ?? 'Jupiter could not prepare this swap. Try again.',
        quote: shown,
      })
      return
    }
    const fresh = assessSwap({
      impactPct: order.priceImpactPct,
      tradeUsd: order.inUsdValue,
      liquidityUsd: target.liquidityUsd ?? null,
    })
    if (fresh.level === 'block') {
      dispatch({
        type: 'build-fail',
        message: fresh.reasons[0] ?? 'This swap is blocked.',
        quote: { ...order, transaction: null },
      })
      return
    }
    if (outputDriftBps(shown, order) > MAX_QUOTE_DRIFT_BPS) {
      dispatch({
        type: 'moved',
        quote: { ...order, transaction: null },
        notice: 'The price moved while preparing your swap. Review the new quote and confirm again.',
      })
      return
    }
    dispatch({ type: 'built', order })
    let signed: Uint8Array
    try {
      signed = await wallet.signTransaction(Base64.toUint8Array(order.transaction))
    } catch (e) {
      console.warn('[swap] signing did not complete', e)
      dispatch({ type: 'declined', quote: { ...order, transaction: null } })
      return
    }
    dispatch({ type: 'signed', signature: signatureFor(signed, taker) })
    try {
      const result = await api.execute({
        signedTransaction: Base64.fromUint8Array(signed),
        requestId: order.requestId,
        via: order.landing,
      })
      if (result.ok) dispatch({ type: 'confirmed', signature: result.signature })
      else
        dispatch({
          type: 'failed',
          message: result.message,
          signature: result.signature ?? signatureFor(signed, taker),
          maybeLanded: result.maybeLanded ?? false,
        })
    } catch (e) {
      // The request may have reached Jupiter: never resubmit blindly (double-spend risk).
      dispatch({
        type: 'failed',
        message: message(e, 'Lost connection while submitting.'),
        signature: signatureFor(signed, taker),
        maybeLanded: true,
      })
    }
  }, [acknowledged, amount, api, gate, inputMint, outputMint, state, target.liquidityUsd, wallet])

  const busy = ['building', 'signing', 'submitting'].includes(state.phase)
  return {
    side,
    setSide: (s: Side) => setSide(s),
    pay,
    setPay,
    amountText,
    setAmountText,
    state,
    quote,
    gate,
    appFee,
    acknowledged,
    acknowledge: () => setAckKey(gateKey),
    confirm,
    retry: () => {
      dispatch({ type: 'reset' })
      setTick((t) => t + 1)
    },
    busy,
    inDecimals,
    outDecimals,
    targetDecimals,
    decimalsError,
    amountInvalid: amountText.trim() !== '' && inDecimals !== null && amount === null,
  }
}
