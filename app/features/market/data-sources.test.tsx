import type { ReactNode } from 'react'
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react-native'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SnapshotTransportProvider } from '@/features/snapshot/hooks'
import { envelope, stonkDetailPayload, tokenizedStocksPayload } from '@/features/snapshot/fixtures'
import type { SnapshotTransport } from '@/features/snapshot/transport'
import type { DataSource } from '@/features/snapshot/types'
import { renderWithProviders } from '@/test/test-utils'
import { StocksScreen } from './stocks-screen'
import { StonkDetailScreen } from './stonk-detail-screen'

// The real frame: the footer and About sheet are what names the sources.
vi.mock('@/features/snapshot/use-screen-focused', () => ({ useScreenFocused: () => true }))
vi.mock('expo-router', () => ({
  Link: ({ children }: { children: ReactNode }) => children,
  usePathname: () => '/',
}))

const at = '2026-10-01T12:00:00.000Z'
const DS_URL = 'https://dexscreener.com/solana/8adabqktrs6hvmjyc6ezebgdiaxhlygridwkwwp1npff'

afterEach(cleanup)

function transportFor(build: (path: string) => unknown, sources?: DataSource[]): SnapshotTransport {
  return {
    fetchSnapshot: async (path) =>
      JSON.parse(
        JSON.stringify({
          ...envelope(path, build(path), { generatedAt: at, observedFrom: at }),
          ...(sources ? { sources } : {}),
        }),
      ),
  }
}

async function openAbout() {
  await waitFor(() => expect(screen.getByText(/^As of/)).toBeTruthy())
  await fireEvent.press(screen.getAllByLabelText('About this data').at(-1)!)
  await screen.findByText('ABOUT THIS DATA')
}

describe('attribution follows the sources the snapshot reports', () => {
  it('names only CoinGecko and GeckoTerminal for an old snapshot without `sources`', async () => {
    await renderWithProviders(
      <SnapshotTransportProvider transport={transportFor(() => tokenizedStocksPayload(at))}>
        <StocksScreen />
      </SnapshotTransportProvider>,
    )
    await openAbout()
    expect(screen.getAllByLabelText('CoinGecko').length).toBeGreaterThan(0)
    expect(screen.getAllByLabelText('GeckoTerminal')).toHaveLength(2) // footer and sheet
    expect(screen.queryByLabelText('DEX Screener')).toBeNull()
    expect(screen.queryByText(/DEX Screener/)).toBeNull()
  })

  it('names DEX Screener (and not CoinGecko) when only DexScreener supplied the data', async () => {
    await renderWithProviders(
      <SnapshotTransportProvider transport={transportFor(() => tokenizedStocksPayload(at), ['dexscreener'])}>
        <StocksScreen />
      </SnapshotTransportProvider>,
    )
    await openAbout()
    expect(screen.getAllByLabelText('DEX Screener').length).toBeGreaterThan(1) // footer and sheet
    expect(screen.getByText(/Market and pool data: DEX Screener\./)).toBeTruthy()
    expect(screen.queryByLabelText('CoinGecko')).toBeNull()
    expect(screen.queryByLabelText('GeckoTerminal')).toBeNull()
    expect(screen.queryByText(/Powered by CoinGecko|CoinGecko API/)).toBeNull()
    expect(screen.getByText(/DEX Screener data is the property of DEX Screener/)).toBeTruthy()
  })

  it('names all three when both supplied data', async () => {
    await renderWithProviders(
      <SnapshotTransportProvider
        transport={transportFor(() => tokenizedStocksPayload(at), ['coingecko', 'dexscreener'])}
      >
        <StocksScreen />
      </SnapshotTransportProvider>,
    )
    await openAbout()
    expect(screen.getByText(/Data provided by/)).toBeTruthy()
    for (const name of ['CoinGecko', 'GeckoTerminal', 'DEX Screener'])
      expect(screen.getAllByLabelText(name).length).toBeGreaterThan(0)
    expect(screen.getByText(/gaps filled from DEX Screener/)).toBeTruthy()
  })
})

describe('DEX Screener row links', () => {
  it('appears on tokenized-stock rows DexScreener supplied, and only on those', async () => {
    const payload = tokenizedStocksPayload(at)
    payload.tokens[0] = { ...payload.tokens[0], source: 'dexscreener', dexscreenerUrl: DS_URL }
    payload.tokens[1] = { ...payload.tokens[1], source: 'coingecko', dexscreenerUrl: DS_URL } // never shown: not DexScreener's
    await renderWithProviders(
      <SnapshotTransportProvider transport={transportFor(() => payload, ['coingecko', 'dexscreener'])}>
        <StocksScreen />
      </SnapshotTransportProvider>,
    )
    await waitFor(() => expect(screen.getAllByLabelText(/ on DexScreener$/)).toHaveLength(1))
    expect(
      screen.getByLabelText(`View ${payload.tokens[0].token.name} ${payload.tokens[0].token.symbol} on DexScreener`),
    ).toBeTruthy()
  })

  it('appears on memecoin rows from DexScreener or mixed, links out safely, and is absent for old rows', async () => {
    const payload = stonkDetailPayload('spacex')!
    payload.coins[0] = { ...payload.coins[0], source: 'dexscreener', dexscreenerUrl: DS_URL }
    payload.coins[1] = { ...payload.coins[1], source: 'mixed', dexscreenerUrl: 'javascript:alert(1)' }
    payload.coins[2] = { ...payload.coins[2], source: 'mixed', dexscreenerUrl: DS_URL }
    await renderWithProviders(
      <SnapshotTransportProvider transport={transportFor(() => payload, ['coingecko', 'dexscreener'])}>
        <StonkDetailScreen slug="spacex" />
      </SnapshotTransportProvider>,
    )
    await waitFor(() => expect(screen.getAllByLabelText(/ on DexScreener$/)).toHaveLength(2))
    expect(screen.getByLabelText(`View ${payload.coins[0].coin.name} on DexScreener`)).toBeTruthy()
    expect(screen.queryByLabelText(`View ${payload.coins[1].coin.name} on DexScreener`)).toBeNull() // unsafe URL treated as absent
  })
})

describe('social links', () => {
  it('links Stonklana on X and Reddit from the header, footer and the About sheet', async () => {
    await renderWithProviders(
      <SnapshotTransportProvider transport={transportFor(() => tokenizedStocksPayload(at))}>
        <StocksScreen />
      </SnapshotTransportProvider>,
    )
    await openAbout()
    for (const label of ['Stonklana on X', 'Stonklana on Reddit'])
      expect(screen.getAllByLabelText(label)).toHaveLength(3) // header, footer and sheet
    expect(screen.getByText('@stonklana on X')).toBeTruthy()
    expect(screen.getByText('r/stonklana')).toBeTruthy()
  })
})
