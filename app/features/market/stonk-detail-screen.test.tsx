import type { ReactNode } from 'react'
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native'
import { describe, expect, it, vi } from 'vitest'
import { SnapshotTransportProvider } from '@/features/snapshot/hooks'
import { envelope, stonkDetailPayload } from '@/features/snapshot/fixtures'
import { SnapshotNotFoundError, type SnapshotTransport } from '@/features/snapshot/transport'
import type { StonkDetailPayload } from '@/features/snapshot/types'
import { renderWithProviders } from '@/test/test-utils'
import { StonkDetailScreen } from './stonk-detail-screen'

vi.mock('@/features/snapshot/use-screen-focused', () => ({ useScreenFocused: () => true }))
vi.mock('./app-frame', () => ({ AppFrame: ({ children }: { children: ReactNode }) => children }))
vi.mock('expo-router', () => ({ Link: ({ children }: { children: ReactNode }) => children }))

const at = '2026-10-01T12:00:00.000Z'

async function renderScreen(slug: string, payload: StonkDetailPayload | null) {
  const transport: SnapshotTransport = {
    fetchSnapshot: async (path) => {
      if (!payload) throw new SnapshotNotFoundError(path)
      return JSON.parse(JSON.stringify(envelope(path, payload, { generatedAt: at, observedFrom: at })))
    },
  }
  return renderWithProviders(
    <SnapshotTransportProvider transport={transport}>
      <StonkDetailScreen slug={slug} />
    </SnapshotTransportProvider>,
  )
}

function detail(): StonkDetailPayload {
  const payload = stonkDetailPayload('spacex')
  if (!payload) throw new Error('fixture missing')
  return payload
}

describe('StonkDetailScreen over the snapshot contract', () => {
  it('gates the stock and every coin with the same cached flag and fails closed on refetch', async () => {
    const payload = detail()
    const current = new Date().toISOString()
    let enabled: unknown = 'true'
    const transport: SnapshotTransport = {
      async fetchSnapshot(path) {
        if (path === '/v1/flags') {
          if (enabled === null) throw new Error('Offline')
          return { imageGenerator: enabled }
        }
        return envelope(path, payload, { generatedAt: current, observedFrom: current })
      },
    }
    const { queryClient } = await renderWithProviders(
      <SnapshotTransportProvider transport={transport}>
        <StonkDetailScreen slug="spacex" />
      </SnapshotTransportProvider>,
    )
    await screen.findAllByText(payload.stock.name)
    const controls = () => screen.queryAllByLabelText(/^Generate an image for /)
    expect(controls()).toHaveLength(0)
    async function refetch(value: unknown) {
      enabled = value
      await act(async () => {
        await queryClient.refetchQueries({ queryKey: ['flags'] })
      })
    }
    await refetch(false)
    expect(controls()).toHaveLength(0)
    await refetch(true)
    await waitFor(() => expect(controls()).toHaveLength(payload.coins.length + 1))
    const coin = payload.coins[0]
    await fireEvent.press(screen.getByRole('button', { name: `Generate an image for ${coin.coin.name}` }))
    expect(screen.getByRole('button', { name: 'Stonklana', selected: true })).toBeTruthy()
    expect(screen.queryByLabelText('Save image')).toBeNull()
    await fireEvent.press(await screen.findByRole('button', { name: 'Market cap' }))
    expect(screen.getByLabelText('Save image')).toBeTruthy()
    await refetch(null)
    await waitFor(() => expect(screen.queryByLabelText('Save image')).toBeNull())
    expect(controls()).toHaveLength(0)
  })

  it('renders the stock, its wrapper price and its coins from the envelope', async () => {
    const payload = detail()
    payload.stock = { ...payload.stock, name: 'Acme Corp', symbol: 'ACME' }
    payload.totalPaired = payload.coins.length
    payload.coins[0].coin = { ...payload.coins[0].coin, coingeckoUrl: 'https://www.coingecko.com/en/coins/example' }
    await renderScreen('spacex', payload)
    await waitFor(() => expect(screen.getAllByText('Acme Corp').length).toBeGreaterThan(0))
    expect(screen.getByText('ACME')).toBeTruthy()
    expect(screen.getByText(`${payload.totalPaired} pairs · main liquidity only`)).toBeTruthy()
    expect(screen.getByLabelText(`View ${payload.coins[0].coin.name} on CoinGecko`)).toBeTruthy()
    // Coins and the stock without a verified URL are not links.
    expect(screen.queryByLabelText(`View ${payload.coins[1].coin.name} on CoinGecko`)).toBeNull()
    expect(screen.queryByLabelText('View Acme Corp stock on CoinGecko')).toBeNull()
  })

  it('links the stock header to the stock page when the payload has a verified URL', async () => {
    const payload = detail()
    payload.stock = { ...payload.stock, name: 'Acme Corp', coingeckoUrl: 'https://www.coingecko.com/en/coins/acme' }
    await renderScreen('spacex', payload)
    await waitFor(() => expect(screen.getByLabelText('View Acme Corp stock on CoinGecko')).toBeTruthy())
  })

  it('discloses the full paired count when the list is capped', async () => {
    const payload = detail()
    const template = payload.coins[0]
    payload.coins = Array.from({ length: 50 }, (_, i) => ({
      ...template,
      coin: { ...template.coin, slug: `coin-${i}`, name: `Coin ${i}`, symbol: `C${i}` },
    }))
    payload.totalPaired = 137
    await renderScreen('spacex', payload)
    await waitFor(() => expect(screen.getByText('Showing 50 of 137 pairs · main liquidity only')).toBeTruthy())
    expect(screen.getByText(/87 more paired coins are not shown/)).toBeTruthy()
  })

  it('shows the not-found state for an unknown slug', async () => {
    await renderScreen('nope', null)
    await waitFor(() => expect(screen.getByText('Outside this orbit.')).toBeTruthy())
  })

  it('renders unavailable metrics and a missing activity series without inventing values', async () => {
    const payload = detail()
    payload.price = null
    payload.activity7d = null
    payload.coins = payload.coins.map((coin) => ({ ...coin, holders: null }))
    await renderScreen('spacex', payload)
    // Missing history and holders are left out, not labelled on every row (U-04).
    await waitFor(() => expect(screen.getAllByText(payload.coins[0].coin.name).length).toBeGreaterThan(0))
    expect(screen.queryByText('Activity history unavailable')).toBeNull()
    expect(screen.queryByText('PAIRED-MEME ACTIVITY')).toBeNull()
    expect(screen.queryByText(/Holders unavailable/)).toBeNull()
  })
})
