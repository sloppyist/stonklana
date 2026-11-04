import { FEE_BPS_MAX, FEE_BPS_MIN, type SwapConfig } from './config'

/** Jupiter Swap V2 (`/order` + `/execute`) through the Stonklana proxy, which holds the API key. */
export class SwapApiError extends Error {
  constructor(
    message: string,
    readonly status: number | null,
    readonly code: number | null = null,
  ) {
    super(message)
    this.name = 'SwapApiError'
  }
}

export type OrderRequest = {
  inputMint: string
  outputMint: string
  /** Base units of the input token. */
  amount: bigint
  /** Wallet that will sign; omitted for a quote-only request (no transaction is built). */
  taker?: string
}

/**
 * Query for `GET /v1/swap/order`. Fee params are present only when a referral account is configured,
 * and the fee is clamped to the app's cap, so an unset env can never request a fee.
 */
export function buildOrderQuery(request: OrderRequest, config: Pick<SwapConfig, 'referralAccount' | 'feeBps'>): string {
  const q = new URLSearchParams({
    inputMint: request.inputMint,
    outputMint: request.outputMint,
    amount: request.amount.toString(),
  })
  if (request.taker) q.set('taker', request.taker)
  if (config.referralAccount) {
    q.set('referralAccount', config.referralAccount)
    q.set('referralFee', String(Math.round(Math.min(FEE_BPS_MAX, Math.max(FEE_BPS_MIN, config.feeBps)))))
  }
  return q.toString()
}

export type Order = {
  requestId: string
  inputMint: string
  outputMint: string
  inAmount: bigint
  outAmount: bigint
  /** Worst-case output after slippage. */
  minOutAmount: bigint
  slippageBps: number | null
  /** Percent; negative = worse than the reference price. `null` when Jupiter gave none. */
  priceImpactPct: number | null
  /** Total fee rate Jupiter reports for this order (includes any integrator fee). */
  feeBps: number | null
  feeMint: string | null
  /** Fee amount in `feeMint` base units, when Jupiter reports it. */
  feeAmount: bigint | null
  router: string | null
  routeLabels: string[]
  inUsdValue: number | null
  /** Base64 unsigned transaction; `null` for a quote-only request. */
  transaction: string | null
  /** Set when Jupiter could not build the transaction. */
  errorMessage: string | null
}

const str = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null)
const numOrNull = (v: unknown): number | null => {
  const n = typeof v === 'string' ? Number(v) : v
  return typeof n === 'number' && Number.isFinite(n) ? n : null
}
function big(v: unknown): bigint | null {
  if (typeof v === 'number' && Number.isInteger(v) && v >= 0) return BigInt(v)
  if (typeof v === 'string' && /^\d+$/.test(v)) return BigInt(v)
  return null
}

export function parseOrder(json: unknown): Order {
  if (typeof json !== 'object' || json === null) throw new SwapApiError('Unreadable quote', null)
  const o = json as Record<string, unknown>
  if (typeof o.error === 'string') throw new SwapApiError(o.error, null, numOrNull(o.code))
  const requestId = str(o.requestId)
  const inAmount = big(o.inAmount)
  const outAmount = big(o.outAmount)
  const inputMint = str(o.inputMint)
  const outputMint = str(o.outputMint)
  if (!requestId || inAmount === null || outAmount === null) throw new SwapApiError('Unreadable quote', null)
  const platformFee = (typeof o.platformFee === 'object' && o.platformFee !== null ? o.platformFee : {}) as Record<
    string,
    unknown
  >
  const route = Array.isArray(o.routePlan) ? o.routePlan : []
  const labels = route
    .map((leg) => str(((leg as Record<string, unknown>)?.swapInfo as Record<string, unknown> | undefined)?.label))
    .filter((label): label is string => label !== null)
  // `priceImpact` is already a percent; `priceImpactPct` is the same figure as a fraction (see fixtures).
  const impact =
    numOrNull(o.priceImpact) ?? (numOrNull(o.priceImpactPct) !== null ? numOrNull(o.priceImpactPct)! * 100 : null)
  return {
    requestId,
    inputMint: inputMint ?? '',
    outputMint: outputMint ?? '',
    inAmount,
    outAmount,
    minOutAmount: big(o.otherAmountThreshold) ?? outAmount,
    slippageBps: numOrNull(o.slippageBps),
    priceImpactPct: impact,
    feeBps: numOrNull(o.feeBps),
    feeMint: str(o.feeMint) ?? str(platformFee.feeMint),
    feeAmount: big(platformFee.amount),
    router: str(o.router),
    routeLabels: labels,
    inUsdValue: numOrNull(o.inUsdValue),
    transaction: str(o.transaction),
    errorMessage:
      str(o.errorMessage) ??
      (o.errorCode !== undefined && !str(o.transaction) && o.taker
        ? `Jupiter could not build this swap (code ${String(o.errorCode)}).`
        : null),
  }
}

export type ExecuteResult = { ok: true; signature: string } | { ok: false; signature: string | null; message: string }

/** `/execute` answers `{status: "Success" | "Failed", signature, code, error?}`; anything else is treated as failed. */
export function parseExecute(json: unknown): ExecuteResult {
  const o = (typeof json === 'object' && json !== null ? json : {}) as Record<string, unknown>
  const signature = str(o.signature)
  if (typeof o.status === 'string' && o.status.toLowerCase() === 'success' && signature) return { ok: true, signature }
  const reason =
    str(o.error) ?? str(o.message) ?? (o.code !== undefined ? `Jupiter reported code ${String(o.code)}` : null)
  return { ok: false, signature, message: reason ?? 'The swap did not go through.' }
}

export type SwapApi = {
  order(request: OrderRequest, signal?: AbortSignal): Promise<Order>
  /** SPL / Token-2022 mint decimals, read server-side. */
  decimals(mint: string): Promise<number>
  execute(input: { signedTransaction: string; requestId: string }): Promise<ExecuteResult>
}

async function readJson(res: Response): Promise<unknown> {
  try {
    return await res.json()
  } catch {
    return null
  }
}

const describeStatus = (res: Response, body: unknown): string => {
  const error = (body as { error?: unknown } | null)?.error
  if (typeof error === 'string') return error
  if (res.status === 429) return 'Too many requests. Wait a moment and try again.'
  return `Swap service error (${res.status}).`
}

export function createSwapApi(
  config: Pick<SwapConfig, 'baseUrl' | 'referralAccount' | 'feeBps'>,
  fetchImpl: typeof fetch = fetch,
): SwapApi {
  if (!config.baseUrl) throw new Error('Swaps are not configured in this build.')
  const base = config.baseUrl
  return {
    async order(request, signal) {
      const res = await fetchImpl(`${base}/v1/swap/order?${buildOrderQuery(request, config)}`, { signal })
      const body = await readJson(res)
      if (!res.ok) throw new SwapApiError(describeStatus(res, body), res.status)
      return parseOrder(body)
    },
    async decimals(mint) {
      const res = await fetchImpl(`${base}/v1/swap/mint?mint=${encodeURIComponent(mint)}`)
      const body = await readJson(res)
      const decimals = (body as { decimals?: unknown } | null)?.decimals
      if (!res.ok || typeof decimals !== 'number' || !Number.isInteger(decimals)) {
        throw new SwapApiError('Could not read this token’s details.', res.status)
      }
      return decimals
    },
    async execute(input) {
      const res = await fetchImpl(`${base}/v1/swap/execute`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(input),
      })
      const body = await readJson(res)
      if (!res.ok && (body === null || typeof body !== 'object' || !('status' in body))) {
        throw new SwapApiError(describeStatus(res, body), res.status)
      }
      return parseExecute(body)
    },
  }
}

/** The part of the displayed fee that is Stonklana's, in output-token base units (about; see the spec). */
export function appFeeSummary(
  order: Pick<Order, 'feeBps' | 'feeMint' | 'feeAmount' | 'outputMint' | 'outAmount'>,
  config: Pick<SwapConfig, 'referralAccount' | 'feeBps'>,
): { applied: boolean; bps: number; amountOut: bigint | null; exact: boolean } | null {
  if (!config.referralAccount) return null
  const bps = Math.round(Math.min(FEE_BPS_MAX, Math.max(FEE_BPS_MIN, config.feeBps)))
  // Jupiter drops the integrator fee (but still returns the order) when the referral token account for
  // the fee mint is missing; the total rate then falls below ours.
  if (order.feeBps !== null && order.feeBps < bps) return { applied: false, bps: 0, amountOut: null, exact: false }
  if (order.feeAmount !== null && order.feeMint === order.outputMint) {
    return { applied: true, bps, amountOut: order.feeAmount, exact: true }
  }
  return { applied: true, bps, amountOut: (order.outAmount * BigInt(bps)) / BigInt(10_000 - bps), exact: false }
}
