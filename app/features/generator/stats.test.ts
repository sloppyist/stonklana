import { describe, expect, it } from 'vitest'
import { envelope, stonkDetailPayload, stonksPayload, tokenizedStocksPayload } from '@/features/snapshot/fixtures'
import { imageStats } from './stats'
import { captionLines, valueSize, templates } from './templates'

const at = '2026-12-12T12:00:00.000Z'
const now = Date.parse(at)
const snapshot = <T>(data: T) => envelope('test', data, { generatedAt: at, observedFrom: at })

describe('image stats', () => {
  it('uses the matching wrapper, board order and six preceding daily volumes', () => {
    const detail = snapshot(stonkDetailPayload('spacex')!)
    const board = snapshot(stonksPayload())
    const wrappers = snapshot(tokenizedStocksPayload(at))
    const row = wrappers.data.tokens[0]
    row.mint = detail.data.priceWrapper!.mint
    row.sparkline7d = Array(168).fill(10)
    row.price = 8
    row.marketCap = 42
    row.volume24h = 1200
    const stock = board.data.stocks.find((s) => s.stock.slug === 'spacex')!
    stock.volume24h = 1e15
    stock.pairCount = 17
    detail.data.activity7d = [1, 2, 3, 1, 2, 3, 6]
    const input = { detail, board, wrappers, now }
    const stats = imageStats(input)
    expect(stats.map((s) => s.label)).not.toContain('Week move')
    expect(stats.map((s) => s.value)).toEqual(['$42.00', '$1.2K', '#1', '17', '3.00×'])
    expect(stats.every((s) => s.source === 'CoinGecko' && s.window.includes('2026-12-12 12:00 UTC'))).toBe(true)
    row.sparkline7d.pop()
    detail.data.activity7d = [0, 0, 0, 0, 0, 0, 10]
    board.observedFrom = null
    expect(imageStats(input).map((s) => s.label)).toEqual(['Market cap', '24h volume'])
    expect(imageStats({ ...input, now: now + 120001 })).toEqual([])
  })

  it('never treats drawn chart points as proof of coverage or a missing metric as zero', () => {
    const detail = snapshot(stonkDetailPayload('spacex')!)
    const coin = detail.data.coins[0]
    const input = { detail, now, coinSlug: coin.coin.slug }
    Object.assign(coin, {
      price: null,
      change24h: null,
      volume24h: null,
      marketCap: null,
      holders: null,
      liquidity: null,
      sparkline7d: Array(169).fill(5),
    })
    expect(imageStats(input)).toEqual([])
    detail.data.change24h = -6
    Object.assign(coin, { weekMove: -31, change24h: -31, volume24h: 0, source: 'dexscreener' })
    expect(imageStats(input).map((s) => s.value)).toEqual(['-31.00%', '-25.00 pp', '$0.00'])
    expect(imageStats(input)[0].source).toBe('GeckoTerminal') // Week move is pool OHLCV, not CoinGecko
    expect(imageStats(input).at(-1)?.source).toBe('DexScreener')
    detail.data.priceWrapper = null
    expect(imageStats(input).some((s) => s.label.includes('gap'))).toBe(false)
  })

  it('keeps tiny and large numbers legible alongside a photo or alone', () => {
    const detail = snapshot(stonkDetailPayload('spacex')!)
    const coin = detail.data.coins[0]
    Object.assign(coin, { volume24h: 1e-24, marketCap: 1e100 })
    const values = imageStats({ detail, now, coinSlug: coin.coin.slug })
      .slice(-2)
      .map((s) => s.value)
    expect(values).toEqual(['$1.00e+100', '$1.00e-24'])
    for (const value of values)
      for (const photo of [true, false]) {
        const font = valueSize(value, photo)
        expect(font).toBeGreaterThan(60)
        expect(font * value.length * 0.65).toBeLessThanOrEqual(photo ? 530 : 1060)
      }
    const caption = 'W'.repeat(84)
    expect(captionLines(caption)).toHaveLength(4)
    expect(captionLines(caption).join('')).toBe(caption)
    expect(templates.map((t) => t.name)).toEqual(['Are Ya Winning, Son?', 'Stonks', 'Two Buttons', 'Expanding Brain'])
    expect(templates.every((t) => t.source.length > 0)).toBe(true)
  })
})
