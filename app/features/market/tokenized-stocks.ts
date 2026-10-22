import type { MarketSession, TokenizedStock } from '@/features/snapshot/types'
import { isMissing, sortNullsLast } from './numbers'

/**
 * Premium (+) or discount (-) of the wrapper's Solana price against the underlying equity
 * reference price, in percent. `null` — never zero — when either price is unavailable or the
 * reference is not a positive number.
 */
export function premiumPercent(token: Pick<TokenizedStock, 'price' | 'underlyingPrice'>): number | null {
  const { price, underlyingPrice } = token
  if (isMissing(price) || isMissing(underlyingPrice) || underlyingPrice <= 0) return null
  return (price / underlyingPrice - 1) * 100
}

export const sessionLabels: Record<MarketSession, string> = {
  open: 'Market open',
  closed: 'Market closed',
  halted: 'Trading halted',
  unknown: 'Session unknown',
}

/** Distinct issuers in first-appearance order: the filter chips come from the payload, not a list. */
export function distinctIssuers(tokens: readonly Pick<TokenizedStock, 'issuer'>[]): string[] {
  return [...new Set(tokens.map((token) => token.issuer))]
}

/**
 * Highlight-card rules (each card is omitted when it has no candidate):
 * - Spotlight: the token with the largest known market cap (ties keep payload order).
 * - Top mover: the token with the highest known 24h change, never the spotlight token.
 */
export function selectHighlights(tokens: readonly TokenizedStock[]): {
  spotlight: TokenizedStock | null
  mover: TokenizedStock | null
} {
  const spotlight = sortNullsLast(tokens, (token) => token.marketCap)[0]
  const spotlightFound = spotlight !== undefined && !isMissing(spotlight.marketCap)
  const rest = spotlightFound ? tokens.filter((token) => token !== spotlight) : tokens
  const mover = sortNullsLast(rest, (token) => token.change24h)[0]
  return {
    spotlight: spotlightFound ? spotlight : null,
    mover: mover !== undefined && !isMissing(mover.change24h) ? mover : null,
  }
}
