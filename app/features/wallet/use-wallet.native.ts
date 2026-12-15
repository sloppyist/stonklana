import {
  getAddressDecoder,
  getBase64Encoder,
  getTransactionDecoder,
  getTransactionEncoder,
  type Transaction,
} from '@solana/kit'
import { transact, useMobileWallet } from '@wallet-ui/react-native-kit'
import type { SolanaClusterId } from '@wallet-ui/core'
import type { UseWalletReturn } from './wallet-types'

/** MWA `ERROR_AUTHORIZATION_FAILED`. Matched by code: the error class may not be the one this bundle imports. */
const AUTHORIZATION_FAILED = -1

function isAuthorizationFailed(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: unknown }).code === AUTHORIZATION_FAILED
}

// Pass-through to Mobile Wallet Adapter. The kit's return value is reshaped
// onto the platform-neutral contract: the members line up one-to-one, and the
// seam's `AppIdentity`/`WalletAccount` are structurally identical to the kit's,
// so the only cast is the MWA `Chain` onto the narrower `SolanaClusterId`.
export function useWallet(): UseWalletReturn {
  const wallet = useMobileWallet()

  // Phantom refuses to reauthorize a stored auth token for an app whose identity it cannot verify
  // (any debug build, and a release build until stonklana.com serves its Digital Asset Links), and
  // the kit's own retry does not recover. So on that error, authorize afresh in a new session (the
  // wallet shows its connect prompt) and sign there, but only for the account the user connected.
  async function signWithFreshAuthorization(transaction: Transaction): Promise<Transaction> {
    return await transact(async (session) => {
      const { accounts } = await session.authorize({ chain: wallet.chain, identity: wallet.identity })
      const expected = wallet.account?.address
      const authorized = accounts.map((a) => getAddressDecoder().decode(getBase64Encoder().encode(a.address)))
      if (!expected || !authorized.includes(expected))
        throw new Error('The wallet authorized a different account. Reconnect your wallet and try again.')
      const [signed] = await session.signTransactions({ transactions: [transaction] })
      return signed!
    })
  }

  return {
    account: wallet.account,
    chain: wallet.chain as SolanaClusterId,
    client: wallet.client,
    identity: wallet.identity,
    connect: wallet.connect,
    disconnect: wallet.disconnect,
    sendTransactions: wallet.sendTransactions,
    signIn: wallet.signIn,
    signMessages: wallet.signMessages,
    signAndSendWire: async (bytes) => {
      const transaction = getTransactionDecoder().decode(bytes)
      if (
        !wallet.account ||
        transaction.signatures[wallet.account.address] !== null ||
        Object.keys(transaction.signatures).length !== 1
      )
        throw new Error('Wallet changed')
      // A disconnect after approval can lose the response. Do not retry.
      return Uint8Array.from(await wallet.signAndSendTransactions(transaction, 0n))
    },
    signTransaction: async (bytes) => {
      const transaction = getTransactionDecoder().decode(bytes)
      let signed: Transaction
      try {
        signed = await wallet.signTransaction(transaction)
      } catch (error) {
        if (!isAuthorizationFailed(error)) throw error
        signed = await signWithFreshAuthorization(transaction)
      }
      return new Uint8Array(getTransactionEncoder().encode(signed))
    },
  }
}
