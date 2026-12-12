/**
 * Fee modes (`EXPO_PUBLIC_SWAP_FEE_MODE`):
 *  - `match` (default): never worse than jup.ag. The proxy quotes Jupiter's normal route and our own
 *    `/build` route with Jupiter's own fee bps going to Stonklana; we use ours only if the user gets at
 *    least as much, otherwise Jupiter's route (we earn nothing).
 *  - `referral`: Jupiter's referral program, `EXPO_PUBLIC_JUP_REFERRAL_ACCOUNT`, 50..100 bps. Replaces
 *    Jupiter's default fee, so it usually costs the user more than jup.ag.
 *  - `none`: Jupiter's normal route, no Stonklana fee.
 *
 * Swap configuration (spec: docs/superpowers/specs/2026-11-04-stonklana-swaps-design.md).
 *
 * Jupiter requires an integrator fee of 50..255 bps; the app caps it lower so a typo in an env var
 * cannot silently charge users several percent. No referral account => swaps work with NO app fee.
 */
export const FEE_BPS_MIN = 50
export const FEE_BPS_MAX = 100
export const FEE_BPS_DEFAULT = 50

const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/

export type FeeMode = 'match' | 'referral' | 'none'
export const FEE_MODE_DEFAULT: FeeMode = 'match'

export type SwapConfig = {
  feeMode: FeeMode
  /** Proxy origin that serves `/v1/swap/*`; `null` disables swaps (no key is ever shipped in the client). */
  baseUrl: string | null
  /** The owner's Jupiter referral account; used only in `referral` mode; `null` => no app fee is requested. */
  referralAccount: string | null
  /** Integrator fee in bps, clamped to [FEE_BPS_MIN, FEE_BPS_MAX]; meaningful only with a referral account. */
  feeBps: number
}

export function resolveSwapConfig(env: {
  feeMode?: string
  referralAccount?: string
  feeBps?: string
  swapBaseUrl?: string
  snapshotBaseUrl?: string
}): SwapConfig {
  const referral = env.referralAccount?.trim()
  const parsed = Number(env.feeBps?.trim() || FEE_BPS_DEFAULT)
  const feeBps = Number.isFinite(parsed)
    ? Math.round(Math.min(FEE_BPS_MAX, Math.max(FEE_BPS_MIN, parsed)))
    : FEE_BPS_DEFAULT
  const base = (env.swapBaseUrl?.trim() || env.snapshotBaseUrl?.trim() || '').replace(/\/+$/, '')
  if (env.snapshotBaseUrl?.replace(/\/+$/, '') === 'https://api.stonklana.com' && base !== 'https://api.stonklana.com')
    throw new Error('Unexpected production swap origin')
  const mode = env.feeMode?.trim().toLowerCase()
  return {
    feeMode: mode === 'match' || mode === 'referral' || mode === 'none' ? mode : FEE_MODE_DEFAULT,
    baseUrl: base || null,
    referralAccount: referral && BASE58.test(referral) ? referral : null,
    feeBps,
  }
}

// `process.env.EXPO_PUBLIC_*` must be referenced literally for Metro to inline it.
export const swapConfig: SwapConfig = resolveSwapConfig({
  feeMode: process.env.EXPO_PUBLIC_SWAP_FEE_MODE,
  referralAccount: process.env.EXPO_PUBLIC_JUP_REFERRAL_ACCOUNT,
  feeBps: process.env.EXPO_PUBLIC_JUP_FEE_BPS,
  swapBaseUrl: process.env.EXPO_PUBLIC_SWAP_BASE_URL,
  snapshotBaseUrl: process.env.EXPO_PUBLIC_SNAPSHOT_BASE_URL,
})
