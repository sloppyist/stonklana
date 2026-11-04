/**
 * Liquidity-honesty gate (feature map F7.2): the app must not route someone into a trade the numbers
 * already say is bad without saying so. `warn` needs an explicit confirm; `block` cannot be confirmed.
 */
export const IMPACT_WARN_PCT = 2
export const IMPACT_BLOCK_PCT = 10
export const THIN_LIQUIDITY_USD = 25_000
export const TRADE_SHARE_WARN = 0.05
export const TRADE_SHARE_BLOCK = 0.25

export type GateLevel = 'ok' | 'warn' | 'block'
export type Gate = { level: GateLevel; reasons: string[] }

export function assessSwap(input: {
  /** Jupiter's price impact in percent (sign ignored: a large gain also means the quote is off). `null` = not provided. */
  impactPct: number | null
  /** USD value of what is being swapped, when known. */
  tradeUsd: number | null
  /** Snapshot liquidity of the memecoin's main pool, when known. */
  liquidityUsd: number | null
}): Gate {
  const reasons: string[] = []
  let level: GateLevel = 'ok'
  const raise = (to: GateLevel, why: string) => {
    reasons.push(why)
    if (to === 'block' || level === 'ok') level = to
  }
  const { impactPct, tradeUsd, liquidityUsd } = input
  if (impactPct === null || !Number.isFinite(impactPct)) {
    raise('warn', 'Price impact is unavailable for this quote.')
  } else {
    const impact = Math.abs(impactPct)
    if (impact >= IMPACT_BLOCK_PCT) {
      raise('block', `Price impact is ${impact.toFixed(2)}%. Swaps this lossy are blocked; try a smaller amount.`)
    } else if (impact > IMPACT_WARN_PCT) {
      raise('warn', `Price impact is ${impact.toFixed(2)}%: you would receive noticeably less than the market price.`)
    }
  }
  if (liquidityUsd !== null && Number.isFinite(liquidityUsd)) {
    if (tradeUsd !== null && Number.isFinite(tradeUsd) && liquidityUsd > 0) {
      const share = tradeUsd / liquidityUsd
      if (share >= TRADE_SHARE_BLOCK) {
        raise(
          'block',
          `This trade is ${Math.round(share * 100)}% of the pool’s liquidity. Blocked; try a smaller amount.`,
        )
      } else if (share > TRADE_SHARE_WARN) {
        raise('warn', `This trade is ${Math.round(share * 100)}% of the pool’s liquidity.`)
      }
    }
    if (liquidityUsd < THIN_LIQUIDITY_USD) {
      raise('warn', 'Liquidity is thin: prices can move sharply and you may not be able to sell later.')
    }
  }
  return { level, reasons }
}
