import { SnapshotNotFoundError, type SnapshotTransport } from './transport'

/** A request that has not fully answered (headers and body) by now is a transport failure. */
export const DEFAULT_REQUEST_TIMEOUT_MS = 15_000

/**
 * Plain `fetch` against the proxy. No keys: the snapshot endpoints are unauthenticated reads.
 * Every failure is a rejection (unreachable, non-200, unreadable body); the query layer turns a
 * rejection into the cached-error strip or the cold error state, and the parser rejects a
 * malformed envelope the same way. A server that accepts the connection but never answers is
 * aborted after `timeoutMs`, so the query settles instead of retrying forever.
 */
export function createHttpTransport(
  baseUrl: string,
  fetchImpl: typeof fetch = (...args) => fetch(...args),
  timeoutMs: number = DEFAULT_REQUEST_TIMEOUT_MS,
): SnapshotTransport {
  const base = baseUrl.replace(/\/+$/, '')
  return {
    async fetchSnapshot(path, init) {
      const controller = new AbortController()
      let timedOut = false
      const timer = setTimeout(() => {
        timedOut = true
        controller.abort()
      }, timeoutMs)
      // The caller's own cancellation (query unmount/cancel) aborts the same request.
      const callerSignal = init?.signal
      const forward = () => controller.abort()
      if (callerSignal?.aborted) controller.abort()
      else callerSignal?.addEventListener('abort', forward, { once: true })
      try {
        const response = await fetchImpl(`${base}${path}`, {
          signal: controller.signal,
          headers: { Accept: 'application/json' },
        })
        if (response.status === 404) throw new SnapshotNotFoundError(path)
        if (!response.ok) throw new Error(`Snapshot request failed: ${response.status}`)
        return await response.json()
      } catch (error) {
        if (timedOut) throw new Error(`Snapshot request timed out after ${timeoutMs}ms`)
        throw error
      } finally {
        clearTimeout(timer)
        callerSignal?.removeEventListener('abort', forward)
      }
    },
  }
}
