/**
 * The transport seam. A transport turns a contract path (`/v1/tokenized-stocks`) into the raw,
 * unvalidated JSON the endpoint serves. Everything above it — parsing, hooks, screens — is
 * transport-agnostic, so swapping fixtures for HTTP is a change in `default-transport.ts` only.
 */
export type SnapshotTransport = {
  fetchSnapshot(path: string, init?: { signal?: AbortSignal }): Promise<unknown>
  /**
   * Optional synchronous read, offered only by in-memory transports. It lets the static web
   * export pre-render real content instead of a pending query. Returns undefined when the
   * transport would not succeed (e.g. fail mode) or does not know the path.
   */
  peekSnapshot?(path: string): unknown
}

/** The server answered 404 — e.g. an unsupported stock slug. Not retried, not a transport fault. */
export class SnapshotNotFoundError extends Error {
  constructor(path: string) {
    super(`No snapshot at ${path}`)
    this.name = 'SnapshotNotFoundError'
  }
}

export const snapshotPaths = {
  stonks: '/v1/stonks',
  stonkDetail: (slug: string) => `/v1/stonks/${encodeURIComponent(slug)}`,
  tokenizedStocks: '/v1/tokenized-stocks',
} as const

/** QueryClient `retry` policy: one retry (§5.3), never for a 404 — an unknown slug will not appear later. */
export const snapshotRetry = (failureCount: number, error: unknown) =>
  !(error instanceof SnapshotNotFoundError) && failureCount < 1
