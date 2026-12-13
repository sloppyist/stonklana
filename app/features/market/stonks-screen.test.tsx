import type { ReactNode } from 'react'
import { fireEvent, screen, waitFor } from '@testing-library/react-native'
import { describe, expect, it, vi } from 'vitest'
import { SnapshotTransportProvider } from '@/features/snapshot/hooks'
import { envelope, stonksPayload } from '@/features/snapshot/fixtures'
import type { SnapshotTransport } from '@/features/snapshot/transport'
import type { StonksPayload } from '@/features/snapshot/types'
import { renderWithProviders } from '@/test/test-utils'
import { selectLeader, StonksScreen } from './stonks-screen'

// The frame and router cannot load under the test runtime; the screen body is under test.
vi.mock('@/features/snapshot/use-screen-focused', () => ({ useScreenFocused: () => true }))
vi.mock('./app-frame', () => ({ AppFrame: ({ children }: { children: ReactNode }) => children }))
vi.mock('expo-router', () => ({ Link: ({ children }: { children: ReactNode }) => children }))

const at = '2026-10-01T12:00:00.000Z'

async function renderScreen(payload: StonksPayload) {
  const transport: SnapshotTransport = {
    fetchSnapshot: async (path) =>
      JSON.parse(JSON.stringify(envelope(path, payload, { generatedAt: at, observedFrom: at }))),
  }
  return renderWithProviders(
    <SnapshotTransportProvider transport={transport}>
      <StonksScreen />
    </SnapshotTransportProvider>,
  )
}

function twoStocks(): StonksPayload {
  const [first, second] = stonksPayload().stocks
  return {
    stocks: [
      {
        ...first,
        stock: { ...first.stock, slug: 'acme', name: 'Acme Corp', symbol: 'ACME' },
        volume24h: 1_000_000,
        volumeGrowth24h: 12.5,
        pairCount: 7,
      },
      {
        ...second,
        stock: { ...second.stock, slug: 'globex', name: 'Globex', symbol: 'GLBX' },
        volume24h: 9_000_000,
        volumeGrowth24h: -3.25,
        pairCount: 11,
      },
    ],
  }
}

describe('selectLeader', () => {
  it('picks the highest volume, ties by payload order, ignoring unknown volumes', () => {
    const [a, b, c] = stonksPayload().stocks
    expect(
      selectLeader([
        { ...a, volume24h: null },
        { ...b, volume24h: 5 },
        { ...c, volume24h: 5 },
      ]),
    ).toMatchObject({
      stock: b.stock,
    })
    expect(
      selectLeader([
        { ...a, volume24h: null },
        { ...b, volume24h: null },
      ]),
    ).toMatchObject({ stock: a.stock })
    expect(selectLeader([])).toBeNull()
  })
})

describe('StonksScreen over the snapshot contract', () => {
  it('draws every leader figure from the selected stock, not the first entry', async () => {
    await renderScreen(twoStocks())
    const card = await screen.findByLabelText('Explore Globex pairings')
    expect(card).toBeTruthy()
    expect(screen.getAllByText('Globex').length).toBeGreaterThan(0)
    expect(screen.getByText('GLBX · 11 paired memes')).toBeTruthy()
    expect(screen.getByText('-3.25% vs. previous 24h')).toBeTruthy()
    expect(screen.queryByLabelText('Explore Acme Corp pairings')).toBeNull()
  })

  it('derives the summary strip and board count from the payload', async () => {
    await renderScreen(twoStocks())
    await waitFor(() => expect(screen.getAllByText('02').length).toBeGreaterThan(0))
    expect(screen.getByText('18')).toBeTruthy()
    expect(screen.getByText('$10.0M')).toBeTruthy()
  })

  it('shows the top meme, not a fake percentage or an "unavailable", when the growth is null (U-08)', async () => {
    const payload = twoStocks()
    payload.stocks[1].volumeGrowth24h = null
    await renderScreen(payload)
    const leader = payload.stocks[1]
    await waitFor(() => expect(screen.getByText(`Top meme: ${leader.topMemes[0].name}`)).toBeTruthy())
    expect(screen.queryByText(/vs\. previous 24h$/)).toBeNull()
    expect(screen.queryByText(/unavailable/)).toBeNull()
  })

  it('renders an empty payload without a linked leader card', async () => {
    await renderScreen({ stocks: [] })
    await waitFor(() => expect(screen.getByText('No stocks yet')).toBeTruthy())
    expect(screen.queryByLabelText(/Explore .* pairings/)).toBeNull()
  })
})

it('stars a board row independently from its link and removes it from the recap', async () => {
  const payload = twoStocks()
  payload.stocks[0].activity7d = [1, 2, 3, 4, 5, 6, 7]
  await renderScreen(payload)
  await fireEvent.press(await screen.findByLabelText('Add ACME to watchlist'))
  expect(await screen.findByText('YOUR WEEKLY WATCHLIST')).toBeTruthy()
  expect(screen.getByText(/paired volume 7d/)).toBeTruthy()
  const buttons = screen.getAllByLabelText('Remove ACME from watchlist')
  expect(buttons).toHaveLength(2)
  await fireEvent.press(buttons[0])
  await waitFor(() => expect(screen.queryByText('YOUR WEEKLY WATCHLIST')).toBeNull())
})
