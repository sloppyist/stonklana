import { checkReceipt } from './wallet-receipt'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { verifySwap, verifiedSignature, VerificationError } from './verify'
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import metis from './fixtures/order-sol-bonk-metis.json'
import { parseOrder, type ExecuteResult, type Order, type SwapApi } from './jupiter'
import { SwapSheet } from './swap-sheet'
import type { SwapConfig } from './config'
import { NoWalletError } from '@/features/wallet/wallet-types'

const BONK = 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263'
const REF = 'GsbwXfJraMomNxBcjK9jJ3YuPBQTd7pTvbwEfJvvZoP1'
const TAKER = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM'
const target = { mint: BONK, symbol: 'BONK', name: 'Bonk', liquidityUsd: 2_000_000 }
const cfg: SwapConfig = { baseUrl: 'http://proxy', feeMode: 'none', referralAccount: null, feeBps: 50 }
const TIMEOUT = { timeout: 4000 }

const wallet = vi.hoisted(() => ({
  current: undefined as unknown,
}))
vi.mock('@/features/wallet/use-wallet', () => ({ useWallet: () => wallet.current }))
vi.mock('./wallet-receipt', () => ({ checkReceipt: vi.fn(), swapDigest: () => 'digest' }))
vi.mock('./verify', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./verify')>()),
  verifySwap: vi.fn(async () => {}),
  verifiedSignature: vi.fn(() => 'SigConfirmed1'),
}))
vi.mock('expo-web-browser', () => ({ openBrowserAsync: vi.fn() }))

function makeWallet(connected: boolean) {
  const w = {
    account: connected ? { address: TAKER } : undefined,
    connect: vi.fn(async () => ({ address: TAKER })),
    disconnect: vi.fn(async () => {}),
    signTransaction: vi.fn(async () => new Uint8Array([1, 2, 3])),
  }
  wallet.current = w
  return w
}

function orderWith(patch: Record<string, unknown>, transaction: string | null = null): Order {
  return parseOrder({ ...metis, ...patch, transaction })
}

function makeApi(opts: { impact?: number; feeBps?: number; execute?: () => Promise<ExecuteResult> } = {}) {
  const impact = opts.impact ?? 0.01
  const api = {
    order: vi.fn(async (req: { taker?: string }) =>
      orderWith({ priceImpact: impact, ...(opts.feeBps ? { feeBps: opts.feeBps } : {}) }, req.taker ? 'AQID' : null),
    ),
    decimals: vi.fn(async () => 5),
    execute: vi.fn(opts.execute ?? (async () => ({ ok: true, signature: 'SigConfirmed1' }) as ExecuteResult)),
  }
  return api satisfies SwapApi
}

async function open(api: SwapApi, config: SwapConfig = cfg) {
  await render(<SwapSheet target={target} onClose={() => {}} config={config} api={api} />)
}
const typeAmount = (v = '0.1') => fireEvent.changeText(screen.getByLabelText('Amount'), v)

beforeEach(async () => {
  await AsyncStorage.clear()
  makeWallet(false)
})

describe('SwapSheet without a wallet', () => {
  it('shows plain copy, never the raw library exception, when connecting fails', async () => {
    const w = makeWallet(false)
    w.connect.mockRejectedValueOnce(
      new Error(
        'com.solana.mobilewalletadapter.clientlib.scenario.LocalAssociationScenario$ConnectionFailedException: Unable to connect to websocket server',
      ),
    )
    await open(makeApi())
    fireEvent.press(screen.getByText('Connect wallet'))
    await waitFor(
      () => expect(screen.getByText("Couldn't connect. Open your wallet app and retry.")).toBeTruthy(),
      TIMEOUT,
    )
    expect(screen.queryByText(/ConnectionFailedException/)).toBeNull()
  })
  it('tells a browser with no wallet what to install instead of "open your wallet app" (U-03)', async () => {
    const w = makeWallet(false)
    w.connect.mockRejectedValueOnce(new NoWalletError())
    await open(makeApi())
    fireEvent.press(screen.getByText('Connect wallet'))
    await waitFor(() => expect(screen.getByText('No Solana wallet found in this browser')).toBeTruthy(), TIMEOUT)
    expect(screen.getByLabelText('Install Backpack')).toBeTruthy()
    expect(screen.getByLabelText('Install Jupiter Wallet')).toBeTruthy()
    expect(screen.queryByText(/Open your wallet app/)).toBeNull()
  })
  it('distinguishes tokens by mint and rejects a mismatched stock wrapper', async () => {
    const api = makeApi()
    const view = await render(<SwapSheet target={target} onClose={() => {}} config={cfg} api={api} />)
    expect(screen.getByText(target.mint)).toBeTruthy()
    expect(screen.getByText(/Unverified token/)).toBeTruthy()
    await view.rerender(<SwapSheet target={{ ...target, mint: REF }} onClose={() => {}} config={cfg} api={api} />)
    expect(screen.getByText(REF)).toBeTruthy()
    await view.rerender(
      <SwapSheet target={{ ...target, wrapper: { stockSlug: 'spacex' } }} onClose={() => {}} config={cfg} api={api} />,
    )
    expect(screen.getByText(/doesn’t match the verified/)).toBeTruthy()
    expect(screen.queryByLabelText('Amount')).toBeNull()
  })
  it('shows a live quote with route, impact and no app fee, and never asks the wallet to do anything', async () => {
    const w = makeWallet(false)
    const api = makeApi()
    await open(api)
    await typeAmount()
    await waitFor(() => expect(screen.getByLabelText('Swap quote')).toBeTruthy(), TIMEOUT)
    expect(screen.getAllByText('3,069,427.5 BONK').length).toBeGreaterThan(0)
    expect(screen.getByText('Stonklana fee')).toBeTruthy()
    expect(screen.getByText('None')).toBeTruthy()
    expect(screen.getByText('Connect wallet')).toBeTruthy()
    expect(screen.queryByText('Buy BONK', { exact: true, hidden: false })).toBeTruthy() // title only
    expect(api.order.mock.calls[0]![0]).not.toHaveProperty('taker')
    expect(w.connect).not.toHaveBeenCalled()
    expect(w.signTransaction).not.toHaveBeenCalled()
  })

  it('shows the app fee in bps and in output units when a referral account is configured', async () => {
    await open(makeApi({ feeBps: 60 }), { ...cfg, feeMode: 'referral', referralAccount: REF })
    await typeAmount()
    await waitFor(() => expect(screen.getByLabelText('Swap quote')).toBeTruthy(), TIMEOUT)
    expect(screen.getByText(/50 bps · 0\.50% \(≈ [\d,.]+ BONK\)/)).toBeTruthy()
  })

  it('in fee mode match shows one honest fee line from the path that priced the quote', async () => {
    const api = makeApi()
    api.order.mockImplementation(async () => ({
      ...orderWith({}, null),
      landing: 'rpc' as const,
      route: { path: 'build' as const, reason: 'build-better', jupiterFeeBps: 10, appFeeBps: 10 },
    }))
    await open(api, { ...cfg, feeMode: 'match', referralAccount: REF })
    await typeAmount()
    await waitFor(() => expect(screen.getByLabelText('Swap quote')).toBeTruthy(), TIMEOUT)
    expect(screen.getByText('Fee')).toBeTruthy()
    expect(screen.getByText('0.10% (same as Jupiter; Stonklana keeps it)')).toBeTruthy()
    expect(screen.queryByText('Stonklana fee')).toBeNull()
    expect(screen.getByTestId('no-markup')).toHaveTextContent('No markup: you get at least Jupiter’s own quote.')
    // The wallet's total can exceed "You pay": say why before the user meets the difference there.
    expect(screen.getByTestId('network-costs')).toHaveTextContent(/network fee.*one-time token-account deposit/)
  })

  it('is honest when swaps are not configured in the build', async () => {
    await open(makeApi(), { ...cfg, baseUrl: null })
    expect(screen.getByText('Swaps are not available in this build.')).toBeTruthy()
  })

  it('shows the proxy’s reason when the quote fails', async () => {
    const api = makeApi()
    api.order.mockRejectedValueOnce(new Error('Failed to get quotes'))
    await open(api)
    await typeAmount()
    await waitFor(() => expect(screen.getByText('Failed to get quotes')).toBeTruthy(), TIMEOUT)
  })
})

describe('honesty gate in the sheet', () => {
  it('requires an explicit acknowledgement above the warn threshold before Buy enables', async () => {
    makeWallet(true)
    await open(makeApi({ impact: -5 }))
    await typeAmount()
    await waitFor(() => expect(screen.getByText('Check this before you swap')).toBeTruthy(), TIMEOUT)
    const buy = screen.getByRole('button', { name: 'Buy BONK' })
    expect(buy.props.accessibilityState?.disabled ?? buy.props['aria-disabled']).toBeTruthy()
    await fireEvent.press(screen.getByRole('checkbox'))
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Buy BONK' }).props.accessibilityState?.disabled).toBeFalsy(),
    )
  })

  it('hard-blocks a very lossy swap with no way to confirm', async () => {
    makeWallet(true)
    await open(makeApi({ impact: -12 }))
    await typeAmount()
    await waitFor(() => expect(screen.getByText('Swap blocked')).toBeTruthy(), TIMEOUT)
    expect(screen.queryByRole('checkbox')).toBeNull()
    expect(screen.getByRole('button', { name: 'Buy BONK' }).props.accessibilityState?.disabled).toBe(true)
  })
})

describe('swap flow with a connected wallet', () => {
  it('builds with the taker only on press, signs, submits, and shows confirmed with a Solscan link', async () => {
    const w = makeWallet(true)
    const api = makeApi()
    await open(api)
    await typeAmount()
    await waitFor(() => expect(screen.getByLabelText('Swap quote')).toBeTruthy(), TIMEOUT)
    expect(w.signTransaction).not.toHaveBeenCalled() // nothing signs on mount or on quote
    await fireEvent.press(screen.getByRole('button', { name: 'Buy BONK' }))
    await waitFor(() => expect(screen.getByText('Swap confirmed')).toBeTruthy(), TIMEOUT)
    expect(api.order.mock.calls.at(-1)![0]).toMatchObject({ taker: TAKER })
    expect(w.signTransaction).toHaveBeenCalledOnce()
    expect(api.execute).toHaveBeenCalledWith({
      signedTransaction: 'AQID',
      requestId: expect.any(String),
      via: 'execute',
    })
    expect(screen.getByLabelText('View transaction on Solscan')).toBeTruthy()
  })

  it.each(['confirmed', 'unknown', 'invalid receipt'])(
    'native RPC swap %s sends exactly once via the wallet',
    async (outcome) => {
      const w = makeWallet(true)
      const signAndSendWire = vi.fn(async () => {
        expect(await AsyncStorage.getItem('stonklana.pending.' + TAKER)).toBeTruthy()
        if (outcome === 'unknown') throw new Error('lost connection')
        return new Uint8Array(outcome === 'invalid receipt' ? 0 : 64)
      })
      wallet.current = { ...w, signAndSendWire }
      const api = makeApi()
      const waitForConfirmation = vi.fn(async (signature: string) => ({ ok: true as const, signature }))
      api.order.mockImplementation(async (req) => ({
        ...orderWith({}, req.taker ? 'A'.repeat(144) : null),
        landing: 'rpc' as const,
      }))
      await open({ ...api, waitForConfirmation })
      await typeAmount()
      await screen.findByLabelText('Swap quote')
      await fireEvent.press(screen.getByRole('button', { name: 'Buy BONK' }))
      if (outcome === 'confirmed') {
        await screen.findByText('Swap confirmed')
        expect(waitForConfirmation).toHaveBeenCalledWith('SigConfirmed1')
        expect(await AsyncStorage.getItem('stonklana.pending.' + TAKER)).toBeNull()
      } else {
        await screen.findByText('Outcome unknown')
        expect(screen.queryByText('Check status')).toBeNull()
        expect(await AsyncStorage.getItem('stonklana.pending.' + TAKER)).toBeTruthy()
        expect(waitForConfirmation).not.toHaveBeenCalled()
      }
      expect(signAndSendWire).toHaveBeenCalledOnce()
      expect(api.execute).not.toHaveBeenCalled()
      expect(w.signTransaction).not.toHaveBeenCalled()
    },
  )

  it('requires a matching wallet receipt on recovery even when the network reports success', async () => {
    const w = makeWallet(true)
    const signAndSendWire = vi.fn(async () => new Uint8Array(64).fill(5))
    wallet.current = { ...w, signAndSendWire }
    const api = makeApi()
    api.order.mockImplementation(async (req) => ({
      ...orderWith({}, req.taker ? 'A'.repeat(144) : null),
      landing: 'rpc' as const,
    }))
    const waitForConfirmation = vi.fn(async (signature: string) => ({ ok: true as const, signature }))
    vi.mocked(verifiedSignature).mockImplementationOnce(() => {
      throw new VerificationError('invalid signature')
    })
    vi.mocked(checkReceipt).mockResolvedValueOnce(false).mockResolvedValueOnce(false).mockResolvedValueOnce(true)
    const view = await render(
      <SwapSheet target={target} onClose={() => {}} config={cfg} api={{ ...api, waitForConfirmation }} />,
    )
    await typeAmount()
    await screen.findByLabelText('Swap quote')
    await fireEvent.press(screen.getByRole('button', { name: 'Buy BONK' }))
    await screen.findByText('Outcome unknown')
    const key = 'stonklana.pending.' + TAKER
    const id = waitForConfirmation.mock.calls[0]![0]
    expect(await AsyncStorage.getItem(key)).toBe(id + ':digest')
    await view.unmount()
    const status = vi.fn(async () => 'confirmed' as const)
    await open({ ...api, status })
    await fireEvent.press(await screen.findByText('Check status'))
    await screen.findByText('Still waiting for confirmation.')
    expect(await AsyncStorage.getItem(key)).toBe(id + ':digest')
    await fireEvent.press(screen.getByText('Check status'))
    await screen.findByText('Swap confirmed')
    expect(checkReceipt).toHaveBeenLastCalledWith(TAKER, id, 'digest')
    expect(await AsyncStorage.getItem(key)).toBeNull()
    expect(signAndSendWire).toHaveBeenCalledOnce()
    expect(api.execute).not.toHaveBeenCalled()
  })

  it('reviews new intermediate account deposits before signing the same prepared order', async () => {
    const w = makeWallet(true)
    const api = makeApi()
    await open(api)
    await typeAmount()
    await screen.findByLabelText('Swap quote')
    const routePlan = [
      { swapInfo: { outputMint: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN' } },
      { swapInfo: { outputMint: target.mint } },
    ]
    api.order.mockResolvedValueOnce(orderWith({ routePlan }, 'AQID'))
    await fireEvent.press(screen.getByRole('button', { name: 'Buy BONK' }))
    await screen.findByText(/Via JUP.*SOL deposits/)
    expect(w.signTransaction).not.toHaveBeenCalled()
    await fireEvent.press(screen.getByRole('button', { name: 'Buy BONK' }))
    await screen.findByText('Swap confirmed')
    expect(w.signTransaction).toHaveBeenCalledOnce()
    expect(api.order).toHaveBeenCalledTimes(2)
  })

  it('does not submit when the signed message has changed', async () => {
    makeWallet(true)
    const api = makeApi()
    vi.mocked(verifiedSignature).mockImplementationOnce(() => {
      throw new VerificationError('changed message')
    })
    await open(api)
    await typeAmount()
    await screen.findByLabelText('Swap quote')
    await fireEvent.press(screen.getByRole('button', { name: 'Buy BONK' }))
    await screen.findByText(/wallet returned a different transaction.*Nothing was submitted/)
    expect(api.execute).not.toHaveBeenCalled()
  })
  it('distinguishes local storage failure and never submits without a saved signature', async () => {
    makeWallet(true)
    const api = makeApi()
    await open(api)
    await typeAmount()
    await screen.findByLabelText('Swap quote')
    const save = vi.spyOn(AsyncStorage, 'setItem').mockRejectedValueOnce(new Error('private'))
    try {
      await fireEvent.press(screen.getByRole('button', { name: 'Buy BONK' }))
      await screen.findByText(/Could not save the transaction ID.*Nothing was submitted/)
    } finally {
      save.mockRestore()
    }
    expect(api.execute).not.toHaveBeenCalled()
  })
  it('blocks signing when the transaction cannot be verified', async () => {
    const w = makeWallet(true)
    vi.mocked(verifySwap).mockRejectedValueOnce(new Error())
    await open(makeApi())
    await typeAmount()
    await screen.findByLabelText('Swap quote')
    await fireEvent.press(screen.getByRole('button', { name: 'Buy BONK' }))
    await screen.findByText(/Unable to verify this route/)
    expect(w.signTransaction).not.toHaveBeenCalled()
  })
  it.each(['amount', 'USDC', 'Sell'])('invalidates the quote immediately on %s edit', async (edit) => {
    const w = makeWallet(true)
    await open(makeApi())
    await typeAmount()
    await screen.findByLabelText('Swap quote')
    if (edit === 'amount') await typeAmount('0.2')
    else await fireEvent.press(screen.getByText(edit))
    expect(screen.queryByLabelText('Swap quote')).toBeNull()
    expect(screen.getByRole('button', { name: 'Enter an amount' }).props.accessibilityState.disabled).toBe(true)
    expect(w.signTransaction).not.toHaveBeenCalled()
  })
  it.each([{ priceImpact: -4 }, { otherAmountThreshold: '290000000000', slippageBps: 550 }])(
    'requires another review for %o',
    async (change) => {
      const w = makeWallet(true)
      const api = makeApi()
      await open(api)
      await typeAmount()
      await screen.findByLabelText('Swap quote')
      api.order.mockResolvedValueOnce(orderWith(change, 'AQID'))
      await fireEvent.press(screen.getByRole('button', { name: 'Buy BONK' }))
      await screen.findByText(/confirm again/i)
      expect(w.signTransaction).not.toHaveBeenCalled()
    },
  )
  it('retains an unresolved transaction across dismissal and reconciles it without submitting again', async () => {
    makeWallet(true)
    await AsyncStorage.setItem('stonklana.pending.' + TAKER, 'SigConfirmed1')
    const api = { ...makeApi(), status: vi.fn(async () => 'confirmed' as const) }
    await open(api)
    await fireEvent.press(await screen.findByText('Check status'))
    await screen.findByText('Swap confirmed')
    expect(await AsyncStorage.getItem('stonklana.pending.' + TAKER)).toBeNull()
    expect(api.execute).not.toHaveBeenCalled()
  })

  it('reports a failed execute with its reason and the Solscan link', async () => {
    makeWallet(true)
    const api = makeApi({
      execute: async () => ({ ok: false, signature: 'SigConfirmed1', message: 'Slippage tolerance exceeded' }),
    })
    await open(api)
    await typeAmount()
    await waitFor(() => expect(screen.getByLabelText('Swap quote')).toBeTruthy(), TIMEOUT)
    await fireEvent.press(screen.getByRole('button', { name: 'Buy BONK' }))
    await waitFor(() => expect(screen.getByText('Swap failed')).toBeTruthy(), TIMEOUT)
    expect(screen.getByText('Slippage tolerance exceeded')).toBeTruthy()
    expect(screen.getByLabelText('View transaction on Solscan')).toBeTruthy()
  })

  it('warns the swap may have landed (and does not retry) when submit loses the connection', async () => {
    makeWallet(true)
    const api = makeApi({ execute: async () => Promise.reject(new Error('Network request failed')) })
    await open(api)
    await typeAmount()
    await waitFor(() => expect(screen.getByLabelText('Swap quote')).toBeTruthy(), TIMEOUT)
    await fireEvent.press(screen.getByRole('button', { name: 'Buy BONK' }))
    await waitFor(() => expect(screen.getByText(/may still have gone through/)).toBeTruthy(), TIMEOUT)
    expect(api.execute).toHaveBeenCalledOnce()
  })

  it('returns to the quote with nothing sent when the wallet declines', async () => {
    const w = makeWallet(true)
    w.signTransaction.mockRejectedValueOnce(new Error('User rejected'))
    const api = makeApi()
    await open(api)
    await typeAmount()
    await waitFor(() => expect(screen.getByLabelText('Swap quote')).toBeTruthy(), TIMEOUT)
    await fireEvent.press(screen.getByRole('button', { name: 'Buy BONK' }))
    await waitFor(() => expect(screen.getByText(/Nothing was sent/)).toBeTruthy(), TIMEOUT)
    expect(api.execute).not.toHaveBeenCalled()
  })

  it.each(['minimum', 'route'])('reconfirms a changed %s using the exact order once', async (change) => {
    const w = makeWallet(true)
    const api = makeApi()
    const initial = orderWith({})
    const updated = { ...initial, transaction: 'BAUG', requestId: 'revised' }
    if (change === 'minimum') updated.minOutAmount -= 1n
    else updated.landing = 'rpc'
    api.order.mockResolvedValueOnce(initial).mockResolvedValueOnce(updated)
    await open(api)
    await typeAmount()
    await screen.findByLabelText('Swap quote')
    const press = () => fireEvent.press(screen.getByRole('button', { name: 'Buy BONK' }))
    await press()
    await screen.findByText(/review the new quote/i)
    expect(w.signTransaction).not.toHaveBeenCalled()
    await press()
    await screen.findByText('Swap confirmed')
    expect(api.order).toHaveBeenCalledTimes(2)
    expect(w.signTransaction).toHaveBeenCalledExactlyOnceWith(new Uint8Array([4, 5, 6]))
    expect(api.execute).toHaveBeenCalledWith(expect.objectContaining({ requestId: 'revised', via: updated.landing }))
  })

  it('rebuilds an expired revised order before signing', async () => {
    makeWallet(true)
    const api = makeApi()
    const initial = orderWith({})
    api.order
      .mockResolvedValueOnce(initial)
      .mockResolvedValueOnce({ ...initial, minOutAmount: initial.minOutAmount - 1n, transaction: 'BAUG' })
    await open(api)
    await typeAmount()
    await screen.findByLabelText('Swap quote')
    const press = () => fireEvent.press(screen.getByRole('button', { name: 'Buy BONK' }))
    await press()
    await screen.findByText(/review the new quote/i)
    const now = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 21000)
    try {
      await press()
    } finally {
      now.mockRestore()
    }
    await screen.findByText('Swap confirmed')
    expect(api.order).toHaveBeenCalledTimes(3)
  })

  it('asks for a fresh confirm when the price moved against the user while preparing', async () => {
    makeWallet(true)
    const api = makeApi()
    api.order.mockImplementation(async (req: { taker?: string }) =>
      orderWith(
        req.taker ? { outAmount: '300000000000', otherAmountThreshold: '300000000000' } : {},
        req.taker ? 'AQID' : null,
      ),
    )
    await open(api)
    await typeAmount()
    await waitFor(() => expect(screen.getByLabelText('Swap quote')).toBeTruthy(), TIMEOUT)
    await fireEvent.press(screen.getByRole('button', { name: 'Buy BONK' }))
    await waitFor(() => expect(screen.getByText(/price moved/i)).toBeTruthy(), TIMEOUT)
    expect(api.execute).not.toHaveBeenCalled()
  })

  it('says the wallet lacks funds, not Jupiter’s raw text, when the order has no transaction for that reason', async () => {
    const w = makeWallet(true)
    const api = makeApi()
    api.order.mockImplementation(async (req: { taker?: string }) =>
      orderWith(req.taker ? { errorCode: 1, errorMessage: 'Insufficient funds', taker: TAKER } : {}, null),
    )
    await open(api)
    await typeAmount()
    await waitFor(() => expect(screen.getByLabelText('Swap quote')).toBeTruthy(), TIMEOUT)
    await fireEvent.press(screen.getByRole('button', { name: 'Buy BONK' }))
    await waitFor(() => expect(screen.getByText(/doesn’t have enough SOL/)).toBeTruthy(), TIMEOUT)
    expect(screen.queryByText('Insufficient funds')).toBeNull()
    expect(w.signTransaction).not.toHaveBeenCalled()
  })

  it('explains a gasless reroute caused by low SOL instead of calling it a price move', async () => {
    const w = makeWallet(true)
    const api = makeApi()
    api.order.mockImplementation(async (req: { taker?: string }) =>
      orderWith(
        req.taker ? { outAmount: '300000000000', otherAmountThreshold: '300000000000', gasless: true } : {},
        req.taker ? 'AQID' : null,
      ),
    )
    await open(api)
    await typeAmount()
    await waitFor(() => expect(screen.getByLabelText('Swap quote')).toBeTruthy(), TIMEOUT)
    await fireEvent.press(screen.getByRole('button', { name: 'Buy BONK' }))
    await waitFor(() => expect(screen.getByText(/low on SOL for network fees/)).toBeTruthy(), TIMEOUT)
    expect(screen.queryByText(/price moved/i)).toBeNull()
    expect(w.signTransaction).not.toHaveBeenCalled()
  })

  it('shows the connected address and disconnects on press', async () => {
    const w = makeWallet(true)
    await open(makeApi())
    expect(screen.getByText(/9WzD…AWWM/)).toBeTruthy()
    await fireEvent.press(screen.getByRole('button', { name: 'Disconnect wallet' }))
    await waitFor(() => expect(w.disconnect).toHaveBeenCalledOnce(), TIMEOUT)
  })
})

describe('SwapSheet disconnect without a wallet', () => {
  it('offers no disconnect control when no wallet is connected', async () => {
    await open(makeApi())
    expect(screen.queryByRole('button', { name: 'Disconnect wallet' })).toBeNull()
  })
})
