import { focusManager } from '@tanstack/react-query'

/** Spec §5.3: the visible screen refreshes every 60s while the app is foregrounded. */
export const POLL_INTERVAL_MS = 60_000

/**
 * Query options shared by every snapshot hook. `focused` is whether the screen is the one the user
 * is looking at: an unfocused (stacked or hidden) screen does not poll. TanStack additionally
 * skips interval ticks while the app is backgrounded or the tab hidden
 * (`refetchIntervalInBackground: false`), judged through `focusManager`. Resume and reconnect
 * always refetch, even inside `staleTime`.
 */
export function pollingOptions(focused: boolean) {
  return {
    refetchInterval: focused ? POLL_INTERVAL_MS : (false as const),
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: 'always' as const,
    refetchOnReconnect: 'always' as const,
  }
}

type AppStateLike = {
  addEventListener(type: 'change', listener: (state: string) => void): { remove(): void }
}

/**
 * Native only. On web TanStack already follows `document.visibilityState` and the window
 * `online`/`offline` events. On native, `focusManager` is driven by React Native's `AppState`:
 * `active` is focused, anything else is backgrounded.
 *
 * No network listener is wired on native: `@react-native-community/netinfo` is not a dependency,
 * so `onlineManager` stays at its default (online) and reconnect is covered only indirectly, by
 * the refetch when the app returns to the foreground and by the 60s poll.
 */
export function installNativeQueryLifecycle(
  appState: AppStateLike,
  manager: Pick<typeof focusManager, 'setEventListener'> = focusManager,
) {
  manager.setEventListener((handleFocus) => {
    const subscription = appState.addEventListener('change', (state) => handleFocus(state === 'active'))
    return () => subscription.remove()
  })
}
