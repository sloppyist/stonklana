export const MAX_STARS = 50

// A pair belongs to a specific stock. Symbols alone can collide across pools.
export const stockKey = (slug: string) => `stock/${slug}`
export const pairKey = (stock: string, coin: { mint?: string; coin: { slug: string } }) => `pair/${stock}/${coin.mint ?? coin.coin.slug}`
export const tokenKey = (mint: string) => `token/${mint}`

export function validWatchlist(value: unknown): value is string[] {
  return (
    Array.isArray(value) &&
    value.length <= MAX_STARS &&
    new Set(value).size === value.length &&
    value.every(
      (key) =>
        typeof key === 'string' &&
        /^(?:stock\/[a-z0-9][a-z0-9-]{0,63}|pair\/[a-z0-9][a-z0-9-]{0,63}\/[\w.-]{1,100}|token\/[\w-]{1,64})$/.test(key),
    )
  )
}

// Six completed daily windows plus the live 24h point, so volume is approximate.
export function weekVolume(activity: number[] | null) {
  return activity?.length === 7 ? activity.reduce((sum, value) => sum + value, 0) : null
}

export function chartMove(prices: number[]) {
  const first = prices[0]
  const last = prices.at(-1)
  return prices.length >= 168 && first && first > 0 && last && last > 0 ? (last / first - 1) * 100 : null
}

export function moveText(move: number) {
  return `${move > 0 ? '+' : ''}${move.toFixed(1)}%`
}

export function priceHighlight(week: number | null | undefined, day: number | null | undefined, approximate = false) {
  if (week != null) return `${approximate ? '≈' : ''}${moveText(week)} 7d`
  return day != null ? `${moveText(day)} 24h` : null
}

export function volumeHighlight(row: { activity7d: number[] | null; volume24h: number | null }, format: (v: number) => string) {
  const week = weekVolume(row.activity7d)
  if (week != null) return `≈${format(week)} paired volume 7d`
  return row.volume24h != null ? `${format(row.volume24h)} paired volume 24h` : null
}
