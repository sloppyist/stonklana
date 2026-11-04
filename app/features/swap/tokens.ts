export const SOL_MINT = 'So11111111111111111111111111111111111111112'
export const USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'

export type PayToken = 'SOL' | 'USDC'
export const PAY_TOKENS: Record<PayToken, { mint: string; decimals: number; symbol: PayToken }> = {
  SOL: { mint: SOL_MINT, decimals: 9, symbol: 'SOL' },
  USDC: { mint: USDC_MINT, decimals: 6, symbol: 'USDC' },
}

/** What a Buy/Sell button hands the sheet. `liquidityUsd` is the snapshot's figure, used by the honesty gate. */
export type SwapTarget = {
  mint: string
  symbol: string
  name: string
  liquidityUsd?: number | null
}

const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/
export const isMint = (value: unknown): value is string => typeof value === 'string' && BASE58.test(value)

/** A mint carried on a snapshot asset or row, when the contract provides one (wrappers do; paired memecoins only once the contract adds it). */
export function mintOf(...sources: object[]): string | null {
  for (const source of sources) {
    const mint = (source as { mint?: unknown }).mint
    if (isMint(mint)) return mint
  }
  return null
}

const cache = new Map<string, number>()
cache.set(SOL_MINT, 9)
cache.set(USDC_MINT, 6)

/** Mint decimals via the swap API (server-side RPC); SOL/USDC are known, everything else is cached for the session. */
export async function fetchMintDecimals(read: (mint: string) => Promise<number>, mint: string): Promise<number> {
  const known = cache.get(mint)
  if (known !== undefined) return known
  const decimals = await read(mint)
  cache.set(mint, decimals)
  return decimals
}
