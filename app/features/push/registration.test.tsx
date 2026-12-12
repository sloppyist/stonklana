vi.mock('expo-secure-store', () => ({ getItemAsync: async () => 'a'.repeat(64) }))
import AsyncStorage from '@react-native-async-storage/async-storage'
import { render, screen, fireEvent } from '@testing-library/react-native'
import { expect, it, vi } from 'vitest'
import { WatchStar } from '../market/watchlist'
import { register, syncStars, unregister } from './registration'

it('syncs only opted-in keys, clears the last star and respects opt-out', async () => {
  const url = 'https://api.example.test'
  const token = 'ExpoPushToken[example]'
  const requests: unknown[] = []
  vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
    requests.push(JSON.parse(String(init.body)))
    return new Response('{}')
  })
  try {
    await AsyncStorage.setItem('stonklana.push-recaps.v1', JSON.stringify({ enabled: true, token }))
    await render(<WatchStar id="pair/acme/mint1" label="CAT / ACME" />)
    await fireEvent.press(screen.getByLabelText('Add CAT / ACME to watchlist'))
    await screen.findByLabelText('Remove CAT / ACME from watchlist')
    await syncStars(url)
    expect(requests).toEqual([])
    await register(url, token)
    await syncStars(url)
    await fireEvent.press(screen.getByLabelText('Remove CAT / ACME from watchlist'))
    await screen.findByLabelText('Add CAT / ACME to watchlist')
    await syncStars(url)
    await unregister(url, token)
    await syncStars(url)
    const credential = 'a'.repeat(64)
    expect(requests).toEqual([
      { token, credential, watchlist: ['pair/acme/mint1'] },
      { token, credential, watchlist: [] },
      { token, credential },
    ])
  } finally {
    vi.unstubAllGlobals()
  }
})
