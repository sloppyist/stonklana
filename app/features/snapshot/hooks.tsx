import { useQuery } from '@tanstack/react-query'
import { createContext, useContext, type PropsWithChildren } from 'react'
import { fetchStonkDetail, fetchStonks, fetchTokenizedStocks, snapshotEndpoints } from './client'
import { getDefaultTransport } from './default-transport'
import { pollingOptions } from './polling'
import type { SnapshotTransport } from './transport'
import { useScreenFocused } from './use-screen-focused'

const TransportContext = createContext<SnapshotTransport | null>(null)

/** Overrides the transport for a subtree (tests, storybook-style demos). Defaults to the app's. */
export function SnapshotTransportProvider({
  transport,
  children,
}: PropsWithChildren<{ transport: SnapshotTransport }>) {
  return <TransportContext.Provider value={transport}>{children}</TransportContext.Provider>
}

export function useTransport(): SnapshotTransport {
  return useContext(TransportContext) ?? getDefaultTransport()
}

/** Seeds the cache from an in-memory transport so the static export pre-renders real content. */
function seed<T>(transport: SnapshotTransport, path: string, parse: (raw: unknown) => T) {
  return {
    initialData: (): T | undefined => {
      const raw = transport.peekSnapshot?.(path)
      if (raw === undefined) return undefined
      try {
        return parse(raw)
      } catch {
        return undefined
      }
    },
    // Epoch marks the seed stale, so the client still fetches on mount.
    initialDataUpdatedAt: 0,
  }
}

/** `['stonks']` — the Stonks list envelope. */
export function useStonks() {
  const transport = useTransport()
  const { path, parse } = snapshotEndpoints.stonks
  const polling = pollingOptions(useScreenFocused())
  return useQuery({
    queryKey: ['stonks'],
    queryFn: ({ signal }) => fetchStonks(transport, signal),
    ...polling,
    ...seed(transport, path(), parse),
  })
}

/** `['stonk', slug]` — one stock's detail envelope; rejects with `SnapshotNotFoundError` for an unknown slug. */
export function useStonkDetail(slug: string) {
  const transport = useTransport()
  const { path, parse } = snapshotEndpoints.stonkDetail
  const polling = pollingOptions(useScreenFocused())
  return useQuery({
    queryKey: ['stonk', slug],
    queryFn: ({ signal }) => fetchStonkDetail(transport, slug, signal),
    ...polling,
    ...seed(transport, path(slug), parse),
  })
}

/** `['tokenized-stocks']` — the Tokenized Stocks envelope. Sort/search/filter are not in the key. */
export function useTokenizedStocks() {
  const transport = useTransport()
  const { path, parse } = snapshotEndpoints.tokenizedStocks
  const polling = pollingOptions(useScreenFocused())
  return useQuery({
    queryKey: ['tokenized-stocks'],
    queryFn: ({ signal }) => fetchTokenizedStocks(transport, signal),
    ...polling,
    ...seed(transport, path(), parse),
  })
}
