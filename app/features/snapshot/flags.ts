import { useQuery } from '@tanstack/react-query'
import { useTransport } from './hooks'
import { POLL_INTERVAL_MS, pollingOptions } from './polling'
import { useScreenFocused } from './use-screen-focused'

const disabled = { imageGenerator: false, community: false, latestWeek: null }

function parseFlags(value: unknown) {
  if (!value || typeof value !== 'object') return disabled
  return {
    imageGenerator: 'imageGenerator' in value && value.imageGenerator === true,
    community: 'community' in value && value.community === true,
    latestWeek: 'latestWeek' in value && typeof value.latestWeek === 'string' ? value.latestWeek : null,
  }
}

/** Share a short-lived in-memory cache across screens. Never reuse a prior opt-in on failure. */
export function useFlags() {
  const transport = useTransport()
  const query = useQuery({
    queryKey: ['flags'],
    queryFn: async ({ signal }) => parseFlags(await transport.fetchSnapshot('/v1/flags', { signal })),
    staleTime: POLL_INTERVAL_MS * 2,
    retry: false,
    ...pollingOptions(useScreenFocused()),
  })
  return query.isSuccess && !query.isPaused && !query.isStale ? query.data : disabled
}
