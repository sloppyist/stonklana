import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { PropsWithChildren, useEffect, useState } from 'react'
import { AppState, Platform } from 'react-native'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import { installNativeQueryLifecycle } from '@/features/snapshot/polling'
import { snapshotRetry } from '@/features/snapshot/transport'

/** Spec §5.3: 60s staleTime, one retry. Polling is configured per screen (features/snapshot/polling.ts). */
function createQueryClient() {
  return new QueryClient({ defaultOptions: { queries: { staleTime: 60_000, retry: snapshotRetry } } })
}

export function AppProviders({ children }: PropsWithChildren) {
  // State, not a module constant: static pre-rendering must not share a cache between requests.
  const [queryClient] = useState(createQueryClient)
  useEffect(() => {
    // Web follows document visibility/online natively; native needs AppState (see polling.ts).
    if (Platform.OS !== 'web') installNativeQueryLifecycle(AppState)
  }, [])
  return (
    <QueryClientProvider client={queryClient}>
      <SafeAreaProvider>{children}</SafeAreaProvider>
    </QueryClientProvider>
  )
}
