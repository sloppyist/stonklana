import * as SecureStore from 'expo-secure-store'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { loadStars } from '../market/watchlist'
import { subscribePushToken, unsubscribePushToken } from './push-api'

const CREDENTIAL = 'stonklana.push.owner.v1'
async function credential() {
  const saved = await SecureStore.getItemAsync(CREDENTIAL)
  if (saved) return saved
  const secret = Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) => b.toString(16).padStart(2, '0')).join('')
  await SecureStore.setItemAsync(CREDENTIAL, secret)
  return secret
}
const STORAGE_KEY = 'stonklana.push-recaps.v1'
export type SavedRegistration = { enabled: boolean; token: string | null; watchlist?: string[] }
// The board card and the About sheet can be mounted at the same time.
export const subscribers = new Set<(saved: SavedRegistration) => void>()

function parseSaved(raw: string | null): SavedRegistration {
  if (!raw) return { enabled: false, token: null }
  try {
    const parsed = JSON.parse(raw) as { enabled?: unknown; token?: unknown; watchlist?: unknown }
    return {
      enabled: parsed.enabled === true,
      token: typeof parsed.token === 'string' ? parsed.token : null,
      watchlist: Array.isArray(parsed.watchlist) ? parsed.watchlist : undefined,
    }
  } catch {
    return { enabled: false, token: null }
  }
}

async function saveRegistration(next: SavedRegistration) {
  await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(next))
  subscribers.forEach((sync) => sync(next))
}

export async function readRegistration() {
  return parseSaved(await AsyncStorage.getItem(STORAGE_KEY))
}

// Serialize sync with opt-out so a delayed update can't re-register a device.
let pending = Promise.resolve()
function enqueue(action: () => Promise<void>) {
  const result = pending.then(action)
  pending = result.catch(() => undefined)
  return result
}

async function send(baseUrl: string, token: string, previous?: string[]) {
  const watchlist = (await loadStars()).map((item) => item.id)
  const renewed = Number(await AsyncStorage.getItem(STORAGE_KEY + '.renewed'))
  if (JSON.stringify(previous) === JSON.stringify(watchlist) && Date.now() - renewed < 30 * 86400000) return
  await subscribePushToken(baseUrl, token, undefined, watchlist, await credential())
  await AsyncStorage.setItem(STORAGE_KEY + '.renewed', String(Date.now()))
  await saveRegistration({ enabled: true, token, watchlist })
}

export function register(baseUrl: string, token: string) {
  return enqueue(() => send(baseUrl, token))
}

export function syncStars(baseUrl: string) {
  return enqueue(async () => {
    const saved = await readRegistration()
    // Older opt-ins covered the device token only.
    if (saved.enabled && saved.token && saved.watchlist) await send(baseUrl, saved.token, saved.watchlist)
  })
}

export function unregister(baseUrl: string | null, token: string | null) {
  return enqueue(async () => {
    if (token && !baseUrl) throw new Error('Recap service unavailable.')
    if (token && baseUrl)
      await unsubscribePushToken(baseUrl, token, undefined, (await SecureStore.getItemAsync(CREDENTIAL)) ?? undefined)
    await saveRegistration({ enabled: false, token: null })
  })
}
