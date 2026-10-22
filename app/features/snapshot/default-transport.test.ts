import { describe, expect, it, vi } from 'vitest'
import { SnapshotConfigError, selectTransport } from './default-transport'
import { parseFixtureMode } from './modes'

describe('selectTransport', () => {
  it('uses HTTP when a base URL is set, even if a fixture mode is also set', async () => {
    const fetchMock = vi.fn(async () => new Response('{}'))
    vi.stubGlobal('fetch', fetchMock)
    try {
      const transport = selectTransport({ baseUrl: 'http://localhost:8788/', fixtureMode: 'ok' })
      expect(transport.peekSnapshot).toBeUndefined()
      await transport.fetchSnapshot('/v1/stonks')
      expect(fetchMock).toHaveBeenCalledWith('http://localhost:8788/v1/stonks', expect.anything())
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('serves fixtures only when a mode is explicitly set', async () => {
    const transport = selectTransport({ baseUrl: null, fixtureMode: 'stale' })
    expect(await transport.fetchSnapshot('/v1/stonks')).toMatchObject({ snapshotId: expect.any(String) })
  })

  it('rejects with a config error, not fixture data, when nothing is configured', async () => {
    const transport = selectTransport({ baseUrl: null, fixtureMode: undefined })
    await expect(transport.fetchSnapshot('/v1/stonks')).rejects.toBeInstanceOf(SnapshotConfigError)
    expect(transport.peekSnapshot).toBeUndefined()
  })

  it('treats an unrecognised fixture mode as unset', () => {
    expect(parseFixtureMode('stael')).toBeUndefined()
    expect(parseFixtureMode(undefined)).toBeUndefined()
    expect(parseFixtureMode('fail')).toBe('fail')
  })
})
