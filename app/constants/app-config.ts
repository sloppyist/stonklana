import { createSolanaMainnet, SolanaCluster } from '@wallet-ui/core'
import type { AppIdentity } from '@/features/wallet/wallet-types'
import { parseFixtureMode } from '@/features/snapshot/modes'

export class AppConfig {
  static identity: AppIdentity = { name: 'Stonklana' }
  static networks: SolanaCluster[] = [createSolanaMainnet({ url: 'https://api.mainnet-beta.solana.com' })]
  static coingeckoBaseUrl = 'https://www.coingecko.com'
  /** Snapshot proxy origin (spec §5.5). Unset means "serve the bundled fixtures". */
  static snapshotBaseUrl: string | null = process.env.EXPO_PUBLIC_SNAPSHOT_BASE_URL || null
  /** Fixture behaviour when no proxy is configured: ok | fail | empty | stale | unknown-age. */
  static snapshotFixtureMode = parseFixtureMode(process.env.EXPO_PUBLIC_SNAPSHOT_FIXTURE_MODE)
}
