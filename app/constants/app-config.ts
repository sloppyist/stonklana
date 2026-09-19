import { createSolanaDevnet, createSolanaMainnet, SolanaCluster } from '@wallet-ui/core'
import type { AppIdentity } from '@/features/wallet/wallet-types'

export class AppConfig {
  static identity: AppIdentity = { name: 'Stonklana' }
  static networks: SolanaCluster[] = [
    createSolanaMainnet({ url: 'https://api.mainnet-beta.solana.com' }),
    createSolanaDevnet({ url: 'https://api.devnet.solana.com' }),
  ]
  static coingeckoBaseUrl = 'https://www.coingecko.com'
}
