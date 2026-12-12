import AsyncStorage from '@react-native-async-storage/async-storage'
import { useSyncExternalStore } from 'react'
import { Alert, Platform, Pressable, Text } from 'react-native'
import { colors } from '@/constants/theme'
import { MAX_STARS, validWatchlist } from '../../../proxy/shared/watchlist'

const KEY = 'stonklana.watchlist.v1'
export type Star = { id: string; label: string }
const listeners = new Set<() => void>()
// React Native Web's Alert.alert does nothing, so web users would get no feedback at all.
export function notify(message: string) {
  if (Platform.OS === 'web') globalThis.alert?.(message)
  else Alert.alert(message)
}
let stars: Star[] | null = null
let loading: Promise<Star[]> | undefined
let writes = Promise.resolve()

function publish(next: Star[]) {
  stars = next
  listeners.forEach((listener) => listener())
  return next
}

export function loadStars() {
  if (stars) return Promise.resolve(stars)
  return (loading ??= AsyncStorage.getItem(KEY)
    .then((raw) => {
      const saved = JSON.parse(raw ?? '[]')
      if (
        !Array.isArray(saved) ||
        !saved.every((item) => typeof item?.label === 'string') ||
        !validWatchlist(saved.map((item) => item.id))
      )
        throw new Error('Invalid watchlist')
      return publish(saved)
    })
    .catch(() => {
      loading = undefined
      throw new Error('Could not load your watchlist.')
    }))
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  if (!stars && !loading) void loadStars().catch((error) => notify(error.message))
  return () => {
    listeners.delete(listener)
  }
}

export function useWatchlist() {
  return useSyncExternalStore(
    subscribe,
    () => stars,
    () => null,
  )
}

function toggle(item: Star) {
  writes = writes
    .then(async () => {
      const current = await loadStars()
      const next = current.filter((star) => star.id !== item.id)
      if (next.length === current.length) next.push(item)
      if (next.length > MAX_STARS) return notify(`Your watchlist can hold up to ${MAX_STARS} stars.`)
      if (!validWatchlist(next.map((star) => star.id))) throw new Error()
      await AsyncStorage.setItem(KEY, JSON.stringify(next))
      publish(next)
    })
    .catch(() => notify('Could not save your watchlist. Please try again.'))
}

export function WatchStar({ id, label }: Star) {
  const selected = !!useWatchlist()?.some((item) => item.id === id)
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      accessibilityLabel={selected ? `Remove ${label} from watchlist` : `Add ${label} to watchlist`}
      onPress={() => toggle({ id, label })}
      style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}
    >
      <Text style={{ fontSize: 23, color: selected ? colors.amber : colors.muted }}>{selected ? '★' : '☆'}</Text>
    </Pressable>
  )
}
