import * as Notifications from 'expo-notifications'
import { useRouter } from 'expo-router'
import { useEffect, useRef } from 'react'
import { Platform } from 'react-native'
import { stonkSlugFromNotificationData } from './recap-link'

export function NotificationRouter() {
  const router = useRouter()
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
      if (!slug) return
      const id = response.notification.request.identifier
      const now = Date.now()
      const seenAt = handled.current.get(id)
      if (seenAt !== undefined && now - seenAt < 5_000) return
      handled.current.set(id, now)
      void Notifications.clearLastNotificationResponseAsync().catch(() => undefined)
      router.push({ pathname: '/stonks/[slug]', params: { slug } })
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
