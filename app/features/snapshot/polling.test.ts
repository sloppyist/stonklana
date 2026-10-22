import { describe, expect, it, vi } from 'vitest'
import { installNativeQueryLifecycle, POLL_INTERVAL_MS, pollingOptions } from './polling'

describe('pollingOptions', () => {
  it('polls every 60s on the focused screen, never in the background', () => {
    expect(pollingOptions(true)).toMatchObject({
      refetchInterval: POLL_INTERVAL_MS,
      refetchIntervalInBackground: false,
      refetchOnWindowFocus: 'always',
      refetchOnReconnect: 'always',
    })
    expect(POLL_INTERVAL_MS).toBe(60_000)
  })

  it('does not poll an unfocused screen', () => {
    expect(pollingOptions(false).refetchInterval).toBe(false)
  })
})

describe('installNativeQueryLifecycle', () => {
  it('maps AppState changes onto the focus manager and unsubscribes on teardown', () => {
    let listener: (state: string) => void = () => {}
    const remove = vi.fn()
    const appState = {
      addEventListener: vi.fn((_type: 'change', fn: (state: string) => void) => {
        listener = fn
        return { remove }
      }),
    }
    let setup: ((handleFocus: (focused: boolean) => void) => () => void) | undefined
    installNativeQueryLifecycle(appState, { setEventListener: (fn) => void (setup = fn as typeof setup) })

    const handleFocus = vi.fn()
    const cleanup = setup!(handleFocus)
    listener('background')
    listener('active')
    expect(handleFocus.mock.calls).toEqual([[false], [true]])
    cleanup()
    expect(remove).toHaveBeenCalledOnce()
  })
})
