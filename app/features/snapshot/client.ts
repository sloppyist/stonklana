import { parseEnvelope, parseStonkDetailPayload, parseStonksPayload, parseTokenizedStocksPayload } from './parse'
import { snapshotPaths, type SnapshotTransport } from './transport'

/**
 * The only code that couples a path to its payload parser. A transport yields raw JSON; a parse
 * failure throws `SnapshotParseError`, so malformed data becomes a query error instead of a
 * half-rendered screen.
 */
export const snapshotEndpoints = {
  stonks: {
    path: () => snapshotPaths.stonks,
    parse: (raw: unknown) => parseEnvelope(raw, parseStonksPayload),
  },
  stonkDetail: {
    path: (slug: string) => snapshotPaths.stonkDetail(slug),
    parse: (raw: unknown) => parseEnvelope(raw, parseStonkDetailPayload),
  },
  tokenizedStocks: {
    path: () => snapshotPaths.tokenizedStocks,
    parse: (raw: unknown) => parseEnvelope(raw, parseTokenizedStocksPayload),
  },
} as const

export async function fetchStonks(transport: SnapshotTransport, signal?: AbortSignal) {
  return snapshotEndpoints.stonks.parse(await transport.fetchSnapshot(snapshotEndpoints.stonks.path(), { signal }))
}

export async function fetchStonkDetail(transport: SnapshotTransport, slug: string, signal?: AbortSignal) {
  const { path, parse } = snapshotEndpoints.stonkDetail
  return parse(await transport.fetchSnapshot(path(slug), { signal }))
}

export async function fetchTokenizedStocks(transport: SnapshotTransport, signal?: AbortSignal) {
  const { path, parse } = snapshotEndpoints.tokenizedStocks
  return parse(await transport.fetchSnapshot(path(), { signal }))
}
