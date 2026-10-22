import type { ReactNode } from 'react'
import { act, render, screen, waitFor } from '@testing-library/react-native'
import { describe, expect, it, vi } from 'vitest'
import { SnapshotTransportProvider, useStonks } from '@/features/snapshot/hooks'
import { envelope, stonksPayload } from '@/features/snapshot/fixtures'
import { renderWithProviders } from '@/test/test-utils'
import { AppFrame } from './app-frame'
import { useSnapshotView } from './snapshot-state'

vi.mock('@/features/snapshot/use-screen-focused', () => ({ useScreenFocused: () => true }))
vi.mock('expo-router', () => ({
  Link: ({ children }: { children: ReactNode }) => children,
  usePathname: () => '/',
}))
vi.mock('react-native-safe-area-context', () => ({
  SafeAreaView: ({ children }: { children: ReactNode }) => children,
}))

describe('AppFrame pull-to-refresh', () => {
  it('owns a RefreshControl wired to the screen-supplied handler', async () => {
    const onRefresh = vi.fn()
    await render(
      <AppFrame onRefresh={onRefresh} refreshing>
        {null}
      </AppFrame>,
    )
    const control = screen.getByTestId('screen-scroll').props.refreshControl
    expect(control.props.refreshing).toBe(true)
    expect(control.props.tintColor).toBe('#D4F88A')
    control.props.onRefresh()
    expect(onRefresh).toHaveBeenCalledTimes(1)
  })

  it('adds no RefreshControl when the screen supplies no handler', async () => {
    await render(<AppFrame>{null}</AppFrame>)
    expect(screen.getByTestId('screen-scroll').props.refreshControl).toBeUndefined()
  })
})

describe('useSnapshotView pull handler', () => {
  it('triggers an explicit refetch and reports refreshing while it runs', async () => {
    let release: () => void = () => {}
    let gate: Promise<void> | null = null
    const fetchSnapshot = vi.fn(async (path: string) => {
      if (gate) await gate
      const at = '2026-10-01T12:00:00.000Z'
      return JSON.parse(JSON.stringify(envelope(path, stonksPayload(), { generatedAt: at, observedFrom: at })))
    })
    let pull: ReturnType<typeof useSnapshotView>['pull'] | undefined
    function Probe() {
      pull = useSnapshotView(useStonks()).pull
      return null
    }
    await renderWithProviders(
      <SnapshotTransportProvider transport={{ fetchSnapshot }}>
        <Probe />
      </SnapshotTransportProvider>,
    )
    await waitFor(() => expect(fetchSnapshot).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(pull).toBeDefined())

    gate = new Promise<void>((resolve) => (release = resolve))
    let done: Promise<void> | undefined
    await act(async () => {
      done = pull?.onRefresh()
    })
    expect(fetchSnapshot).toHaveBeenCalledTimes(2)
    expect(pull?.refreshing).toBe(true)
    await act(async () => {
      release()
      await done
    })
    expect(pull?.refreshing).toBe(false)
  })
})
