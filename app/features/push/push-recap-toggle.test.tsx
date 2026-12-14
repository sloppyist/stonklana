vi.mock('expo-secure-store', () => ({ getItemAsync: async () => 'a'.repeat(64) }))
import AsyncStorage from '@react-native-async-storage/async-storage'
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { PushRecapToggle } from './push-recap-toggle'

const TOKEN = 'ExponentPushToken[aaaaaaaaaaaaaaaaaaaaaa]'
const BASE_URL = 'https://api.example.test'

const undetermined = { granted: false, canAskAgain: true, status: 'undetermined', expires: 'never' }
const granted = { granted: true, canAskAgain: true, status: 'granted', expires: 'never' }
const denied = { granted: false, canAskAgain: false, status: 'denied', expires: 'never' }

const notifications = {
  AndroidImportance: { DEFAULT: 5 },
  getPermissionsAsync: vi.fn(),
  requestPermissionsAsync: vi.fn(),
  setNotificationChannelAsync: vi.fn(async () => null),
  getExpoPushTokenAsync: vi.fn(),
} as unknown as typeof import('expo-notifications')

function mockFetch(impl?: (url: string) => Response | Promise<Response>) {
  const fetchMock = vi.fn(
    async (url: RequestInfo | URL, _init?: RequestInit) =>
      impl?.(String(url)) ?? new Response('{"ok":true}', { status: 200 }),
  )
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

async function flip(value: boolean) {
  await fireEvent(screen.getByLabelText('Get stonk recaps'), 'onValueChange', value)
}

describe('PushRecapToggle', () => {
  beforeEach(async () => {
    await AsyncStorage.clear()
    vi.unstubAllGlobals()
    vi.stubEnv('EXPO_PUBLIC_EAS_PROJECT_ID', '11111111-2222-3333-4444-555555555555')
    vi.clearAllMocks()
  })

  it('renders nothing when the build cannot register for push (U-01)', async () => {
    vi.stubEnv('EXPO_PUBLIC_EAS_PROJECT_ID', '')
    await render(<PushRecapToggle baseUrl={BASE_URL} notifications={notifications} />)
    await waitFor(() => expect(screen.queryByLabelText('Get stonk recaps')).toBeNull())
    await render(<PushRecapToggle baseUrl={null} notifications={notifications} />)
    expect(screen.queryByLabelText('Get stonk recaps')).toBeNull()
    expect(screen.queryByText(/Expo|project id/i)).toBeNull()
  })

  it('still lets someone already opted in switch recaps off when push is unavailable', async () => {
    mockFetch()
    await render(<PushRecapToggle baseUrl={BASE_URL} notifications={notifications} />)
    ;(notifications.getPermissionsAsync as ReturnType<typeof vi.fn>).mockResolvedValue(granted)
    ;(notifications.getExpoPushTokenAsync as ReturnType<typeof vi.fn>).mockResolvedValue({ data: TOKEN })
    await flip(true)
    await waitFor(() => expect(screen.getByText(/Recaps are on/)).toBeTruthy())
    vi.stubEnv('EXPO_PUBLIC_EAS_PROJECT_ID', '')
    await render(<PushRecapToggle baseUrl={BASE_URL} notifications={notifications} />)
    await waitFor(() => expect(screen.getByLabelText('Get stonk recaps')).toBeTruthy())
  })

  it('does not request notification permission when it renders', async () => {
    vi.mocked(notifications.getPermissionsAsync).mockResolvedValue(undetermined as never)
    mockFetch()
    await render(<PushRecapToggle baseUrl={BASE_URL} notifications={notifications} />)
    expect(screen.getByText('Get stonk recaps')).toBeTruthy()
    expect(notifications.requestPermissionsAsync).not.toHaveBeenCalled()
    expect(notifications.getPermissionsAsync).not.toHaveBeenCalled()
  })

  it('requests permission only from the opt-in gesture and explains denial without registering', async () => {
    vi.mocked(notifications.getPermissionsAsync).mockResolvedValue(undetermined as never)
    vi.mocked(notifications.requestPermissionsAsync).mockResolvedValue(denied as never)
    const fetchMock = mockFetch()
    await render(<PushRecapToggle baseUrl={BASE_URL} notifications={notifications} />)
    await flip(true)
    await waitFor(() => expect(screen.getByText(/Android did not allow notifications/)).toBeTruthy())
    expect(notifications.requestPermissionsAsync).toHaveBeenCalledTimes(1)
    expect(notifications.getExpoPushTokenAsync).not.toHaveBeenCalled()
    expect(fetchMock).not.toHaveBeenCalled()
    expect(screen.getByText('Open notification settings')).toBeTruthy()
  })

  it('registers the Expo token after permission is granted and unregisters it when switched off', async () => {
    vi.mocked(notifications.getPermissionsAsync).mockResolvedValue(undetermined as never)
    vi.mocked(notifications.requestPermissionsAsync).mockResolvedValue(granted as never)
    vi.mocked(notifications.getExpoPushTokenAsync).mockResolvedValue({ type: 'expo', data: TOKEN } as never)
    const fetchMock = mockFetch()
    await render(<PushRecapToggle baseUrl={BASE_URL} notifications={notifications} />)
    await flip(true)
    await waitFor(() => expect(screen.getByText(/Recaps are on/)).toBeTruthy())
    expect(notifications.setNotificationChannelAsync).toHaveBeenCalledWith(
      'stonk-recaps',
      expect.objectContaining({ name: 'Stonk recaps' }),
    )
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe(`${BASE_URL}/v1/push/subscribe`)
    expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toEqual({
      credential: 'a'.repeat(64),
      token: TOKEN,
      watchlist: [],
    })
    expect(JSON.parse((await AsyncStorage.getItem('stonklana.push-recaps.v1'))!)).toEqual({
      enabled: true,
      watchlist: [],
      token: TOKEN,
    })

    await flip(false)
    await waitFor(() => expect(screen.getByText(/Recaps are off/)).toBeTruthy())
    expect(String(fetchMock.mock.calls[1]?.[0])).toBe(`${BASE_URL}/v1/push/unsubscribe`)
    expect(JSON.parse(String(fetchMock.mock.calls[1]?.[1]?.body))).toEqual({ credential: 'a'.repeat(64), token: TOKEN })
    expect(JSON.parse((await AsyncStorage.getItem('stonklana.push-recaps.v1'))!)).toEqual({
      enabled: false,
      token: null,
    })
  })

  it('keeps the board and About switches in sync', async () => {
    vi.mocked(notifications.getPermissionsAsync).mockResolvedValue(granted as never)
    vi.mocked(notifications.getExpoPushTokenAsync).mockResolvedValue({ type: 'expo', data: TOKEN } as never)
    const requests = mockFetch()
    await render(
      <>
        <PushRecapToggle baseUrl={BASE_URL} notifications={notifications} />
        <PushRecapToggle baseUrl={BASE_URL} notifications={notifications} />
      </>,
    )
    const switches = () => screen.getAllByLabelText('Get stonk recaps')
    await fireEvent(switches()[0], 'onValueChange', true)
    await waitFor(() => expect(screen.getByText(/Recaps are on/)).toBeTruthy())
    await fireEvent(switches()[1], 'onValueChange', false)
    await waitFor(() => expect(requests.mock.calls[1]?.[0]).toBe(BASE_URL + '/v1/push/unsubscribe'))
    expect(screen.queryByText(/Recaps are on/)).toBeNull()
  })

  it('keeps the opt-in on when unregistering fails, so the user can retry', async () => {
    await AsyncStorage.setItem('stonklana.push-recaps.v1', JSON.stringify({ enabled: true, token: TOKEN }))
    mockFetch(() => new Response('{"error":"down"}', { status: 503 }))
    await render(<PushRecapToggle baseUrl={BASE_URL} notifications={notifications} />)
    await waitFor(() => expect(screen.getByLabelText('Get stonk recaps')).toBeTruthy())
    await flip(false)
    await waitFor(() => expect(screen.getByText(/Could not unregister this device yet/)).toBeTruthy())
    expect(JSON.parse((await AsyncStorage.getItem('stonklana.push-recaps.v1'))!)).toEqual({
      enabled: true,
      token: TOKEN,
    })
    expect(screen.queryByText(/Recaps are off/)).toBeNull()
  })
})
