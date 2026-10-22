import { describe, expect, it } from 'vitest'
import { mintMap } from '@/constants/mint-map'
import { stonkDetailPayload, stonkSlugs } from './fixtures'
import { staticStonkParams, staticStonkSlugs } from './static-slugs'

describe('static stonk pages', () => {
  it('generates exactly the mint map slugs', () => {
    const slugs = mintMap.stocks.map((stock) => stock.slug)
    expect(staticStonkParams()).toEqual(slugs.map((slug) => ({ slug })))
    expect(staticStonkSlugs()).toEqual(slugs)
  })

  it('keeps fixture stocks a subset of the mint map', () => {
    expect(staticStonkSlugs()).toEqual(expect.arrayContaining(stonkSlugs))
  })

  it('serves a detail envelope for every exported slug', () => {
    for (const slug of staticStonkSlugs()) expect(stonkDetailPayload(slug), slug).not.toBeNull()
    expect(stonkDetailPayload('not-in-the-map')).toBeNull()
  })
})
