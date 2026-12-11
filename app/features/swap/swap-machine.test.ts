import { describe, expect, it } from 'vitest'
import rfq from './fixtures/order-sol-usdc-rfq.json'
import { parseOrder } from './jupiter'
import { initialSwapState, outputDriftBps, swapReducer, type SwapEvent, type SwapState } from './swap-machine'

const quote = parseOrder(rfq)
const run = (events: SwapEvent[], from: SwapState = initialSwapState) => events.reduce(swapReducer, from)

describe('swap state machine', () => {
  it('walks quote -> confirm -> sign -> submit -> confirmed', () => {
    const s = run([
      { type: 'quote-start' },
      { type: 'quote-ok', quote },
      { type: 'confirm' },
      { type: 'built', order: quote },
      { type: 'signed', signature: 'sig' },
      { type: 'confirmed', signature: 'sig' },
    ])
    expect(s).toEqual({ phase: 'confirmed', signature: 'sig' })
  })
  it('cannot reach signing or submitting without an explicit confirm from a quote', () => {
    expect(run([{ type: 'built', order: quote }]).phase).toBe('idle')
    expect(run([{ type: 'quote-start' }, { type: 'quote-ok', quote }, { type: 'built', order: quote }]).phase).toBe(
      'quoted',
    )
    expect(run([{ type: 'quote-start' }, { type: 'quote-ok', quote }, { type: 'signed', signature: null }]).phase).toBe(
      'quoted',
    )
  })
  it('a declined signature returns to the quote with nothing sent', () => {
    const s = run([
      { type: 'quote-start' },
      { type: 'quote-ok', quote },
      { type: 'confirm' },
      { type: 'built', order: quote },
      { type: 'declined', quote },
    ])
    expect(s).toMatchObject({ phase: 'quoted', notice: expect.stringContaining('Nothing was sent') })
  })
  it('a declined notice survives the automatic quote refresh, and a new input clears it', () => {
    const declined = run([
      { type: 'quote-start' },
      { type: 'quote-ok', quote },
      { type: 'confirm' },
      { type: 'built', order: quote },
      { type: 'declined', quote },
    ])
    const refreshed = run(
      [
        { type: 'quote-start', refresh: true },
        { type: 'quote-ok', quote },
      ],
      declined,
    )
    expect(refreshed).toMatchObject({ phase: 'quoted', notice: expect.stringContaining('Nothing was sent') })
    const edited = run([{ type: 'quote-start' }, { type: 'quote-ok', quote }], declined)
    expect(edited).toMatchObject({ phase: 'quoted', notice: null })
  })
  it('a moved price returns to the quote and requires a new confirm', () => {
    const s = run([
      { type: 'quote-start' },
      { type: 'quote-ok', quote },
      { type: 'confirm' },
      { type: 'moved', quote, notice: 'moved' },
    ])
    expect(s).toMatchObject({ phase: 'quoted', notice: 'moved' })
  })
  it('quote refreshes are ignored while the wallet is involved', () => {
    const signing = run([
      { type: 'quote-start' },
      { type: 'quote-ok', quote },
      { type: 'confirm' },
      { type: 'built', order: quote },
    ])
    expect(swapReducer(signing, { type: 'quote-start' })).toBe(signing)
    expect(swapReducer(signing, { type: 'quote-ok', quote })).toBe(signing)
  })
  it('records a possibly-landed failure and keeps the signature', () => {
    const s = run([
      { type: 'quote-start' },
      { type: 'quote-ok', quote },
      { type: 'confirm' },
      { type: 'built', order: quote },
      { type: 'signed', signature: 's' },
      { type: 'failed', message: 'offline', signature: 's', maybeLanded: true },
    ])
    expect(s).toEqual({ phase: 'failed', message: 'offline', signature: 's', maybeLanded: true })
  })
  it('measures only downward output drift', () => {
    expect(outputDriftBps({ outAmount: 10_000n }, { outAmount: 9_900n })).toBe(100)
    expect(outputDriftBps({ outAmount: 10_000n }, { outAmount: 10_500n })).toBe(0)
  })
})
