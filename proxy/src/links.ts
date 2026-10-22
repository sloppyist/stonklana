/**
 * Outbound CoinGecko links. A URL is only ever produced from a `VerifiedCoinPage`, a value that
 * can only be created by `verifyCoinPage` below, which demands that CoinGecko's own API returned
 * a row with exactly the id the mint map names (and, when GeckoTerminal also reported an id for
 * the mint, that it agrees). There is no other path from a string to a URL: an id that the API did
 * not confirm yields `null` (no link-out) rather than a guessed page that may 404.
 */
declare const verified: unique symbol

export type VerifiedCoinPage = { readonly [verified]: true; readonly slug: string }

const SLUG = /^[a-z0-9][a-z0-9._-]*$/

export type CoinPageEvidence = {
  /** Id the curated mint map names for this wrapper. */
  mapId: string | null
  /** `id` of the /coins/markets row CoinGecko returned for it (null if none came back). */
  apiId: string | null
  /** `web_slug` CoinGecko returned on that row, when it supplies one: the page slug it reports. */
  apiWebSlug: string | null
  /** `coingecko_coin_id` GeckoTerminal reported for the mint, if it returned the token. */
  gtCoinId: string | null
}

export function verifyCoinPage(e: CoinPageEvidence): VerifiedCoinPage | null {
  if (!e.mapId || !e.apiId || e.apiId !== e.mapId) return null
  if (e.gtCoinId !== null && e.gtCoinId !== e.mapId) return null
  const slug = e.apiWebSlug ?? e.apiId
  if (!SLUG.test(slug)) return null
  return { slug } as VerifiedCoinPage
}

export function coingeckoUrl(page: VerifiedCoinPage): string {
  return `https://www.coingecko.com/en/coins/${encodeURIComponent(page.slug)}`
}
