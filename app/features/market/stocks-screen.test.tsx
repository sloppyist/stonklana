import type { ReactNode } from 'react'
import { screen, waitFor } from '@testing-library/react-native'
import { describe, expect, it, vi } from 'vitest'
import { SnapshotTransportProvider } from '@/features/snapshot/hooks'
import { envelope, tokenizedStocksPayload } from '@/features/snapshot/fixtures'
import type { SnapshotTransport } from '@/features/snapshot/transport'
import type { TokenizedStocksPayload } from '@/features/snapshot/types'
import { renderWithProviders } from '@/test/test-utils'
import { StocksScreen } from './stocks-screen'

// The frame pulls in expo-router, which the test runtime cannot load; the screen body is under test.
vi.mock('@/features/snapshot/use-screen-focused', () => ({ useScreenFocused: () => true }))
vi.mock('./app-frame', () => ({ AppFrame: ({ children }: { children: ReactNode }) => children }))

const at = '2026-10-01T12:00:00.000Z'

function transportFor(payload: TokenizedStocksPayload): SnapshotTransport {
  return {
    fetchSnapshot: async (path) =>
      JSON.parse(JSON.stringify(envelope(path, payload, { generatedAt: at, observedFrom: at }))),
  }
}

async function renderScreen(payload: TokenizedStocksPayload) {
  return renderWithProviders(
    <SnapshotTransportProvider transport={transportFor(payload)}>
      <StocksScreen />
    </SnapshotTransportProvider>,
  )
}

describe('StocksScreen over the snapshot contract', () => {
  it('draws header totals from the payload, not from the visible rows', async () => {
    const payload = tokenizedStocksPayload(at)
    payload.totals = {
      marketCap: 5_000_000_000,
      volume24h: 250_000_000,
      volumeCoverage: { tokensWithData: 0, tokensTotal: 0 },
    }
    await renderScreen(payload)
    await waitFor(() => expect(screen.getByText('$5.00B')).toBeTruthy())
    expect(screen.getByText('$250.0M')).toBeTruthy()
  })

  it('derives the token and issuer counts and the issuer chips from the payload', async () => {
    const payload = tokenizedStocksPayload(at)
    payload.tokens = payload.tokens.slice(0, 3).map((token) => ({ ...token, issuer: 'Acme' }))
    await renderScreen(payload)
    await waitFor(() => expect(screen.getByText('03')).toBeTruthy())
    expect(screen.getByText('01')).toBeTruthy()
    expect(screen.getAllByText('Acme').length).toBeGreaterThan(0)
    expect(screen.queryByText('Ondo')).toBeNull()
  })

  it('shows the premium and the session, and unavailable when the reference price is null', async () => {
    const payload = tokenizedStocksPayload(at)
    payload.tokens = payload.tokens.filter((token) => ['NVDAx', 'GOOGLon'].includes(token.token.symbol))
    await renderScreen(payload)
    await waitFor(() => expect(screen.getByText('Market open')).toBeTruthy())
    expect(screen.getByText('+0.28%')).toBeTruthy()
    expect(screen.getByText('Session unknown')).toBeTruthy()
    // The second token has no reference price: its deviation is unavailable, not 0.00%.
    expect(screen.getByText('Unavailable')).toBeTruthy()
    expect(screen.queryByText('0.00%')).toBeNull()
  })

  it('hides premium / discount entirely when no token has a reference price (U-04)', async () => {
    const payload = tokenizedStocksPayload(at)
    payload.tokens = payload.tokens.map((token) => ({ ...token, underlyingPrice: null }))
    await renderScreen(payload)
    await waitFor(() => expect(screen.getAllByText(payload.tokens[0].token.name).length).toBeGreaterThan(0))
    expect(screen.queryByText('Session unknown')).toBeNull()
    expect(screen.queryByText('Market open')).toBeNull()
    expect(screen.queryByText('PREMIUM / DISCOUNT')).toBeNull()
  })

  it('renders a payload too short for the second highlight card', async () => {
    const payload = tokenizedStocksPayload(at)
    payload.tokens = payload.tokens.slice(0, 1)
    await renderScreen(payload)
    await waitFor(() => expect(screen.getByText('IN THE SPOTLIGHT')).toBeTruthy())
    expect(screen.queryByText('TOP MOVER · 24H')).toBeNull()
  })

  it('renders an empty payload without highlight cards', async () => {
    await renderScreen({
      totals: { marketCap: null, volume24h: null, volumeCoverage: { tokensWithData: 0, tokensTotal: 0 } },
      tokens: [],
    })
    await waitFor(() => expect(screen.getAllByText('00')).toHaveLength(2))
    expect(screen.queryByText('IN THE SPOTLIGHT')).toBeNull()
    expect(screen.queryByText('TOP MOVER · 24H')).toBeNull()
  })
})
