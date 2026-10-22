import { createSolanaMainnet, SolanaCluster } from '@wallet-ui/core'
import type { AppIdentity } from '@/features/wallet/wallet-types'
import { parseFixtureMode } from '@/features/snapshot/modes'

export class AppConfig {
  static identity: AppIdentity = { name: 'Stonklana' }
  static networks: SolanaCluster[] = [createSolanaMainnet({ url: 'https://api.mainnet-beta.solana.com' })]
  static coingeckoBaseUrl = 'https://www.coingecko.com'
  /** Snapshot proxy origin (spec §5.5). Required in every real build; see `default-transport.ts`. */
  static snapshotBaseUrl: string | null = process.env.EXPO_PUBLIC_SNAPSHOT_BASE_URL || null
  /** Demo/test only: bundled fixtures in this mode (ok | fail | empty | stale | unknown-age). Ignored when a base URL is set. */
  static snapshotFixtureMode = parseFixtureMode(process.env.EXPO_PUBLIC_SNAPSHOT_FIXTURE_MODE)
}
