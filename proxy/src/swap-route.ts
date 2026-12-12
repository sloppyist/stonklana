/**
 * Fee mode "match" (spec: docs/superpowers/specs/2026-11-04-stonklana-swaps-design.md).
 *
 * The proxy quotes Jupiter's normal route (`/order`, path A) and, when it can, the same swap through
 * Swap V2 `/build` with OUR platform fee set to exactly the fee Jupiter would charge (path B). B is
 * chosen only if the user receives at least as much as with A, so the user is never worse off than
 * on jup.ag. All of this is pure so it can be tested without a network.
 */

export type RouteReason =
  /** B pays the user strictly more than A, even after our fee. */
  | 'build-better'
  /** B pays the user exactly what A does. */
  | 'build-tie'
  | 'order-better'
  /** Jupiter charges no fee on this pair, so there is nothing to match. */
  | 'zero-fee'
  | 'no-fee-account'
  | 'no-fee-info'
  | 'fee-over-cap'
  | 'build-failed'

export type FeeAccounts = Readonly<Record<string, string>>

const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/

/** `SWAP_FEE_ACCOUNTS=MINT:TOKEN_ACCOUNT,MINT:TOKEN_ACCOUNT`; throws on anything malformed. */
export function parseFeeAccounts(raw: string | undefined): FeeAccounts {
  const out: Record<string, string> = {}
  for (const part of (raw ?? '').split(',')) {
    const entry = part.trim()
    if (!entry) continue
    const [mint, account, ...rest] = entry.split(':').map((s) => s.trim())
    if (rest.length || !mint || !account || !BASE58.test(mint) || !BASE58.test(account)) {
      throw new Error(`SWAP_FEE_ACCOUNTS entries must be MINT:TOKEN_ACCOUNT, got ${entry}`)
    }
    out[mint] = account
  }
  return out
}

/** Jupiter's own platform fee in whole bps for an `/order` body (`platformFee.feeBps`, excludes gasless recoup). */
export function jupiterFeeBps(order: unknown): number | null {
  const fee = (order as { platformFee?: { feeBps?: unknown } } | null)?.platformFee?.feeBps
  return typeof fee === 'number' && Number.isInteger(fee) && fee >= 0 && fee <= 10_000 ? fee : null
}

/**
 * The fee token account must hold the swap's input or output mint (checked by simulation on mainnet,
 * 2026-11-04). Prefer the mint Jupiter itself takes its fee in, then the output, then the input.
 */
export function pickFeeAccount(
  swap: { inputMint: string; outputMint: string },
  jupiterFeeMint: string | null,
  accounts: FeeAccounts,
): { mint: string; account: string } | null {
  const candidates = [jupiterFeeMint, swap.outputMint, swap.inputMint]
  for (const mint of candidates) {
    if (mint === null || (mint !== swap.inputMint && mint !== swap.outputMint)) continue
    const account = accounts[mint]
    if (account) return { mint, account }
  }
  return null
}

const asBig = (v: unknown): bigint | null =>
  typeof v === 'string' && /^\d+$/.test(v) ? BigInt(v) : typeof v === 'number' && Number.isInteger(v) && v >= 0 ? BigInt(v) : null

/**
 * Compared like for like: `/order` `outAmount` (expected output, Jupiter's own fee already taken out) against
 * `/build` `outAmount` (expected output with our platformFeeBps already taken out), both before slippage.
 * Ties go to B: the user gets the same and Stonklana earns the fee Jupiter would otherwise keep.
 */
export function compareOutputs(a: unknown, b: unknown): 'build-better' | 'build-tie' | 'order-better' | null {
  const outA = asBig((a as { outAmount?: unknown } | null)?.outAmount)
  const outB = asBig((b as { outAmount?: unknown } | null)?.outAmount)
  if (outA === null || outB === null) return null
  const minA = asBig((a as { otherAmountThreshold?: unknown }).otherAmountThreshold)
  const minB = asBig((b as { otherAmountThreshold?: unknown }).otherAmountThreshold)
  if (minA === null || minB === null || minA <= 0n || minB <= 0n || minA > outA || minB > outB) return null
  if (minB < minA) return 'order-better'
  return outB > outA ? 'build-better' : outB === outA ? 'build-tie' : 'order-better'
}

export type BuildPlanInput = {
  feeBps: number
  feeAccount: { mint: string; account: string }
}

/** What to ask `/build` for, or why path A is used without asking. */
export function planBuild(
  order: unknown,
  swap: { inputMint: string; outputMint: string },
  accounts: FeeAccounts,
  maxFeeBps: number,
): BuildPlanInput | { reason: Extract<RouteReason, 'zero-fee' | 'no-fee-account' | 'no-fee-info' | 'fee-over-cap'> } {
  const feeBps = jupiterFeeBps(order)
  if (feeBps === null) return { reason: 'no-fee-info' }
  if (feeBps === 0) return { reason: 'zero-fee' }
  if (feeBps > maxFeeBps) return { reason: 'fee-over-cap' }
  const feeMint = (order as { platformFee?: { feeMint?: unknown } }).platformFee?.feeMint
  const feeAccount = pickFeeAccount(swap, typeof feeMint === 'string' ? feeMint : null, accounts)
  return feeAccount ? { feeBps, feeAccount } : { reason: 'no-fee-account' }
}

/** Query for `/build`; `slippageBps` is forwarded so both paths use the user's setting. */
export function buildQueryFor(
  base: URLSearchParams,
  taker: string,
  plan: BuildPlanInput,
): URLSearchParams {
  const out = new URLSearchParams()
  for (const key of ['inputMint', 'outputMint', 'amount', 'slippageBps']) {
    const v = base.get(key)
    if (v !== null) out.set(key, v)
  }
  out.set('taker', taker)
  out.set('platformFeeBps', String(plan.feeBps))
  out.set('feeAccount', plan.feeAccount.account)
  out.set('computeUnitPricePercentile', 'high')
  return out
}

export type RouteBody = {
  path: 'order' | 'build'
  reason: RouteReason
  /** Jupiter's own fee for this pair in bps, when it reported one. */
  feeBps: number | null
  /** Path A, verbatim from Jupiter. */
  order: unknown
  /** Present when B was quoted. `plan` (the raw `/build` body) only for taker-bound requests. */
  build: null | {
    feeBps: number
    feeMint: string
    feeAccount: string
    outAmount: string
    otherAmountThreshold: string | null
    slippageBps: number | null
    plan: unknown | null
  }
}

export function composeRoute(input: {
  order: unknown
  buildBody: unknown | null
  plan: BuildPlanInput | null
  skip: RouteReason | null
  includePlan: boolean
}): RouteBody {
  const feeBps = jupiterFeeBps(input.order)
  const base = { feeBps, order: input.order }
  if (input.skip) return { path: 'order', reason: input.skip, ...base, build: null }
  if (!input.plan || input.buildBody === null) return { path: 'order', reason: 'build-failed', ...base, build: null }
  const verdict = compareOutputs(input.order, input.buildBody)
  if (verdict === null) return { path: 'order', reason: 'build-failed', ...base, build: null }
  const b = input.buildBody as { outAmount: string; otherAmountThreshold?: unknown; slippageBps?: unknown }
  const path = verdict === 'order-better' ? 'order' : 'build'
  return {
    path,
    reason: verdict,
    ...base,
    build:
      path === 'build'
        ? {
            feeBps: input.plan.feeBps,
            feeMint: input.plan.feeAccount.mint,
            feeAccount: input.plan.feeAccount.account,
            outAmount: String(b.outAmount),
            otherAmountThreshold: typeof b.otherAmountThreshold === 'string' ? b.otherAmountThreshold : null,
            slippageBps: typeof b.slippageBps === 'number' ? b.slippageBps : null,
            plan: input.includePlan ? input.buildBody : null,
          }
        : null,
  }
}
