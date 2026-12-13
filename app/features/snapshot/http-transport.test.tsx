import type { ReactNode } from 'react'
import { act, screen, waitFor } from '@testing-library/react-native'
import { describe, expect, it, vi } from 'vitest'
import { StonksScreen } from '@/features/market/stonks-screen'
import { renderWithProviders } from '@/test/test-utils'
import { SnapshotTransportProvider } from './hooks'
import { createHttpTransport } from './http-transport'
import { envelope, stonksPayload } from './fixtures'
import { fetchStonks } from './client'
import { SnapshotNotFoundError } from './transport'
import { SnapshotParseError } from './parse'

vi.mock('@/features/snapshot/use-screen-focused', () => ({ useScreenFocused: () => true }))
vi.mock('@/features/market/app-frame', () => ({ AppFrame: ({ children }: { children: ReactNode }) => children }))
vi.mock('expo-router', () => ({ Link: ({ children }: { children: ReactNode }) => children }))

type Behaviour =
  | { kind: 'ok'; observedFrom?: string }
  | { kind: 'unreachable' }
  | { kind: 'status'; status: number }
  | { kind: 'malformed' }
  | { kind: 'not-json' }

/** A fake `fetch` standing in for the proxy; the behaviour can change between requests. */
function fakeProxy(initial: Behaviour) {
  let behaviour = initial
  const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
    switch (behaviour.kind) {
      case 'unreachable':
        throw new TypeError('Failed to fetch')
      case 'status':
        return new Response('upstream down', { status: behaviour.status })
      case 'malformed':
        return new Response(JSON.stringify({ hello: 'world' }), { status: 200 })
      case 'not-json':
        return new Response('<html>gateway</html>', { status: 200 })
      case 'ok': {
        const now = new Date().toISOString()
        const observedFrom = behaviour.observedFrom ?? now
        const body = envelope(String(input), stonksPayload(), { generatedAt: now, observedFrom })
        return new Response(JSON.stringify(body), { status: 200 })
      }
    }
  })
  return {
    fetchImpl: fetchImpl as unknown as typeof fetch,
    calls: fetchImpl,
    set: (next: Behaviour) => (behaviour = next),
  }
}

const failures: [string, Behaviour][] = [
  ['an unreachable endpoint', { kind: 'unreachable' }],
  ['a non-200', { kind: 'status', status: 503 }],
  ['a malformed envelope', { kind: 'malformed' }],
  ['a body that is not JSON', { kind: 'not-json' }],
]

async function mount(proxy: ReturnType<typeof fakeProxy>) {
  const transport = createHttpTransport('http://proxy.test/', proxy.fetchImpl)
  return renderWithProviders(
    <SnapshotTransportProvider transport={transport}>
      <StonksScreen />
    </SnapshotTransportProvider>,
  )
}

describe('HTTP transport', () => {
  it('requests the contract path under the base URL, tolerating a trailing slash', async () => {
    const proxy = fakeProxy({ kind: 'ok' })
    await createHttpTransport('http://proxy.test/', proxy.fetchImpl).fetchSnapshot('/v1/stonks')
    expect(proxy.calls.mock.calls[0][0]).toBe('http://proxy.test/v1/stonks')
  })

  describe('request timeout', () => {
    /** A fetch that accepts the request and never answers, but honours abort like the real one. */
    const hanging = () =>
      vi.fn(
        (_input: RequestInfo | URL, init?: RequestInit) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')))
          }),
      )

    it('rejects a request that never answers as a transport error after the timeout', async () => {
      vi.useFakeTimers()
      try {
        const fetchImpl = hanging()
        const transport = createHttpTransport('http://p.test', fetchImpl, 5_000)
        const result = transport.fetchSnapshot('/v1/stonks').then(
          () => 'resolved',
          (error: Error) => error.message,
        )
        await vi.advanceTimersByTimeAsync(4_999)
        expect(fetchImpl.mock.calls[0][1]?.signal?.aborted).toBe(false)
        await vi.advanceTimersByTimeAsync(1)
        expect(await result).toMatch(/timed out after 5000ms/)
        expect(fetchImpl.mock.calls[0][1]?.signal?.aborted).toBe(true)
      } finally {
        vi.useRealTimers()
      }
    })

    it('does not time out a request that answers in time, and leaves no timer behind', async () => {
      vi.useFakeTimers()
      try {
        const proxy = fakeProxy({ kind: 'ok' })
        await createHttpTransport('http://p.test', proxy.fetchImpl, 5_000).fetchSnapshot('/v1/stonks')
        expect(vi.getTimerCount()).toBe(0)
      } finally {
        vi.useRealTimers()
      }
    })

    it('still aborts the request when the caller cancels, without calling it a timeout', async () => {
      const fetchImpl = hanging()
      const caller = new AbortController()
      const result = createHttpTransport('http://p.test', fetchImpl).fetchSnapshot('/v1/stonks', {
        signal: caller.signal,
      })
      caller.abort()
      await expect(result).rejects.toMatchObject({ name: 'AbortError' })
    })
  })

  it('maps a 404 to SnapshotNotFoundError and a malformed envelope to SnapshotParseError', async () => {
    const missing = fakeProxy({ kind: 'status', status: 404 })
    await expect(
      createHttpTransport('http://p.test', missing.fetchImpl).fetchSnapshot('/v1/stonks/x'),
    ).rejects.toBeInstanceOf(SnapshotNotFoundError)
    const bad = fakeProxy({ kind: 'malformed' })
    await expect(fetchStonks(createHttpTransport('http://p.test', bad.fetchImpl))).rejects.toBeInstanceOf(
      SnapshotParseError,
    )
  })

  describe.each(failures)('with %s', (_name, failure) => {
    it('shows the cold error state, not a crash or a blank screen, when nothing is cached', async () => {
      await mount(fakeProxy(failure))
      await waitFor(() => expect(screen.getByTestId('error-state')).toBeTruthy())
      expect(screen.queryByTestId('skeleton-rows')).toBeNull()
    })

    it('keeps the last good rows and shows the refresh-failed strip when a refresh hits it', async () => {
      const proxy = fakeProxy({ kind: 'ok' })
      const view = await mount(proxy)
      await waitFor(() => expect(screen.getAllByLabelText(/^View .* paired memecoins$/).length).toBeGreaterThan(0))

      proxy.set(failure)
      await act(async () => {
        await view.queryClient.refetchQueries()
      })
      expect(await screen.findByTestId('refresh-failed-strip')).toBeTruthy()
      expect(screen.getAllByLabelText(/^View .* paired memecoins$/).length).toBeGreaterThan(0)
      expect(screen.queryByTestId('error-state')).toBeNull()
    })
  })

  it('surfaces a proxy serving an old snapshot as staleness against its original observedFrom, not an error', async () => {
    // A failed upstream build: the proxy answers 200 with the last published snapshot, generated
    // long ago. An oldest source reading 45 minutes old is stale whatever generatedAt says (U-02).
    const observedFrom = new Date(Date.now() - 45 * 60_000).toISOString()
    await mount(fakeProxy({ kind: 'ok', observedFrom }))
    await waitFor(() => expect(screen.getAllByLabelText(/^STALE · 45M OLD$/).length).toBeGreaterThan(0))
    expect(screen.queryByTestId('error-state')).toBeNull()
    expect(screen.queryByTestId('refresh-failed-strip')).toBeNull()
  })
})
