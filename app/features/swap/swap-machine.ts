import type { Order } from './jupiter'

/**
 * The swap flow as a pure state machine. The one rule that matters: nothing past `quoted` happens
 * without an explicit user press, and an ambiguous submit outcome is never retried automatically.
 */
export type Prepared = { taker: string; expiresAt: number; order: Order }
export type SwapState =
  | { phase: 'idle' }
  | { phase: 'quoting'; previous: Order | null; notice: string | null }
  | { phase: 'quoted'; quote: Order; notice: string | null; prepared?: Prepared }
  | { phase: 'quote-failed'; message: string }
  | { phase: 'building'; quote: Order }
  | { phase: 'signing'; order: Order }
  | { phase: 'submitting'; order: Order; signature: string | null }
  | { phase: 'confirmed'; signature: string }
  | { phase: 'failed'; message: string; signature: string | null; maybeLanded: boolean }

export type SwapEvent =
  /** `refresh`: the timer re-quoting unchanged input, which keeps the current notice; new input clears it. */
  | { type: 'quote-start'; refresh?: boolean }
  | { type: 'quote-ok'; quote: Order }
  | { type: 'quote-fail'; message: string }
  | { type: 'confirm' }
  /** Fresh order with a transaction came back and matches the quote closely enough to sign. */
  | { type: 'built'; order: Order }
  /** Fresh order is materially worse than what the user saw: show it again, require a new press. */
  | { type: 'moved'; quote: Order; notice: string; prepared?: Prepared }
  | { type: 'build-fail'; message: string; quote: Order }
  | { type: 'signed'; signature: string | null }
  | { type: 'declined'; quote: Order }
  | { type: 'confirmed'; signature: string }
  | { type: 'failed'; message: string; signature: string | null; maybeLanded: boolean }
  | { type: 'resolved'; status: 'manual' | 'confirmed' | 'failed'; signature: string }
  | { type: 'reset' }

export const initialSwapState: SwapState = { phase: 'idle' }

/** An order is "close enough" to the quote the user accepted unless the output fell by more than this. */
export const MAX_QUOTE_DRIFT_BPS = 100

/**
 * Plain copy for a taker order that Jupiter could not build because the wallet is short, keyed on
 * Jupiter's `errorCode`. `null` for any other order (it has a transaction, or failed for another reason).
 */
export function lowFundsMessage(order: Pick<Order, 'errorCode' | 'transaction'>, inSymbol: string): string | null {
  if (order.transaction) return null
  if (order.errorCode === 1)
    return inSymbol === 'SOL'
      ? 'Your wallet doesn’t have enough SOL for this amount plus network fees. Lower the amount or add SOL.'
      : `Your wallet doesn’t have enough ${inSymbol} for this amount. Lower the amount or add ${inSymbol}, and keep a little SOL for network fees.`
  if (order.errorCode === 2)
    return 'Your wallet needs a little more SOL to pay network fees. Add SOL or lower the amount.'
  if (order.errorCode === 3)
    return 'Your wallet doesn’t have enough SOL for network fees, and this swap is too small for Jupiter to cover them. Add SOL or swap a larger amount.'
  return null
}

export const GASLESS_MOVED_NOTICE =
  'Your wallet is low on SOL for network fees, so Jupiter offered a gasless swap that pays out less. Review the new quote and confirm again.'

export function outputDriftBps(shown: Pick<Order, 'outAmount'>, fresh: Pick<Order, 'outAmount'>): number {
  if (shown.outAmount === 0n) return 0
  const drop = shown.outAmount - fresh.outAmount
  return drop <= 0n ? 0 : Number((drop * 10_000n) / shown.outAmount)
}

export function swapReducer(state: SwapState, event: SwapEvent): SwapState {
  switch (event.type) {
    case 'resolved':
      if (event.status === 'manual') return initialSwapState
      return event.status === 'confirmed'
        ? { phase: 'confirmed', signature: event.signature }
        : {
            phase: 'failed',
            message: 'The transaction failed on-chain.',
            signature: event.signature,
            maybeLanded: false,
          }
    case 'reset':
      return initialSwapState
    case 'quote-start':
      // Quotes may only be refreshed while nothing is in flight toward the wallet.
      if (state.phase === 'idle' || state.phase === 'quote-failed')
        return { phase: 'quoting', previous: null, notice: null }
      if (state.phase === 'quoted')
        return { phase: 'quoting', previous: state.quote, notice: event.refresh ? state.notice : null }
      if (state.phase === 'quoting') return state
      return state
    case 'quote-ok':
      return state.phase === 'quoting' ? { phase: 'quoted', quote: event.quote, notice: state.notice } : state
    case 'quote-fail':
      return state.phase === 'quoting' ? { phase: 'quote-failed', message: event.message } : state
    case 'confirm':
      return state.phase === 'quoted' ? { phase: 'building', quote: state.quote } : state
    case 'built':
      return state.phase === 'building' ? { phase: 'signing', order: event.order } : state
    case 'moved':
      return state.phase === 'building'
        ? { phase: 'quoted', quote: event.quote, notice: event.notice, prepared: event.prepared }
        : state
    case 'build-fail':
      return state.phase === 'building' ? { phase: 'quoted', quote: event.quote, notice: event.message } : state
    case 'signed':
      return state.phase === 'signing' ? { phase: 'submitting', order: state.order, signature: event.signature } : state
    case 'declined':
      return state.phase === 'signing'
        ? { phase: 'quoted', quote: event.quote, notice: 'Signature declined. Nothing was sent.' }
        : state
    case 'confirmed':
      return state.phase === 'submitting' ? { phase: 'confirmed', signature: event.signature } : state
    case 'failed':
      return state.phase === 'submitting' || state.phase === 'signing' || state.phase === 'building'
        ? { phase: 'failed', message: event.message, signature: event.signature, maybeLanded: event.maybeLanded }
        : state
  }
}
