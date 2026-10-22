import { stonksPayload } from './fixtures'

/**
 * The slugs `/stonks/[slug]` is pre-rendered for. Today they come from the fixtures; the mint-map
 * ticket swaps this to the supported universe, and the route does not change.
 */
export function staticStonkSlugs(): string[] {
  return stonksPayload().stocks.map((entry) => entry.stock.slug)
}
