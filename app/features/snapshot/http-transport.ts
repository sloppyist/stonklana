import { SnapshotNotFoundError, type SnapshotTransport } from './transport'

/** Plain `fetch` against the proxy. No keys: the snapshot endpoints are unauthenticated reads. */
export function createHttpTransport(baseUrl: string): SnapshotTransport {
  const base = baseUrl.replace(/\/+$/, '')
  return {
    async fetchSnapshot(path, init) {
      const response = await fetch(`${base}${path}`, { signal: init?.signal, headers: { Accept: 'application/json' } })
      if (response.status === 404) throw new SnapshotNotFoundError(path)
      if (!response.ok) throw new Error(`Snapshot request failed: ${response.status}`)
      return response.json()
    },
  }
}
