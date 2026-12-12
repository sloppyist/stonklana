import { render, waitFor } from '@testing-library/react-native'
import * as Notifications from 'expo-notifications'
import { useRouter } from 'expo-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NotificationRouter } from './notification-router'

vi.mock('expo-notifications', () => ({
  setNotificationHandler: vi.fn(),
  addNotificationResponseReceivedListener: vi.fn(),
  getLastNotificationResponseAsync: vi.fn(async () => null),
  clearLastNotificationResponseAsync: vi.fn(async () => undefined),
}))

vi.mock('expo-router', () => ({ useRouter: vi.fn() }))

function response(slug = 'nvidia') {
  return {
    notification: {
      request: {
        identifier: `response-${slug}`,
        content: { data: { slug, url: `stonklana://stonks/${slug}` } },
      },
    },
  } as never
}

describe('NotificationRouter', () => {
  const push = vi.fn()
  let listener: (value: never) => void

  beforeEach(() => {
    vi.clearAllMocks()
    push.mockClear()
    vi.mocked(useRouter).mockReturnValue({ push } as never)
    vi.mocked(Notifications.addNotificationResponseReceivedListener).mockImplementation((next) => {
      listener = next as (value: never) => void
      return { remove: vi.fn() } as never
    })
    vi.mocked(Notifications.getLastNotificationResponseAsync).mockResolvedValue(null)
  })

  it('opens the watchlist at the top of the board for a personal recap', async () => {
    await render(<NotificationRouter />)
    listener({ notification: { request: { identifier: 'weekly', content: { data: { watchlist: true } } } } } as never)
    expect(push).toHaveBeenCalledWith({ pathname: '/', params: { recap: 'watchlist' } })
  })

  it('opens the featured stonk when a recap notification response arrives', async () => {
    await render(<NotificationRouter />)
    await waitFor(() => expect(Notifications.setNotificationHandler).toHaveBeenCalled())
    listener(response())
    await waitFor(() => expect(push).toHaveBeenCalledWith({ pathname: '/stonks/[slug]', params: { slug: 'nvidia' } }))
    expect(Notifications.clearLastNotificationResponseAsync).toHaveBeenCalled()
  })

  it('opens a cold-start recap response once and ignores unrelated data', async () => {
    vi.mocked(Notifications.getLastNotificationResponseAsync).mockResolvedValue(response('spacex'))
    const now = vi.spyOn(Date, 'now').mockReturnValue(1_000)
    await render(<NotificationRouter />)
    await waitFor(() => expect(push).toHaveBeenCalledWith({ pathname: '/stonks/[slug]', params: { slug: 'spacex' } }))
    listener(response('spacex'))
    listener({
      notification: {
        request: { identifier: 'hostile', content: { data: { url: 'https://evil.example/stonks/nvidia' } } },
      },
    } as never)
    await waitFor(() => expect(push).toHaveBeenCalledTimes(1))
    now.mockReturnValue(7_000)
    listener(response('spacex'))
    await waitFor(() => expect(push).toHaveBeenCalledTimes(2))
    now.mockRestore()
  })
})
