import { describe, expect, it } from 'vitest'
import { snapshotEndpoints } from './client'
import { createFixtureTransport } from './fixture-transport'
import { SnapshotNotFoundError } from './transport'

const now = () => new Date('2026-10-01T12:00:00.000Z')

describe('fixture transport', () => {
  it('serves valid envelopes for all three endpoints', async () => {
    const t = createFixtureTransport({ now })
    expect(snapshotEndpoints.stonks.parse(await t.fetchSnapshot('/v1/stonks')).observedFrom).toBe(now().toISOString())
    expect(snapshotEndpoints.stonkDetail.parse(await t.fetchSnapshot('/v1/stonks/tesla')).data.stock.slug).toBe('tesla')
    const tokenized = snapshotEndpoints.tokenizedStocks.parse(await t.fetchSnapshot('/v1/tokenized-stocks'))
    expect(tokenized.data.tokens).toHaveLength(7)
  })

  it('answers an unknown slug with not-found', async () => {
    await expect(createFixtureTransport().fetchSnapshot('/v1/stonks/nope')).rejects.toBeInstanceOf(
      SnapshotNotFoundError,
    )
  })

  it('fails on demand', async () => {
    const t = createFixtureTransport({ mode: 'fail' })
    await expect(t.fetchSnapshot('/v1/stonks')).rejects.toThrow()
    expect(t.peekSnapshot?.('/v1/stonks')).toBeUndefined()
    t.setMode('ok')
    await expect(t.fetchSnapshot('/v1/stonks')).resolves.toBeDefined()
  })

  it('returns valid empty payloads', async () => {
    const t = createFixtureTransport({ mode: 'empty' })
    const tokenized = snapshotEndpoints.tokenizedStocks.parse(await t.fetchSnapshot('/v1/tokenized-stocks'))
    expect(tokenized.data).toEqual({
      totals: { marketCap: null, volume24h: null, volumeCoverage: { tokensWithData: 0, tokensTotal: 0 } },
      tokens: [],
    })
    expect(snapshotEndpoints.stonks.parse(await t.fetchSnapshot('/v1/stonks')).data.stocks).toEqual([])
    expect(snapshotEndpoints.stonkDetail.parse(await t.fetchSnapshot('/v1/stonks/tesla')).data.coins).toEqual([])
  })

  it('returns a stale observation time and an unknown one', async () => {
    const t = createFixtureTransport({ mode: 'stale', now })
    const stale = snapshotEndpoints.stonks.parse(await t.fetchSnapshot('/v1/stonks'))
    expect(now().getTime() - Date.parse(stale.observedFrom!)).toBe(10 * 60_000)
    t.setMode('unknown-age')
    expect(snapshotEndpoints.stonks.parse(await t.fetchSnapshot('/v1/stonks')).observedFrom).toBeNull()
  })
})
