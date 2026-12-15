import {
  assembleBuildTransaction,
  parseBuildPlan,
  unitLimitFromSimulation,
  usesOnlyAllowedPrograms,
  type BuildPlan,
} from './build-tx'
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
  routeLegs?: { input: string; output: string; pool: string }[]
  routeLabels: string[]
  inUsdValue: number | null
  /** Base64 unsigned transaction; `null` for a quote-only request. */
  transaction: string | null
  /** Set when Jupiter could not build the transaction. */
  errorMessage: string | null
  /** Jupiter's reason code when it built no transaction: 1 = not enough of the input token, 2 = not enough SOL for gas, 3 = too small for gasless. */
  errorCode: number | null
  /** Jupiter covers the network fee (the taker lacks SOL) and takes it from the output. */
  gasless: boolean
  /** Fee mode `match` only: which path priced this order (for display and debugging). */
  route: RouteInfo | null
  /** How the signed transaction is landed: Jupiter `/execute`, or our RPC (`/build` transactions). */
  landing: 'execute' | 'rpc'
}

export type RouteInfo = {
  path: 'order' | 'build'
  reason: string
  /** Jupiter's own fee for this pair, in bps, when it reported one. */
  jupiterFeeBps: number | null
  /** What Stonklana charges on this order, in bps (0 on the `order` path). */
  appFeeBps: number
}

const str = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null)
const numOrNull = (v: unknown): number | null => {
  const n = typeof v === 'string' ? Number(v) : v
  return typeof n === 'number' && Number.isFinite(n) ? n : null
}
function big(v: unknown): bigint | null {
  if (typeof v === 'number' && Number.isSafeInteger(v) && v >= 0) return BigInt(v)
  if (typeof v === 'string' && /^\d{1,20}$/.test(v)) return BigInt(v)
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
  const minimum = big(o.otherAmountThreshold)
  if (
    !requestId ||
    !inputMint ||
    !outputMint ||
    inputMint === outputMint ||
    o.swapMode !== 'ExactIn' ||
    !inAmount ||
    !outAmount ||
    !minimum ||
    minimum > outAmount
  )
    throw new SwapApiError('Unreadable quote', null)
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
    minOutAmount: minimum,
    slippageBps: numOrNull(o.slippageBps),
    priceImpactPct: impact,
    feeBps: numOrNull(o.feeBps),
    feeMint: str(o.feeMint) ?? str(platformFee.feeMint),
    feeAmount: big(platformFee.amount),
    router: str(o.router),
    routeLegs: route.map((leg) => {
      const swapInfo = leg?.swapInfo
      return {
        input: str(swapInfo?.inputMint) ?? '',
        output: str(swapInfo?.outputMint) ?? '',
        pool: str(swapInfo?.ammKey) ?? '',
      }
    }),
    routeLabels: labels,
    inUsdValue: numOrNull(o.inUsdValue),
    transaction: str(o.transaction),
    errorMessage:
      str(o.errorMessage) ??
      (o.errorCode !== undefined && !str(o.transaction) && o.taker
        ? `Jupiter could not build this swap (code ${String(o.errorCode)}).`
        : null),
    errorCode: numOrNull(o.errorCode),
    gasless: o.gasless === true,
    route: null,
    landing: 'execute',
  }
}

export type ExecuteResult =
  | { ok: true; signature: string }
  /** `maybeLanded`: the outcome is unknown (never retry); absent/false = known not to have gone through. */
  | { ok: false; signature: string | null; message: string; maybeLanded?: boolean }

/** `/execute` answers `{status: "Success" | "Failed", signature, code, error?}`; unrecognized replies leave the outcome unknown. */
export function parseExecute(json: unknown): ExecuteResult {
  const o = (typeof json === 'object' && json !== null ? json : {}) as Record<string, unknown>
  const signature =
    typeof o.signature === 'string' && /^[1-9A-HJ-NP-Za-km-z]{64,90}$/.test(o.signature) ? o.signature : null
  if (typeof o.status === 'string' && o.status.toLowerCase() === 'success' && signature) return { ok: true, signature }
  const reason =
    str(o.error) ?? str(o.message) ?? (o.code !== undefined ? `Jupiter reported code ${String(o.code)}` : null)
  if (
    o.status === 'Failed' &&
    typeof o.code === 'number' &&
    [-1002, -1003, -1004, -1005, -2002, -2003, -2004].includes(o.code)
  )
    return { ok: false, signature, message: reason ?? 'The swap did not go through.' }
  return { ok: false, signature, maybeLanded: true, message: reason ?? 'The network has not confirmed the outcome.' }
}

export type SwapApi = {
  waitForConfirmation?(signature: string): Promise<ExecuteResult>
  status?(signature: string): Promise<'confirmed' | 'failed' | 'pending'>
  order(request: OrderRequest, signal?: AbortSignal): Promise<Order>
  /** SPL / Token-2022 mint decimals, read server-side. */
  decimals(mint: string): Promise<number>
  execute(input: { signedTransaction: string; requestId: string; via?: Order['landing'] }): Promise<ExecuteResult>
}

const POLL_MS = 2_000
export const LAND_TIMEOUT_MS = 90_000
const sleepFor = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

type Wire = { fetch: typeof fetch; sleep: (ms: number) => Promise<void>; now: () => number }

/** Query for `GET /v1/swap/route` (fee mode match): same as `/order` but never any referral params. */
export function buildRouteQuery(request: OrderRequest): string {
  return buildOrderQuery(request, { referralAccount: null, feeBps: FEE_BPS_MIN })
}

const percent = (bps: number) => `${(bps / 100).toFixed(2)}%`

/** The fee line for fee mode match, from the path that priced the order. */
export function matchFeeLabel(route: RouteInfo | null): string {
  if (!route || route.jupiterFeeBps === null) return 'Jupiter’s standard fee'
  if (route.jupiterFeeBps === 0) return 'None'
  return route.path === 'build'
    ? `${percent(route.appFeeBps)} (same as Jupiter; Stonklana keeps it)`
    : `${percent(route.jupiterFeeBps)} (Jupiter’s standard fee)`
}

type RouteBody = {
  path: 'order' | 'build'
  reason: string
  feeBps: number | null
  order: Record<string, unknown>
  build: null | {
    feeBps: number
    feeMint: string
    outAmount: string
    otherAmountThreshold: string | null
    slippageBps: number | null
    plan: Record<string, unknown> | null
  }
}

const jupiterOnly = (order: Order, route: RouteInfo): Order => ({ ...order, route })

/**
 * Turns the proxy's `/route` answer into an Order. For the `build` path with a taker, the unsigned v0
 * transaction is assembled here; if anything about it looks wrong (unexpected program, simulation
 * fails, unreadable response) the same answer's `/order` transaction is used instead, so a bad
 * build can never cost the user more than path A.
 */
export async function orderFromRoute(
  body: RouteBody,
  taker: string | undefined,
  simulate: (transaction: string) => Promise<number | null>,
): Promise<Order> {
  const a = parseOrder(body.order)
  const base: RouteInfo = { path: 'order', reason: body.reason, jupiterFeeBps: body.feeBps, appFeeBps: 0 }
  if (body.path !== 'build' || !body.build) return jupiterOnly(a, base)
  const b = body.build
  const merged = {
    ...body.order,
    outAmount: b.outAmount,
    otherAmountThreshold: b.otherAmountThreshold,
    slippageBps: b.slippageBps ?? body.order.slippageBps,
    feeBps: b.feeBps,
    feeMint: b.feeMint,
    platformFee: { feeBps: b.feeBps, feeMint: b.feeMint },
    router: 'metis',
    swapType: 'aggregator',
    routePlan: [],
    transaction: null,
    errorCode: undefined,
    errorMessage: undefined,
    gasless: false,
  } as Record<string, unknown>
  const build: RouteInfo = { path: 'build', reason: body.reason, jupiterFeeBps: body.feeBps, appFeeBps: b.feeBps }
  if (!taker || !b.plan) return { ...parseOrder(merged), route: build, landing: 'rpc' }
  try {
    const plan: BuildPlan = parseBuildPlan(b.plan)
    if (!usesOnlyAllowedPrograms(plan)) throw new Error('unexpected program')
    // Same figures as the quote the user is looking at, from this fresh build.
    const priced = {
      ...merged,
      outAmount: (b.plan as { outAmount?: unknown }).outAmount ?? b.outAmount,
      otherAmountThreshold:
        (b.plan as { otherAmountThreshold?: unknown }).otherAmountThreshold ?? merged.otherAmountThreshold,
      routePlan: (b.plan as { routePlan?: unknown }).routePlan ?? [],
      priceImpact: undefined,
      priceImpactPct: (b.plan as { priceImpactPct?: unknown }).priceImpactPct,
    }
    const first = assembleBuildTransaction(plan, taker)
    const units = await simulate(first.transaction)
    if (units === null) throw new Error('simulation failed')
    const sized = assembleBuildTransaction(plan, taker, unitLimitFromSimulation(units))
    return { ...parseOrder({ ...priced, transaction: sized.transaction }), route: build, landing: 'rpc' }
  } catch {
    return jupiterOnly(a, { ...base, reason: 'build-unusable' })
  }
}

async function landViaRpc(base: string, signedTransaction: string, wire: Wire): Promise<ExecuteResult> {
  const sendRes = await wire.fetch(`${base}/v1/swap/send`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ signedTransaction }),
  })
  const sent = (await readJson(sendRes)) as { signature?: unknown; error?: unknown; preflight?: unknown } | null
  if (!sendRes.ok) {
    // 422 + preflight = the network refused it before broadcast; 429 = the proxy refused to forward it.
    if ((sendRes.status === 422 && sent?.preflight === true) || sendRes.status === 429 || sendRes.status === 400) {
      return { ok: false, signature: null, message: describeStatus(sendRes, sent), maybeLanded: false }
    }
    throw new SwapApiError(describeStatus(sendRes, sent), sendRes.status)
  }
  const signature = str(sent?.signature)
  if (!signature) throw new SwapApiError('The network did not confirm receiving the transaction.', sendRes.status)
  return waitForConfirmation(base, signature, wire)
}

async function waitForConfirmation(base: string, signature: string, wire: Wire): Promise<ExecuteResult> {
  const deadline = wire.now() + LAND_TIMEOUT_MS
  while (wire.now() < deadline) {
    await wire.sleep(POLL_MS)
    try {
      const res = await wire.fetch(`${base}/v1/swap/status?signature=${encodeURIComponent(signature)}`)
      const st = (await readJson(res)) as { status?: unknown } | null
      if (res.ok && st?.status === 'confirmed') return { ok: true, signature }
      if (res.ok && st?.status === 'failed') {
        return { ok: false, signature, message: 'The swap failed on-chain. Nothing was swapped.', maybeLanded: false }
      }
    } catch {
      // A flaky poll is not a verdict; keep waiting until the deadline.
    }
  }
  return {
    ok: false,
    signature,
    message: 'Not confirmed yet. The swap may still go through; check the transaction before trying again.',
    maybeLanded: true,
  }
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
  config: Pick<SwapConfig, 'baseUrl' | 'feeMode' | 'referralAccount' | 'feeBps'>,
  fetchImpl: typeof fetch = fetch,
  timing: Partial<Pick<Wire, 'sleep' | 'now'>> = {},
): SwapApi {
  if (!config.baseUrl) throw new Error('Swaps are not configured in this build.')
  const base = config.baseUrl
  const requestFetch = fetchImpl
  fetchImpl = async (url, init) => {
    const controller = new AbortController()
    const cancel = () => controller.abort()
    if (init?.signal?.aborted) cancel()
    init?.signal?.addEventListener('abort', cancel)
    const timeout = setTimeout(cancel, 30000)
    try {
      return await requestFetch(url, { ...init, signal: controller.signal })
    } finally {
      clearTimeout(timeout)
      init?.signal?.removeEventListener('abort', cancel)
    }
  }
  const wire: Wire = { fetch: fetchImpl, sleep: timing.sleep ?? sleepFor, now: timing.now ?? Date.now }
  // Only `referral` mode may send referral params; `none` and `match` never do.
  const orderConfig = {
    referralAccount: config.feeMode === 'referral' ? config.referralAccount : null,
    feeBps: config.feeBps,
  }
  /** Compute units used by a simulated run of the transaction, or `null` when it would fail. */
  const simulate = async (transaction: string): Promise<number | null> => {
    const res = await fetchImpl(`${base}/v1/swap/simulate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ transaction }),
    })
    const out = (await readJson(res)) as { ok?: unknown; unitsConsumed?: unknown } | null
    return res.ok && out?.ok === true && typeof out.unitsConsumed === 'number' ? out.unitsConsumed : null
  }
  return {
    waitForConfirmation: (signature) => waitForConfirmation(base, signature, wire),
    async status(signature) {
      const res = await fetchImpl(base + '/v1/swap/status?signature=' + encodeURIComponent(signature))
      const data = (await readJson(res)) as { status?: unknown } | null
      return res.ok && (data?.status === 'confirmed' || data?.status === 'failed') ? data.status : 'pending'
    },
    async order(request, signal) {
      const checked = (o: Order, raw: Record<string, unknown>) => {
        if (
          o.inputMint !== request.inputMint ||
          o.outputMint !== request.outputMint ||
          o.inAmount !== request.amount ||
          (raw.taker != null && raw.taker !== request.taker)
        )
          throw new SwapApiError('Quote does not match this trade.', null)
        return o
      }
      if (config.feeMode === 'match') {
        const res = await fetchImpl(`${base}/v1/swap/route?${buildRouteQuery(request)}`, { signal })
        const body = await readJson(res)
        if (!res.ok) throw new SwapApiError(describeStatus(res, body), res.status)
        const route = body as RouteBody | null
        if (!route || typeof route !== 'object' || typeof route.order !== 'object' || route.order === null) {
          throw new SwapApiError('Unreadable quote', null)
        }
        if (route.path === 'build' && route.build?.plan) {
          const p = route.build.plan
          if (
            p.inputMint !== request.inputMint ||
            p.outputMint !== request.outputMint ||
            big(p.inAmount) !== request.amount ||
            p.swapMode !== 'ExactIn'
          )
            throw new SwapApiError('Build does not match this trade.', null)
        }
        return checked(await orderFromRoute(route, request.taker, simulate), route.order)
      }
      const res = await fetchImpl(`${base}/v1/swap/order?${buildOrderQuery(request, orderConfig)}`, { signal })
      const body = await readJson(res)
      if (!res.ok) throw new SwapApiError(describeStatus(res, body), res.status)
      return checked(parseOrder(body), body as Record<string, unknown>)
    },
    async decimals(mint) {
      const res = await fetchImpl(`${base}/v1/swap/mint?mint=${encodeURIComponent(mint)}`)
      const body = await readJson(res)
      const decimals = (body as { decimals?: unknown } | null)?.decimals
      if (!res.ok || typeof decimals !== 'number' || !Number.isInteger(decimals) || decimals < 0 || decimals > 255) {
        throw new SwapApiError('Could not read this token’s details.', res.status)
      }
      return decimals
    },
    async execute(input) {
      if (input.via === 'rpc') return landViaRpc(base, input.signedTransaction, wire)
      const res = await fetchImpl(`${base}/v1/swap/execute`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ signedTransaction: input.signedTransaction, requestId: input.requestId }),
      })
      const body = await readJson(res)
      if (!res.ok) {
        throw new SwapApiError(describeStatus(res, body), res.status)
      }
      return parseExecute(body)
    },
  }
}

/** The part of the displayed fee that is Stonklana's, in output-token base units (about; see the spec). */
export function appFeeSummary(
  order: Pick<Order, 'feeBps' | 'feeMint' | 'feeAmount' | 'outputMint' | 'outAmount'>,
  config: Pick<SwapConfig, 'feeMode' | 'referralAccount' | 'feeBps'>,
): { applied: boolean; bps: number; amountOut: bigint | null; exact: boolean } | null {
  if (config.feeMode !== 'referral' || !config.referralAccount) return null
  const bps = Math.round(Math.min(FEE_BPS_MAX, Math.max(FEE_BPS_MIN, config.feeBps)))
  // Jupiter drops the integrator fee (but still returns the order) when the referral token account for
  // the fee mint is missing; the total rate then falls below ours.
  if (order.feeBps !== null && order.feeBps < bps) return { applied: false, bps: 0, amountOut: null, exact: false }
  if (order.feeAmount !== null && order.feeMint === order.outputMint) {
    return { applied: true, bps, amountOut: order.feeAmount, exact: true }
  }
  return { applied: true, bps, amountOut: (order.outAmount * BigInt(bps)) / BigInt(10_000 - bps), exact: false }
}
