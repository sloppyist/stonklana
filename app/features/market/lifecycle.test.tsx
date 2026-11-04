import type { ReactElement, ReactNode } from 'react'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react-native'
import { describe, expect, it, vi } from 'vitest'
import { SnapshotTransportProvider } from '@/features/snapshot/hooks'
import { envelope, stonkDetailPayload, stonksPayload, tokenizedStocksPayload } from '@/features/snapshot/fixtures'
import type { SnapshotTransport } from '@/features/snapshot/transport'
import { renderWithProviders } from '@/test/test-utils'
import { formatClock } from './snapshot-state'
import { StocksScreen } from './stocks-screen'
import { StonkDetailScreen } from './stonk-detail-screen'
import { StonksScreen } from './stonks-screen'

// The frame pulls in expo-router, which the test runtime cannot load; the screen body is under test.
vi.mock('@/features/snapshot/use-screen-focused', () => ({ useScreenFocused: () => true }))
vi.mock('./app-frame', () => ({ AppFrame: ({ children }: { children: ReactNode }) => children }))
vi.mock('expo-router', () => ({ Link: ({ children }: { children: ReactNode }) => children }))

const at = '2026-10-01T12:00:00.000Z'

type Behaviour = 'ok' | 'fail' | 'pending'

/** A transport whose behaviour a test can flip between requests. */
function switchable(payload: unknown, initial: Behaviour = 'ok') {
  let behaviour = initial
  const fetchSnapshot = vi.fn(async (path: string) => {
    if (behaviour === 'pending') return new Promise<never>(() => {})
    if (behaviour === 'fail') throw new Error('HTTP 503')
    return JSON.parse(JSON.stringify(envelope(path, payload, { generatedAt: at, observedFrom: at })))
  })
  const transport: SnapshotTransport = { fetchSnapshot }
  return { transport, fetchSnapshot, set: (next: Behaviour) => (behaviour = next) }
}

async function mount(element: ReactElement, transport: SnapshotTransport) {
  return renderWithProviders(<SnapshotTransportProvider transport={transport}>{element}</SnapshotTransportProvider>)
}

type Suite = {
  name: string
  element: ReactElement
  full: unknown
  empty: unknown
  /** On screen only when the full payload's rows are: a label pattern for link rows, or exact text. */
  rowText: string | RegExp
  emptyTitle: string
  /** Page furniture that a cold error replaces; `null` when the screen has none beyond the error. */
  furniture: string[]
}

const detail = stonkDetailPayload('spacex')
if (!detail) throw new Error('fixture missing')

const suites: Suite[] = [
  {
    name: 'StonksScreen',
    element: <StonksScreen />,
    full: stonksPayload(),
    empty: { stocks: [] },
    rowText: /^View .* paired memecoins$/,
    emptyTitle: 'The board is empty',
    furniture: ['The stonks board', 'Meet meme street.', 'Find a stock or ticker'],
  },
  {
    name: 'StocksScreen',
    element: <StocksScreen />,
    full: tokenizedStocksPayload(at),
    empty: {
      totals: { marketCap: null, volume24h: null, volumeCoverage: { tokensWithData: 0, tokensTotal: 0 } },
      tokens: [],
    },
    rowText: /^View .* on CoinGecko$/,
    emptyTitle: 'No tokenized stocks yet',
    furniture: ['The stock collection', 'Search stocks or symbols'],
  },
  {
    name: 'StonkDetailScreen',
    element: <StonkDetailScreen slug="spacex" />,
    full: detail,
    empty: { ...detail, totalPaired: 0, coins: [], activity7d: null, memeMarketCap: null },
    // Fixture memecoins carry no verified CoinGecko URL, so their rows are not links; match a coin name instead.
    rowText: detail.coins[0].coin.name,
    emptyTitle: 'No paired memecoins indexed yet',
    furniture: [],
  },
]

function hasRows(rowText: string | RegExp) {
  const found = typeof rowText === 'string' ? screen.queryAllByText(rowText) : screen.queryAllByLabelText(rowText)
  return found.length > 0
}

describe.each(suites)('$name data lifecycle', ({ element, full, empty, rowText, emptyTitle, furniture }) => {
  it('shows skeleton rows while the first request is in flight, never a spinner-only screen', async () => {
    const { transport } = switchable(full, 'pending')
    await mount(element, transport)
    expect(screen.getByTestId('skeleton-rows')).toBeTruthy()
    expect(screen.getAllByTestId('skeleton-row').length).toBeGreaterThanOrEqual(6)
    expect(screen.getAllByTestId('skeleton-row').length).toBeLessThanOrEqual(8)
    expect(screen.queryByTestId('error-state')).toBeNull()
    expect(screen.queryByTestId('empty-state')).toBeNull()
    expect(hasRows(rowText)).toBe(false)
  })

  it('renders a successful empty list as an empty state, not an error', async () => {
    const { transport } = switchable(empty)
    await mount(element, transport)
    await waitFor(() => expect(screen.getByTestId('empty-state')).toBeTruthy())
    expect(screen.getByText(emptyTitle)).toBeTruthy()
    expect(screen.queryByTestId('error-state')).toBeNull()
    expect(screen.queryByTestId('refresh-failed-strip')).toBeNull()
    expect(screen.queryByTestId('skeleton-rows')).toBeNull()
  })

  it('renders a full error state with retry when the first request fails, and recovers on retry', async () => {
    const { transport, fetchSnapshot, set } = switchable(full, 'fail')
    await mount(element, transport)
    await waitFor(() => expect(screen.getByTestId('error-state')).toBeTruthy())
    expect(screen.queryByTestId('empty-state')).toBeNull()
    expect(screen.queryByTestId('skeleton-rows')).toBeNull()
    expect(hasRows(rowText)).toBe(false)

    const calls = fetchSnapshot.mock.calls.length
    set('ok')
    await fireEvent.press(within(screen.getByTestId('error-state')).getByText('Try again'))
    await waitFor(() => expect(hasRows(rowText)).toBe(true))
    expect(fetchSnapshot.mock.calls.length).toBeGreaterThan(calls)
    expect(screen.queryByTestId('error-state')).toBeNull()
  })

  it('lets a cold error take over the content area instead of sitting below the page furniture', async () => {
    const { transport } = switchable(full, 'fail')
    await mount(element, transport)
    await waitFor(() => expect(screen.getByTestId('error-state')).toBeTruthy())
    for (const text of furniture) {
      expect(screen.queryByText(text)).toBeNull()
      expect(screen.queryByPlaceholderText(text)).toBeNull()
    }
    expect(screen.queryByText('Unavailable until the data loads.')).toBeNull()
  })

  it('keeps the last rows and their timestamp when a refresh fails, with a dismissible strip and retry', async () => {
    const { transport, set } = switchable(full)
    const view = await mount(element, transport)
    await waitFor(() => expect(hasRows(rowText)).toBe(true))
    const asOf = `As of ${formatClock(Date.parse(at))}`
    await waitFor(() => expect(screen.getAllByText(asOf).length).toBeGreaterThan(0))
    expect(screen.queryByTestId('refresh-failed-strip')).toBeNull()

    set('fail')
    await act(async () => {
      await view.queryClient.refetchQueries()
    })
    const strip = await screen.findByTestId('refresh-failed-strip')
    expect(within(strip).getByText(/Couldn’t refresh/)).toBeTruthy()
    expect(within(strip).getByText(/last updated at \d\d:\d\d/)).toBeTruthy()
    // Rows retained, original observation time unchanged, and no full-screen error.
    expect(hasRows(rowText)).toBe(true)
    expect(screen.getAllByText(asOf).length).toBeGreaterThan(0)
    expect(screen.queryByTestId('error-state')).toBeNull()

    await fireEvent.press(within(strip).getByLabelText('Dismiss'))
    expect(screen.queryByTestId('refresh-failed-strip')).toBeNull()
    expect(hasRows(rowText)).toBe(true)

    // A new failure resurfaces the strip; retrying successfully clears it.
    await act(async () => {
      await view.queryClient.refetchQueries()
    })
    const again = await screen.findByTestId('refresh-failed-strip')
    set('ok')
    await fireEvent.press(within(again).getByLabelText('Retry'))
    await waitFor(() => expect(screen.queryByTestId('refresh-failed-strip')).toBeNull())
    expect(hasRows(rowText)).toBe(true)
  })
})
