import { SnapshotNotFoundError, type SnapshotTransport } from './transport'

/**
 * Plain `fetch` against the proxy. No keys: the snapshot endpoints are unauthenticated reads.
 * Every failure is a rejection (unreachable, non-200, unreadable body); the query layer turns a
 * rejection into the cached-error strip or the cold error state, and the parser rejects a
 * malformed envelope the same way.
 */
export function createHttpTransport(
  baseUrl: string,
  fetchImpl: typeof fetch = (...args) => fetch(...args),
): SnapshotTransport {
  const base = baseUrl.replace(/\/+$/, '')
  return {
    async fetchSnapshot(path, init) {
      const response = await fetchImpl(`${base}${path}`, {
        signal: init?.signal,
        headers: { Accept: 'application/json' },
      })
      if (response.status === 404) throw new SnapshotNotFoundError(path)
      if (!response.ok) throw new Error(`Snapshot request failed: ${response.status}`)
      return response.json()
    },
  }
}
