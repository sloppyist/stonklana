import { AppConfig } from '@/constants/app-config'
import { useWatchlist } from '../market/watchlist'
import { syncStars } from './registration'
import * as Notifications from 'expo-notifications'
import { useRouter } from 'expo-router'
import { useEffect, useRef } from 'react'
import { Platform } from 'react-native'
import { stonkSlugFromNotificationData } from './recap-link'

export function NotificationRouter() {
  const router = useRouter()
  const stars = useWatchlist()
  useEffect(() => {
    const url = AppConfig.snapshotBaseUrl
    if (!url || !stars || Platform.OS !== 'android') return
    let cancelled = false
    let timer = setTimeout(update, 600)
    function update() {
      void syncStars(url!).catch(() => {
        if (!cancelled) timer = setTimeout(update, 60_000)
      })
    }
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [stars])
  const handled = useRef(new Map<string, number>())

  useEffect(() => {
    if (Platform.OS !== 'android') return
    void Notifications.setNotificationHandler({
      handleNotification: async () => ({
        shouldShowBanner: true,
        shouldShowList: true,
        shouldPlaySound: false,
        shouldSetBadge: false,
      }),
    })

    const open = (response: Notifications.NotificationResponse) => {
      const slug = stonkSlugFromNotificationData(response.notification.request.content.data)
      const personal = response.notification.request.content.data?.watchlist === true
      if (!slug && !personal) return
      const id = response.notification.request.identifier
      const now = Date.now()
      const seenAt = handled.current.get(id)
      if (seenAt !== undefined && now - seenAt < 5_000) return
      handled.current.set(id, now)
      void Notifications.clearLastNotificationResponseAsync().catch(() => undefined)
      if (personal) router.push({ pathname: '/', params: { recap: 'watchlist' } })
      else if (slug) router.push({ pathname: '/stonks/[slug]', params: { slug } })
    }

    const subscription = Notifications.addNotificationResponseReceivedListener(open)
    void Notifications.getLastNotificationResponseAsync()
      .then((response) => {
        if (response) open(response)
      })
      .catch(() => undefined)
    return () => subscription.remove()
  }, [router])

  return null
}
