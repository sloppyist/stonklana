import type { ReactNode } from 'react'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SnapshotTransportProvider } from '@/features/snapshot/hooks'
import { envelope, stonkDetailPayload, stonksPayload, tokenizedStocksPayload } from '@/features/snapshot/fixtures'
import type { Coverage } from '@/features/snapshot/types'
import { renderWithProviders } from '@/test/test-utils'
import { CoverageNotes, formatClock, freshness, ProvenanceLine, STALE_AFTER_MS, staleAfterMs } from './snapshot-state'
import { StocksScreen } from './stocks-screen'
import { StonkDetailScreen } from './stonk-detail-screen'
import { StonksScreen } from './stonks-screen'

const focused = vi.hoisted(() => ({ value: true }))
vi.mock('@/features/snapshot/use-screen-focused', () => ({ useScreenFocused: () => focused.value }))
vi.mock('./app-frame', () => ({ AppFrame: ({ children }: { children: ReactNode }) => children }))
vi.mock('expo-router', () => ({ Link: ({ children }: { children: ReactNode }) => children }))

const observed = Date.parse('2026-10-01T12:00:00.000Z')
const iso = (ms: number) => new Date(ms).toISOString()
const asOf = `As of ${formatClock(observed)}`

afterEach(() => {
  vi.useRealTimers()
  focused.value = true
})

describe('freshness', () => {
  it('is fresh up to the threshold, stale past it, and unknown without a usable observation', () => {
    expect(freshness(iso(observed), observed + STALE_AFTER_MS).kind).toBe('fresh')
    expect(freshness(iso(observed), observed + STALE_AFTER_MS + 1).kind).toBe('stale')
    expect(freshness(null, observed).kind).toBe('unknown')
    expect(freshness('not a date', observed).kind).toBe('unknown')
  })

  it('allows one missed refresh: stale past twice the published interval, the fixed age when none is published', () => {
    const tenMinutes = 600_000
    expect(staleAfterMs(tenMinutes)).toBe(2 * tenMinutes)
    expect(staleAfterMs(undefined)).toBe(STALE_AFTER_MS)
    expect(freshness(iso(observed), observed + 2 * tenMinutes, staleAfterMs(tenMinutes)).kind).toBe('fresh')
    expect(freshness(iso(observed), observed + 2 * tenMinutes + 1, staleAfterMs(tenMinutes)).kind).toBe('stale')
  })
})

describe('ProvenanceLine staleness runs from generatedAt (U-02)', () => {
  it('does not badge an on-time snapshot whose oldest source reading is minutes old', async () => {
    const now = observed + 10 * 60_000
    await render(
      <ProvenanceLine
        observedFrom={iso(now - 4 * 60_000)}
        generatedAt={iso(now - 30_000)}
        staleAfter={240_000}
        now={now}
      />,
    )
    expect(screen.queryByLabelText(/^STALE/)).toBeNull()
  })

  it('still badges a source that stopped updating inside on-time builds', async () => {
    const now = observed + 60 * 60_000
    await render(
      <ProvenanceLine
        observedFrom={iso(now - 12 * 60_000)}
        generatedAt={iso(now - 30_000)}
        staleAfter={240_000}
        sourceStaleAfter={600_000}
        now={now}
      />,
    )
    expect(screen.getByLabelText('STALE · 12M OLD')).toBeTruthy()
  })

  it('badges a snapshot whose refresh was missed, with the age since it was built', async () => {
    const now = observed + 10 * 60_000
    await render(
      <ProvenanceLine
        observedFrom={iso(now - 9 * 60_000)}
        generatedAt={iso(now - 5 * 60_000)}
        staleAfter={240_000}
        now={now}
      />,
    )
    expect(screen.getByLabelText('STALE · 5M OLD')).toBeTruthy()
  })
})

describe('ProvenanceLine on a fake clock', () => {
  it('goes stale by itself as time passes, and clears when fresher data arrives', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] })
    vi.setSystemTime(observed + 30_000)
    const view = await render(<ProvenanceLine observedFrom={iso(observed)} />)
    expect(screen.getByText(asOf)).toBeTruthy()
    expect(screen.queryByLabelText(/^STALE/)).toBeNull()

    await act(async () => {
      vi.advanceTimersByTime(90_000) // 120s old: at the threshold, not past it
    })
    expect(screen.queryByLabelText(/^STALE/)).toBeNull()

    await act(async () => {
      vi.advanceTimersByTime(2_000)
    })
    expect(screen.getByLabelText('STALE · 2M OLD')).toBeTruthy()
    // The "as of" time still reads the original observation, not the clock.
    expect(screen.getByText(asOf)).toBeTruthy()

    await act(async () => {
      vi.advanceTimersByTime(60_000)
    })
    expect(screen.getByLabelText('STALE · 3M OLD')).toBeTruthy()

    await view.rerender(<ProvenanceLine observedFrom={iso(Date.now() - 1_000)} />)
    expect(screen.queryByLabelText(/^STALE/)).toBeNull()
  })

  it('honours a longer stale threshold', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] })
    vi.setSystemTime(observed + 15 * 60_000)
    await render(<ProvenanceLine observedFrom={iso(observed)} staleAfter={20 * 60_000} />)
    expect(screen.queryByLabelText(/^STALE/)).toBeNull()
    await act(async () => {
      vi.advanceTimersByTime(5 * 60_000 + 1_000)
    })
    expect(screen.getByLabelText('STALE · 20M OLD')).toBeTruthy()
  })

  it('labels an unknown source age as unknown, never as fresh', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] })
    vi.setSystemTime(observed)
    await render(<ProvenanceLine observedFrom={null} />)
    expect(screen.getByText('Data age unknown')).toBeTruthy()
    expect(screen.getByLabelText('AGE UNKNOWN')).toBeTruthy()
    expect(screen.queryByText(/^As of/)).toBeNull()
  })
})

describe('CoverageNotes', () => {
  const partial: Coverage = {
    complete: false,
    notes: ['GeckoTerminal pool pages 3-5 timed out.', 'Volume excludes Raydium CLMM pools.'],
    unverifiedPairings: 4,
  }

  it('is a collapsed quiet link by default without alarming wording', async () => {
    await render(<CoverageNotes coverage={partial} />)
    expect(screen.getByText('Data notes')).toBeTruthy()
    expect(screen.queryByText(/Partial coverage/i)).toBeNull()
    expect(screen.queryByText(/unverified/i)).toBeNull()
    const toggle = screen.getByRole('button')
    expect(toggle.props.accessibilityState).toMatchObject({ expanded: false })
    for (const note of partial.notes) expect(screen.queryByText(note)).toBeNull()
  })

  it('renders every note verbatim once expanded, and hides them again', async () => {
    await render(<CoverageNotes coverage={partial} />)
    await fireEvent.press(screen.getByRole('button'))
    expect(screen.getByRole('button').props.accessibilityState).toMatchObject({ expanded: true })
    for (const note of partial.notes) expect(screen.getByText(note)).toBeTruthy()
    await fireEvent.press(screen.getByRole('button'))
    for (const note of partial.notes) expect(screen.queryByText(note)).toBeNull()
  })

  it('renders the same quiet toggle when unverifiedPairings is zero', async () => {
    await render(<CoverageNotes coverage={{ ...partial, unverifiedPairings: 0 }} />)
    expect(screen.getByText('Data notes')).toBeTruthy()
  })

  it('renders nothing when coverage is complete', async () => {
    await render(<CoverageNotes coverage={{ complete: true, notes: ['ignored'], unverifiedPairings: 0 }} />)
    expect(screen.queryByTestId('coverage-notes')).toBeNull()
    expect(screen.queryByText('ignored')).toBeNull()
  })
})

function transportFor(
  payload: unknown,
  meta: { observedFrom: string | null; coverage?: Coverage },
  counter?: { calls: number },
) {
  return {
    fetchSnapshot: async (path: string) => {
      if (counter) counter.calls += 1
      return JSON.parse(
        JSON.stringify({
          ...envelope(path, payload, { generatedAt: iso(observed), observedFrom: meta.observedFrom }),
          ...(meta.coverage ? { coverage: meta.coverage } : {}),
        }),
      )
    },
  }
}

const partialCoverage: Coverage = {
  complete: false,
  notes: ['Only 41 of 60 candidate pools were checked.'],
  unverifiedPairings: 2,
}

describe('screens show provenance', () => {
  it('goes stale on the ticking clock without any new fetch, on a screen left open', async () => {
    focused.value = false // an unfocused screen does not poll, so any change is the clock's doing
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] })
    vi.setSystemTime(observed + 10_000)
    const counter = { calls: 0 }
    await renderWithProviders(
      <SnapshotTransportProvider transport={transportFor(stonksPayload(), { observedFrom: iso(observed) }, counter)}>
        <StonksScreen />
      </SnapshotTransportProvider>,
    )
    // Only the interval and Date are faked, so the request settles on real timers.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 100))
    })
    expect(screen.getByText(asOf)).toBeTruthy()
    expect(screen.queryByLabelText(/^STALE/)).toBeNull()
    const fetched = counter.calls

    await act(async () => {
      await vi.advanceTimersByTimeAsync(115_000)
    })
    expect(screen.getByLabelText(/^STALE/)).toBeTruthy()
    expect(counter.calls).toBe(fetched)
  })

  it('shows the as-of time and unknown age on all three screens', async () => {
    const screens = [
      [<StonksScreen key="a" />, stonksPayload()],
      [<StocksScreen key="b" />, tokenizedStocksPayload(iso(observed))],
      [<StonkDetailScreen key="c" slug="spacex" />, stonkDetailPayload('spacex')],
    ] as const
    for (const [element, payload] of screens) {
      const known = await renderWithProviders(
        <SnapshotTransportProvider transport={transportFor(payload, { observedFrom: iso(observed) })}>
          {element}
        </SnapshotTransportProvider>,
      )
      await waitFor(() => expect(screen.getByText(asOf)).toBeTruthy()).catch((e) => {
        console.log('FAILED', (element.type as { name: string }).name)
        throw e
      })
      await known.unmount()
      const unknown = await renderWithProviders(
        <SnapshotTransportProvider transport={transportFor(payload, { observedFrom: null })}>
          {element}
        </SnapshotTransportProvider>,
      )
      await waitFor(() => expect(screen.getByText('Data age unknown')).toBeTruthy())
      expect(screen.queryByText(/^As of/)).toBeNull()
      await unknown.unmount()
    }
  })

  it('renders coverage notes verbatim and labels partial totals on the Stonks and Tokenized Stocks screens', async () => {
    const stonks = await renderWithProviders(
      <SnapshotTransportProvider
        transport={transportFor(stonksPayload(), { observedFrom: iso(observed), coverage: partialCoverage })}
      >
        <StonksScreen />
      </SnapshotTransportProvider>,
    )
    await waitFor(() => expect(screen.getByTestId('coverage-notes')).toBeTruthy())
    expect(screen.queryByText(partialCoverage.notes[0])).toBeNull()
    await fireEvent.press(screen.getByRole('button', { name: /Data notes/ }))
    expect(screen.getByText(partialCoverage.notes[0])).toBeTruthy()
    expect(screen.getByText(/Totals cover only the coins with data in this snapshot/)).toBeTruthy()
    expect(screen.queryByText('Partial total')).toBeNull() // said once in the footnote, not under every metric (U-04)
    await stonks.unmount()

    await renderWithProviders(
      <SnapshotTransportProvider
        transport={transportFor(tokenizedStocksPayload(iso(observed)), {
          observedFrom: iso(observed),
          coverage: partialCoverage,
        })}
      >
        <StocksScreen />
      </SnapshotTransportProvider>,
    )
    await waitFor(() => expect(screen.getByTestId('coverage-notes')).toBeTruthy())
    expect(screen.queryByText(partialCoverage.notes[0])).toBeNull()
    await fireEvent.press(screen.getByRole('button', { name: /Data notes/ }))
    expect(screen.getByText(partialCoverage.notes[0])).toBeTruthy()
    expect(screen.getByText(/Totals cover only the tokens with data in this snapshot/)).toBeTruthy()
  })

  it('shows no coverage block and no partial labels for complete coverage', async () => {
    await renderWithProviders(
      <SnapshotTransportProvider transport={transportFor(stonksPayload(), { observedFrom: iso(observed) })}>
        <StonksScreen />
      </SnapshotTransportProvider>,
    )
    await waitFor(() => expect(screen.getByText(asOf)).toBeTruthy())
    expect(screen.queryByTestId('coverage-notes')).toBeNull()
    expect(screen.queryByText('Partial total')).toBeNull()
    expect(screen.queryByText(/Totals cover only/)).toBeNull()
  })

  it('omits totals that have no valid inputs rather than showing zero', async () => {
    const tokens = tokenizedStocksPayload(iso(observed))
    tokens.totals = { marketCap: null, volume24h: 250_000_000, volumeCoverage: { tokensWithData: 0, tokensTotal: 0 } }
    const first = await renderWithProviders(
      <SnapshotTransportProvider transport={transportFor(tokens, { observedFrom: iso(observed) })}>
        <StocksScreen />
      </SnapshotTransportProvider>,
    )
    await waitFor(() => expect(screen.getByText('$250.0M')).toBeTruthy())
    expect(screen.queryByText('MARKET CAP · ALL CHAINS')).toBeNull()
    expect(screen.getByText('24H VOLUME')).toBeTruthy()
    expect(screen.queryByText('$0.00')).toBeNull()
    await first.unmount()

    const stonks = stonksPayload()
    stonks.stocks = stonks.stocks.map((entry) => ({ ...entry, volume24h: null }))
    const second = await renderWithProviders(
      <SnapshotTransportProvider transport={transportFor(stonks, { observedFrom: iso(observed) })}>
        <StonksScreen />
      </SnapshotTransportProvider>,
    )
    await waitFor(() => expect(screen.getByText(asOf)).toBeTruthy())
    expect(screen.queryByText(/^MEME VOLUME$/)).toBeNull()
    await second.unmount()

    // The wide table header repeats these labels, so compare label counts with and without the total.
    const counts: number[] = []
    for (const memeMarketCap of [123_000_000, null]) {
      const detail = { ...stonkDetailPayload('spacex')!, memeMarketCap }
      const view = await renderWithProviders(
        <SnapshotTransportProvider transport={transportFor(detail, { observedFrom: iso(observed) })}>
          <StonkDetailScreen slug="spacex" />
        </SnapshotTransportProvider>,
      )
      await waitFor(() => expect(screen.getByText(asOf)).toBeTruthy())
      counts.push(screen.queryAllByText('MEME MCAP').length)
      await view.unmount()
    }
    expect(counts[1]).toBe(counts[0] - 1)
  })
})
