import { checkReceipt, swapDigest } from './wallet-receipt'
import { getBase58Decoder } from '@solana/kit'
import { via } from './intermediates'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { verifiedSignature, verifySwap, VerificationError } from './verify'
import { Base64 } from 'js-base64'
import { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react'
import type { UseWalletReturn } from '@/features/wallet/wallet-types'
import { toBaseUnits } from './amounts'
import type { SwapConfig } from './config'
import { assessSwap, type Gate } from './honesty'
import { appFeeSummary, type Order, type SwapApi } from './jupiter'
import {
  GASLESS_MOVED_NOTICE,
  initialSwapState,
  lowFundsMessage,
  MAX_QUOTE_DRIFT_BPS,
  outputDriftBps,
  swapReducer,
  type SwapState,
} from './swap-machine'
import { fetchMintDecimals, PAY_TOKENS, type PayToken, type SwapTarget } from './tokens'

export type Side = 'buy' | 'sell'
const QUOTE_DEBOUNCE_MS = 600
const QUOTE_REFRESH_MS = 20_000

const awaitingWallet = 'awaiting-wallet-result'
const pendingKey = (taker: string) => 'stonklana.pending.' + taker
const matches = (o: Order, input: string, output: string, amount: bigint | null) =>
  o.inputMint === input && o.outputMint === output && o.inAmount === amount
const warningKey = (o: Order, gate: Gate) =>
  [o.inputMint, o.outputMint, o.inAmount, o.minOutAmount, o.feeBps, ...gate.reasons].join('|')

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
  wallet: Pick<UseWalletReturn, 'account' | 'signTransaction' | 'signAndSendWire'>
}) {
  const [side, setSide] = useState<Side>('buy')
  const [pay, setPay] = useState<PayToken>('SOL')
  const [amountText, setAmountText] = useState('')
  const [state, dispatch] = useReducer(swapReducer, initialSwapState)
  const [ackKey, setAckKey] = useState<string | null>(null)
  const [targetDecimals, setTargetDecimals] = useState<number | null>(null)
  const [decimalsError, setDecimalsError] = useState<string | null>(null)
  const [tick, setTick] = useState(0)
  const submitting = useRef(false)
  const active = useRef(true)
  const address = wallet.account?.address
  const current = useRef(address)
  const [recovery, setRecovery] = useState<{ owner: string; signature: string | null } | null>(null)
  useEffect(() => {
    active.current = true
    return () => {
      active.current = false
    }
  }, [])
  useEffect(() => {
    if (!address) return
    let live = true
    AsyncStorage.getItem(pendingKey(address))
      .then((signature) => {
        if (live) setRecovery({ owner: address, signature })
      })
      .catch(() => {
        if (live) setRecovery(null)
      })
    return () => {
      live = false
    }
  }, [address])
  // Changed wallet messages require both a confirmed signature and an
  // independent comparison to the reviewed swap, including after a restart.
  const stored = recovery?.owner === address ? recovery?.signature : null
  const [pending, digest] = stored ? stored.split(':') : [null, null]
  const ready = targetDecimals !== null && !!address && recovery?.owner === address && !pending
  const clearPending = useCallback(async () => {
    if (!address) return
    await AsyncStorage.removeItem(pendingKey(address))
    setRecovery({ owner: address, signature: null })
  }, [address])
  const phase = useRef<SwapState['phase']>('idle')
  useLayoutEffect(() => {
    current.current = address
    phase.current = state.phase
  }, [address, state.phase])

  useEffect(() => {
    let live = true
    fetchMintDecimals(api.decimals, target.mint).then(
      (d) => {
        if (!live) return
        setDecimalsError(null)
        setTargetDecimals(d)
      },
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
  const inSymbol = side === 'buy' ? payToken.symbol : target.symbol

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

  const prepared = state.phase === 'quoted' ? state.prepared : undefined
  useEffect(() => {
    // Give a revised order its own review window, independent of the polling cycle.
    if (prepared) {
      const remaining = prepared.taker === address ? prepared.expiresAt - Date.now() : 0
      const timeout = setTimeout(() => setTick((t) => t + 1), Math.max(0, remaining))
      return () => clearTimeout(timeout)
    }
    const id = setInterval(() => {
      if (phase.current === 'quoted' || phase.current === 'quote-failed') setTick((t) => t + 1)
    }, QUOTE_REFRESH_MS)
    return () => clearInterval(id)
  }, [prepared, address])

  const rawQuote: Order | null =
    state.phase === 'quoted' || state.phase === 'building'
      ? state.quote
      : state.phase === 'quoting'
        ? state.previous
        : state.phase === 'signing' || state.phase === 'submitting'
          ? state.order
          : null

  const quote = rawQuote && matches(rawQuote, inputMint, outputMint, amount) ? rawQuote : null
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
  const gateKey = gate && quote ? warningKey(quote, gate) : ''
  const acknowledged = gate?.level !== 'warn' || ackKey === gateKey
  const appFee = useMemo(
    () => (quote ? appFeeSummary({ ...quote, outputMint }, config) : null),
    [quote, config, outputMint],
  )

  const confirm = useCallback(async () => {
    const taker = wallet.account?.address
    if (
      submitting.current ||
      inDecimals === null ||
      outDecimals === null ||
      !ready ||
      !quote ||
      state.phase !== 'quoted' ||
      !taker ||
      amount === null ||
      !gate ||
      gate.level === 'block' ||
      !acknowledged
    )
      return
    submitting.current = true
    try {
      const shown = state.quote
      dispatch({ type: 'confirm' })
      let order: Order
      try {
        // Reconfirm exactly what was reviewed. The reducer drops prepared orders on
        // refresh, input changes, or consumption. Verification still runs below.
        order =
          prepared?.taker === taker && Date.now() < prepared.expiresAt
            ? prepared.order
            : await api.order({ inputMint, outputMint, amount, taker })
      } catch (e) {
        dispatch({ type: 'build-fail', message: message(e, 'Could not prepare the swap.'), quote: shown })
        return
      }
      if (!matches(order, inputMint, outputMint, amount)) {
        dispatch({ type: 'build-fail', message: 'The new order does not match your trade.', quote: shown })
        return
      }
      if (!order.transaction) {
        dispatch({
          type: 'build-fail',
          message:
            lowFundsMessage(order, inSymbol) ?? order.errorMessage ?? 'Jupiter could not prepare this swap. Try again.',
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
      const changedPath = via(order) !== via(shown)
      const changedRisk = fresh.level === 'warn' && warningKey(order, fresh) !== ackKey
      const changedFee =
        order.feeBps !== shown.feeBps || order.feeMint !== shown.feeMint || order.landing !== shown.landing
      if (
        changedPath ||
        changedRisk ||
        changedFee ||
        order.minOutAmount < shown.minOutAmount ||
        outputDriftBps(shown, order) > MAX_QUOTE_DRIFT_BPS
      ) {
        setAckKey(null)
        dispatch({
          type: 'moved',
          prepared: { taker, order, expiresAt: Date.now() + QUOTE_REFRESH_MS },
          quote: { ...order, transaction: null },
          notice: order.gasless
            ? GASLESS_MOVED_NOTICE
            : changedPath && via(order)
              ? `Via ${via(order)}. New token accounts may require SOL deposits. Review and confirm again.`
              : changedRisk || changedFee || changedPath
                ? 'Swap details changed. Review the new quote and confirm again.'
                : 'The price moved while preparing your swap. Review the new quote and confirm again.',
        })
        return
      }
      let unsigned: Uint8Array
      try {
        unsigned = Base64.toUint8Array(order.transaction)
        await verifySwap(unsigned, taker, order, [inDecimals, outDecimals])
      } catch (error) {
        const reason = error instanceof VerificationError ? error.message : 'decoding'
        dispatch({
          type: 'build-fail',
          message:
            'Unable to verify this route (' +
            reason +
            '). No wallet request was made. Tap ' +
            (side === 'buy' ? 'Buy' : 'Sell') +
            ' for a fresh route.',
          quote: shown,
        })
        return
      }
      if (!active.current || current.current !== taker) {
        dispatch({ type: 'build-fail', message: 'Wallet changed. Review the swap again.', quote: shown })
        return
      }
      dispatch({ type: 'built', order })
      // Only locally built RPC routes can land via the native wallet. Jupiter
      // orders must still be returned to /execute, and web uses sign-only.
      if (order.landing === 'rpc' && wallet.signAndSendWire && api.waitForConfirmation) {
        try {
          await AsyncStorage.setItem(pendingKey(taker), awaitingWallet)
          setRecovery({ owner: taker, signature: awaitingWallet })
        } catch {
          dispatch({
            type: 'failed',
            message: 'Could not save the pending swap. Nothing was submitted.',
            signature: null,
            maybeLanded: false,
          })
          return
        }
        let signature: string | null = null
        try {
          if (!active.current || current.current !== taker) {
            await clearPending()
            dispatch({
              type: 'failed',
              message: 'Wallet changed. Nothing was submitted.',
              signature: null,
              maybeLanded: false,
            })
            return
          }
          const receipt = await wallet.signAndSendWire(unsigned.slice())
          // An exact signature can be checked locally. If the wallet added
          // assertions, only match the actual confirmed transaction via RPC.
          const signed = unsigned.slice()
          if (receipt.length !== 64) throw new Error('Invalid wallet receipt')
          signed.set(receipt, 1)
          let expected: string | null = null
          try {
            signature = verifiedSignature(unsigned, signed, taker)
          } catch {
            signature = getBase58Decoder().decode(receipt)
            expected = swapDigest(unsigned, taker)
          }
          const record = expected ? signature + ':' + expected : signature
          await AsyncStorage.setItem(pendingKey(taker), record)
          setRecovery({ owner: taker, signature: record })
          dispatch({ type: 'signed', signature })
          const result = await api.waitForConfirmation(signature)
          if (result.signature !== signature) throw new Error('Unmatched transaction')
          if (result.ok && expected && !(await checkReceipt(taker, signature, expected)))
            throw new Error('Unverified wallet receipt')
          if (result.ok || !result.maybeLanded) await clearPending()
          if (result.ok) dispatch({ type: 'confirmed', signature })
          else
            dispatch({ type: 'failed', signature, message: result.message, maybeLanded: result.maybeLanded ?? false })
        } catch {
          dispatch({
            type: 'failed',
            message: 'Could not confirm the wallet submission. Check wallet activity before retrying.',
            signature,
            maybeLanded: true,
          })
        }
        return
      }
      let signed: Uint8Array
      try {
        signed = await wallet.signTransaction(unsigned.slice())
      } catch (e) {
        console.warn('[swap] signing did not complete', e)
        dispatch({ type: 'declined', quote: { ...order, transaction: null } })
        return
      }
      let signature: string
      let failure = 'Could not check the wallet signature.'
      try {
        signature = verifiedSignature(unsigned, signed, taker)
        failure = 'The connected wallet changed during signing.'
        if (!active.current || current.current !== taker) throw new Error('Wallet changed')
        failure = 'Could not save the transaction ID on this device.'
        await AsyncStorage.setItem(pendingKey(taker), signature)
        setRecovery({ owner: taker, signature })
      } catch (error) {
        if (error instanceof VerificationError) {
          failure =
            error.message === 'changed message' || error.message === 'signed layout'
              ? 'The wallet returned a different transaction.'
              : 'The wallet signature is missing or invalid.'
        }
        dispatch({
          type: 'failed',
          message: failure + ' Nothing was submitted.',
          signature: null,
          maybeLanded: false,
        })
        return
      }
      dispatch({ type: 'signed', signature })
      try {
        const result = await api.execute({
          signedTransaction: Base64.fromUint8Array(signed),
          requestId: order.requestId,
          via: order.landing,
        })
        if (result.signature && result.signature !== signature)
          throw new Error('The returned transaction ID did not match.')
        if (result.ok || !result.maybeLanded) await clearPending()
        if (result.ok) dispatch({ type: 'confirmed', signature: result.signature })
        else
          dispatch({
            type: 'failed',
            message: result.message,
            signature,
            maybeLanded: result.maybeLanded ?? false,
          })
      } catch (e) {
        // The request may have reached Jupiter: never resubmit blindly (double-spend risk).
        dispatch({
          type: 'failed',
          message: message(e, 'Lost connection while submitting.'),
          signature,
          maybeLanded: true,
        })
      }
    } finally {
      submitting.current = false
    }
  }, [
    side,
    prepared,
    ackKey,
    inDecimals,
    outDecimals,
    ready,
    quote,
    acknowledged,
    amount,
    api,
    gate,
    inSymbol,
    inputMint,
    outputMint,
    state,
    target.liquidityUsd,
    wallet,
    clearPending,
  ])

  const busy = ['building', 'signing', 'submitting'].includes(state.phase)
  return {
    side,
    setSide: (s: Side) => {
      setAckKey(null)
      setSide(s)
    },
    pay,
    setPay: (p: PayToken) => {
      setAckKey(null)
      setPay(p)
    },
    amountText,
    setAmountText: (v: string) => {
      setAckKey(null)
      setAmountText(v)
    },
    state,
    quote,
    gate,
    appFee,
    acknowledged,
    acknowledge: () => setAckKey(gateKey),
    confirm,
    ready,
    pending,
    awaitingWallet: pending === awaitingWallet,
    async resolvePending(manual = false) {
      if (!pending || !address || (!manual && pending === awaitingWallet)) return
      const status = manual ? 'manual' : await api.status?.(pending)
      if (status === 'confirmed' && digest && !(await checkReceipt(address, pending, digest))) return
      if (
        !status ||
        status === 'pending' ||
        !active.current ||
        current.current !== address ||
        (await AsyncStorage.getItem(pendingKey(address))) !== stored
      )
        return
      await clearPending()
      dispatch({ type: 'resolved', status, signature: pending })
      if (manual) setTick((t) => t + 1)
    },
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
