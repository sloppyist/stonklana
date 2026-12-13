import { describe, expect, it } from 'vitest'
import { mintMap, resolveStonkSlug } from './mint-map'

const BASE58_MINT = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

describe('mint map', () => {
  const wrappers = mintMap.stocks.flatMap((stock) => stock.wrappers)

  it('is versioned and carries the build-time coupling note', () => {
    expect(mintMap.version).toBeGreaterThanOrEqual(1)
    expect(mintMap.notes).toMatch(/rebuild and redeploy/)
  })

  it('has unique, url-safe slugs', () => {
    const slugs = mintMap.stocks.map((stock) => stock.slug)
    expect(new Set(slugs).size).toBe(slugs.length)
    for (const slug of slugs) expect(slug).toMatch(SLUG)
  })

  it('has unique, base58 mints', () => {
    const mints = wrappers.map((wrapper) => wrapper.mint)
    expect(new Set(mints).size).toBe(mints.length)
    for (const mint of mints) expect(mint).toMatch(BASE58_MINT)
  })

  it('gives every stock a name, ticker and at least one wrapper', () => {
    for (const stock of mintMap.stocks) {
      expect(stock.name, stock.slug).not.toBe('')
      expect(stock.ticker, stock.slug).not.toBe('')
      expect(stock.wrappers.length, stock.slug).toBeGreaterThanOrEqual(1)
    }
  })

  it('names an issuer and symbol on every wrapper', () => {
    for (const wrapper of wrappers) {
      expect(wrapper.issuer.trim(), wrapper.mint).not.toBe('')
      expect(wrapper.symbol.trim(), wrapper.mint).not.toBe('')
    }
  })

  it('records at least two independent verification sources per mint', () => {
    for (const wrapper of wrappers) expect(wrapper.verifiedBy.length, wrapper.mint).toBeGreaterThanOrEqual(2)
  })

  it('keeps several wrappers of one stock as distinct entries', () => {
    const nvidia = mintMap.stocks.find((stock) => stock.slug === 'nvidia')
    expect(nvidia?.wrappers.map((wrapper) => wrapper.issuer)).toEqual(['xStocks', 'Ondo'])
  })

  it('covers the issuers the Tokenized Stocks filter needs', () => {
    const issuers = new Set(wrappers.map((wrapper) => wrapper.issuer))
    expect(issuers).toContain('xStocks')
    expect(issuers).toContain('Ondo')
    expect(issuers).toContain('PreStocks')
  })

  it('has no equity reference symbol for pre-IPO stocks', () => {
    const preIpo = mintMap.stocks.filter((stock) => stock.wrappers.every((wrapper) => wrapper.issuer === 'PreStocks'))
    expect(preIpo.length).toBeGreaterThan(0)
    for (const stock of preIpo) expect(stock.equitySymbol, stock.slug).toBeNull()
  })
})

describe('resolveStonkSlug (UX audit U-09)', () => {
  it('maps slugs, tickers and wrapper symbols in any case to the canonical slug', () => {
    expect(resolveStonkSlug('nvidia')).toBe('nvidia')
    expect(resolveStonkSlug('nvda')).toBe('nvidia')
    expect(resolveStonkSlug('TSLA')).toBe('tesla')
    expect(resolveStonkSlug('gme')).toBe('gamestop')
    expect(resolveStonkSlug('NVDAx')).toBe('nvidia')
  })
  it('leaves unknown values unresolved', () => {
    expect(resolveStonkSlug('zzzz')).toBeUndefined()
    expect(resolveStonkSlug(undefined)).toBeUndefined()
  })
  it('never lets a ticker shadow another stock’s slug', () => {
    const slugs = new Set(mintMap.stocks.map((stock) => stock.slug))
    for (const stock of mintMap.stocks) {
      const ticker = stock.ticker.toLowerCase()
      if (slugs.has(ticker)) expect(ticker).toBe(stock.slug)
    }
  })
})
