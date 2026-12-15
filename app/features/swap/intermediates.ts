import type { Order } from './jupiter'
import { USDC_MINT } from './tokens'

export const bridges = new Map([
  [USDC_MINT, { symbol: 'USDC', token22: false }],
  ['JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN', { symbol: 'JUP', token22: false }],
  ['DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263', { symbol: 'BONK', token22: false }],
  ['pumpCmXqMfrsAkQ5r49WcJnRayYRqmXz6ae8H7H9Dfn', { symbol: 'PUMP', token22: true }],
])

export function via(order: Order) {
  const outputs = new Set(order.routeLegs?.map((leg) => leg.output))
  outputs.delete(order.outputMint)
  return [...outputs]
    .map((mint) => bridges.get(mint)?.symbol ?? 'other')
    .sort()
    .join(' + ')
}

// Metadata alone can't authorize an account. Match each pool and the number of
// legs against the transaction, then check the derived account in verifySwap.
export function references(order: Order, accounts: string[], count: number, mint: string) {
  const legs = order.routeLegs
  if (!legs || legs.length !== count || count < 2 || count > 5 || mint === order.inputMint || mint === order.outputMint)
    return 0
  const reached = new Set([order.inputMint])
  const used = new Set<string>()
  let refs = 0
  for (const { input, output, pool } of legs) {
    if (
      !reached.has(input) ||
      used.has(output) ||
      output === order.inputMint ||
      input === order.outputMint ||
      input === output ||
      !accounts.includes(pool) ||
      (output !== order.outputMint && !bridges.has(output))
    )
      return 0
    reached.add(output)
    used.add(input)
    if (input === mint || output === mint) refs++
  }
  if (!reached.delete(order.outputMint) || reached.size > 4 || [...reached].some((key) => !used.has(key))) return 0
  return refs
}
