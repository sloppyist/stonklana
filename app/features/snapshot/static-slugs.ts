import { mintMapSlugs } from '@/constants/mint-map'

/**
 * The slugs `/stonks/[slug]` is pre-rendered for: the supported universe in `constants/mint-map.json`.
 * Build-time coupling: a stock missing here is a 404 on the web until the next rebuild and redeploy.
 */
export function staticStonkSlugs(): string[] {
  return [...mintMapSlugs]
}

/** The `generateStaticParams` result for `app/stonks/[slug].tsx`. */
export function staticStonkParams(): { slug: string }[] {
  return staticStonkSlugs().map((slug) => ({ slug }))
}
