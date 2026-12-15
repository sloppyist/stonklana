import { render } from '@testing-library/react-native'
import { createElement, Fragment, type ReactNode } from 'react'
import { Text } from 'react-native'
import { describe, expect, it, vi } from 'vitest'
import { createSolanaDevnet } from '@wallet-ui/core'
import {
  address,
  appendTransactionMessageInstruction,
  compileTransaction,
  createTransactionMessage,
  getAddressEncoder,
  getBase64Decoder,
  getTransactionEncoder,
  pipe,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
  type Transaction,
} from '@solana/kit'
import { useWallet } from '@/features/wallet/use-wallet'
import { WalletProvider } from '@/features/wallet/wallet-provider'
import type { UseWalletReturn } from '@/features/wallet/wallet-types'

// This file must stay self-contained — it must not import from the `test/`
// helpers directory. `reset-project` deletes `test/` but keeps
// `features/wallet/`, so a helper import from there would dangle in the reset
// app's suite.

const kit = vi.hoisted(() => ({
  mobileWallet: undefined as unknown,
  session: undefined as unknown,
  providerProps: undefined as { children?: ReactNode; cluster?: unknown; identity?: unknown } | undefined,
}))

// The kit is the layer underneath the seam: the test doubles live here so the
// assertions can prove the seam passes the kit's values through unchanged.
vi.mock('@wallet-ui/react-native-kit', () => ({
  transact: (callback: (wallet: unknown) => Promise<unknown>) => callback(kit.session),
  useMobileWallet: () => kit.mobileWallet,
  MobileWalletProvider: (props: { children?: ReactNode; cluster?: unknown; identity?: unknown }) => {
    kit.providerProps = props
    return createElement(Fragment, null, props.children)
  },
}))

function buildMobileWallet() {
  return {
    account: { address: 'GsbwXfJraMomNxBcjK9jJ3YuPBQTd7pTvbwEfJvvZoP1', label: 'Stub Wallet' },
    chain: 'solana:devnet',
    client: { rpc: { tag: 'rpc' }, rpcSubscriptions: { tag: 'rpcSubscriptions' } },
    identity: { name: 'stub-app' },
    connect: vi.fn(),
    disconnect: vi.fn(),
    sendTransactions: vi.fn(),
    signIn: vi.fn(),
    signMessages: vi.fn(),
    signTransaction: vi.fn(),
  }
}

describe('wallet seam (native pass-through)', () => {
  it('useWallet returns every member of the underlying mobile wallet', async () => {
    const mobileWallet = buildMobileWallet()
    kit.mobileWallet = mobileWallet

    let seen: UseWalletReturn | undefined
    function Reader() {
      seen = useWallet()
      return null
    }

    await render(<Reader />)

    expect(seen).toEqual({
      account: mobileWallet.account,
      chain: 'solana:devnet',
      client: mobileWallet.client,
      identity: mobileWallet.identity,
      connect: mobileWallet.connect,
      disconnect: mobileWallet.disconnect,
      sendTransactions: mobileWallet.sendTransactions,
      signIn: mobileWallet.signIn,
      signMessages: mobileWallet.signMessages,
      signTransaction: expect.any(Function),
      signAndSendWire: expect.any(Function),
    })
  })

  it('signTransaction decodes wire bytes for the kit and re-encodes what it returns', async () => {
    const payer = address('GsbwXfJraMomNxBcjK9jJ3YuPBQTd7pTvbwEfJvvZoP1')
    const tx = compileTransaction(
      pipe(
        createTransactionMessage({ version: 0 }),
        (m) => setTransactionMessageFeePayer(payer, m),
        (m) =>
          setTransactionMessageLifetimeUsingBlockhash(
            { blockhash: '4NCYB3kRT8sCNodPNuCZo8VUh4xqpBQxsxed2wd9xaD4' as never, lastValidBlockHeight: 1n },
            m,
          ),
        (m) => appendTransactionMessageInstruction({ programAddress: address('11111111111111111111111111111111') }, m),
      ),
    )
    const wire = new Uint8Array(getTransactionEncoder().encode(tx))
    const signTransaction = vi.fn(async (t: Transaction) => t)
    const send = vi.fn(async () => new Uint8Array(64).fill(2))
    kit.mobileWallet = { ...buildMobileWallet(), signTransaction, signAndSendTransactions: send }
    let seen: UseWalletReturn | undefined
    function Reader() {
      seen = useWallet()
      return null
    }
    await render(<Reader />)
    const out = await seen!.signTransaction(wire)
    expect(signTransaction).toHaveBeenCalledOnce()
    expect(signTransaction.mock.calls[0]![0].messageBytes).toEqual(tx.messageBytes)
    expect(out).toEqual(wire)
    expect(await seen!.signAndSendWire!(wire)).toEqual(new Uint8Array(64).fill(2))
    expect(send).toHaveBeenCalledOnce()
    expect(send).toHaveBeenCalledWith({ messageBytes: tx.messageBytes, signatures: tx.signatures }, 0n)
  })

  describe('when the wallet refuses to reauthorize the stored token (code -1)', () => {
    const payer = address('GsbwXfJraMomNxBcjK9jJ3YuPBQTd7pTvbwEfJvvZoP1')
    const other = address('So11111111111111111111111111111111111111112')
    const wireOf = () =>
      new Uint8Array(
        getTransactionEncoder().encode(
          compileTransaction(
            pipe(
              createTransactionMessage({ version: 0 }),
              (m) => setTransactionMessageFeePayer(payer, m),
              (m) =>
                setTransactionMessageLifetimeUsingBlockhash(
                  { blockhash: '4NCYB3kRT8sCNodPNuCZo8VUh4xqpBQxsxed2wd9xaD4' as never, lastValidBlockHeight: 1n },
                  m,
                ),
              (m) =>
                appendTransactionMessageInstruction({ programAddress: address('11111111111111111111111111111111') }, m),
            ),
          ),
        ),
      )
    const base64Address = (a: string) => getBase64Decoder().decode(getAddressEncoder().encode(address(a)))
    const authFailed = Object.assign(new Error('authorization request failed'), { code: -1 })

    async function readWallet() {
      let seen: UseWalletReturn | undefined
      function Reader() {
        seen = useWallet()
        return null
      }
      await render(<Reader />)
      return seen!
    }

    it('authorizes afresh, without the token, and signs in that session', async () => {
      const authorize = vi.fn(async (_params: object) => ({ accounts: [{ address: base64Address(payer) }] }))
      const signTransactions = vi.fn(async ({ transactions }: { transactions: Transaction[] }) => transactions)
      kit.session = { authorize, signTransactions }
      kit.mobileWallet = { ...buildMobileWallet(), signTransaction: vi.fn().mockRejectedValue(authFailed) }
      const wire = wireOf()
      const out = await (await readWallet()).signTransaction(wire)
      expect(authorize).toHaveBeenCalledOnce()
      expect(authorize.mock.calls[0]![0]).not.toHaveProperty('auth_token')
      expect(authorize.mock.calls[0]![0]).toMatchObject({ chain: 'solana:devnet', identity: { name: 'stub-app' } })
      expect(signTransactions).toHaveBeenCalledOnce()
      expect(out).toEqual(wire)
    })

    it('refuses to sign when the wallet authorizes a different account', async () => {
      const signTransactions = vi.fn()
      kit.session = { authorize: async () => ({ accounts: [{ address: base64Address(other) }] }), signTransactions }
      kit.mobileWallet = { ...buildMobileWallet(), signTransaction: vi.fn().mockRejectedValue(authFailed) }
      await expect((await readWallet()).signTransaction(wireOf())).rejects.toThrow(/different account/)
      expect(signTransactions).not.toHaveBeenCalled()
    })

    it('rethrows any other wallet error without retrying', async () => {
      const authorize = vi.fn()
      kit.session = { authorize, signTransactions: vi.fn() }
      const declined = Object.assign(new Error('declined'), { code: -3 })
      kit.mobileWallet = { ...buildMobileWallet(), signTransaction: vi.fn().mockRejectedValue(declined) }
      await expect((await readWallet()).signTransaction(wireOf())).rejects.toBe(declined)
      expect(authorize).not.toHaveBeenCalled()
    })
  })

  it('useWallet reflects a disconnected wallet as an undefined account', async () => {
    kit.mobileWallet = { ...buildMobileWallet(), account: undefined }

    let seen: UseWalletReturn | undefined
    function Reader() {
      seen = useWallet()
      return null
    }

    await render(<Reader />)

    expect(seen?.account).toBeUndefined()
  })

  it('WalletProvider passes cluster, identity and children to the kit provider', async () => {
    const cluster = createSolanaDevnet({ url: 'https://api.devnet.solana.com' })
    const identity = { name: 'stub-app', uri: 'https://example.com' }

    const screen = await render(
      <WalletProvider cluster={cluster} identity={identity}>
        <Text>inside the wallet</Text>
      </WalletProvider>,
    )

    expect(kit.providerProps?.cluster).toBe(cluster)
    expect(kit.providerProps?.identity).toBe(identity)
    expect(screen.getByText('inside the wallet')).toBeTruthy()
  })
})
