import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { PropsWithChildren, useState } from 'react'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import { snapshotRetry } from '@/features/snapshot/transport'

/** Spec §5.3: 60s staleTime, one retry. Polling is configured per screen, not here. */
function createQueryClient() {
  return new QueryClient({ defaultOptions: { queries: { staleTime: 60_000, retry: snapshotRetry } } })
}

export function AppProviders({ children }: PropsWithChildren) {
  // State, not a module constant: static pre-rendering must not share a cache between requests.
  const [queryClient] = useState(createQueryClient)
  return (
    <QueryClientProvider client={queryClient}>
      <SafeAreaProvider>{children}</SafeAreaProvider>
    </QueryClientProvider>
  )
}
