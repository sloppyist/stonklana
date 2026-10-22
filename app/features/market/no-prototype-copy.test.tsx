import type { ReactNode } from 'react'
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react-native'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SnapshotTransportProvider } from '@/features/snapshot/hooks'
import { envelope, stonkDetailPayload, stonksPayload, tokenizedStocksPayload } from '@/features/snapshot/fixtures'
import type { SnapshotTransport } from '@/features/snapshot/transport'
import { renderWithProviders } from '@/test/test-utils'
import { StocksScreen } from './stocks-screen'
import { StonkDetailScreen } from './stonk-detail-screen'
import { StonksScreen } from './stonks-screen'

// Unlike the screen tests, the real frame is rendered here: the footer and about sheet are copy too.
vi.mock('@/features/snapshot/use-screen-focused', () => ({ useScreenFocused: () => true }))
vi.mock('expo-router', () => ({
  Link: ({ children }: { children: ReactNode }) => children,
  usePathname: () => '/',
}))

const at = '2026-10-01T12:00:00.000Z'
const PROTOTYPE_COPY = /sample|illustrative|preview|not live/i

const transport: SnapshotTransport = {
  fetchSnapshot: async (path) => {
    const payload = path.includes('/stonks/')
      ? stonkDetailPayload('spacex')
      : path.includes('tokenized')
        ? tokenizedStocksPayload(at)
        : stonksPayload()
    return JSON.parse(JSON.stringify(envelope(path, payload, { generatedAt: at, observedFrom: at })))
  },
}

/** Every string a user can read or hear: text nodes plus accessibility labels. */
function renderedStrings(): string[] {
  const out: string[] = []
  const walk = (node: unknown): void => {
    if (typeof node === 'string') out.push(node)
    else if (Array.isArray(node)) node.forEach(walk)
    else if (node && typeof node === 'object') {
      const n = node as { props?: Record<string, unknown>; children?: unknown }
      for (const key of ['accessibilityLabel', 'placeholder', 'title']) {
        if (typeof n.props?.[key] === 'string') out.push(n.props[key] as string)
      }
      walk(n.children)
    }
  }
  walk(screen.toJSON())
  return out
}

const screens: [string, ReactNode][] = [
  ['Stonks', <StonksScreen key="a" />],
  ['Tokenized stocks', <StocksScreen key="b" />],
  ['Stonk detail', <StonkDetailScreen key="c" slug="spacex" />],
]

describe('prototype framing is retired', () => {
  afterEach(cleanup)

  it.each(screens)('%s, its footer and its about sheet never call the data sample or not live', async (_n, ui) => {
    renderWithProviders(<SnapshotTransportProvider transport={transport}>{ui}</SnapshotTransportProvider>)
    // Loaded: the "as of" line only exists once a snapshot has arrived.
    await waitFor(() => expect(renderedStrings().some((t) => /as of/i.test(t))).toBe(true))
    expect(screen.getAllByText('CoinGecko').length).toBeGreaterThan(0)
    expect(screen.getByText(/Data provided by/)).toBeTruthy()
    fireEvent.press(screen.getAllByLabelText('About this data').at(-1)!)
    expect(await screen.findByText('ABOUT THIS DATA')).toBeTruthy()
    expect(
      await screen.findByText('A liquidity pairing does not imply equity ownership or company endorsement.'),
    ).toBeTruthy()
    expect(renderedStrings().filter((t) => PROTOTYPE_COPY.test(t))).toEqual([])
    expect(screen.queryAllByText(PROTOTYPE_COPY)).toEqual([])
    expect(screen.queryAllByLabelText(PROTOTYPE_COPY)).toEqual([])
  })
})
