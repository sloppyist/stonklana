import AsyncStorage from '@react-native-async-storage/async-storage'
import { useEffect, useState } from 'react'
import { Linking, Platform, Pressable, StyleSheet, Switch, Text, View } from 'react-native'
import { AppConfig } from '@/constants/app-config'
import { colors, ui } from '@/constants/theme'
import { subscribePushToken, unsubscribePushToken } from './push-api'

const STORAGE_KEY = 'stonklana.push-recaps.v1'
const CHANNEL_ID = 'stonk-recaps'

type SavedRegistration = { enabled: boolean; token: string | null }
// The board card and the About sheet can be mounted at the same time.
const subscribers = new Set<(saved: SavedRegistration) => void>()

type Notice = { kind: 'error' | 'denied' | 'info'; text: string } | null

const DENIED_TEXT =
  'Android did not allow notifications. Turn them on in Android Settings, then come back and switch recaps on.'

function projectId(): string | null {
  const publicId = process.env.EXPO_PUBLIC_EAS_PROJECT_ID
  if (typeof publicId === 'string' && publicId.length > 0) return publicId
  try {
    const Constants = require('expo-constants').default as {
      expoConfig?: { extra?: { eas?: { projectId?: unknown } } }
      easConfig?: { projectId?: unknown }
    }
    const id = Constants.easConfig?.projectId ?? Constants.expoConfig?.extra?.eas?.projectId
    return typeof id === 'string' && id.length > 0 ? id : null
  } catch {
    return null
  }
}

type NotificationsModule = typeof import('expo-notifications')

function loadNotifications(): NotificationsModule {
  return require('expo-notifications') as NotificationsModule
}

function parseSaved(raw: string | null): SavedRegistration {
  if (!raw) return { enabled: false, token: null }
  try {
    const parsed = JSON.parse(raw) as { enabled?: unknown; token?: unknown }
    return { enabled: parsed.enabled === true, token: typeof parsed.token === 'string' ? parsed.token : null }
  } catch {
    return { enabled: false, token: null }
  }
}

function openNotificationSettings() {
  void Linking.sendIntent('android.settings.APP_NOTIFICATION_SETTINGS', [
    { key: 'android.provider.extra.APP_PACKAGE', value: 'com.stonklana.app' },
  ]).catch(() => Linking.openSettings().catch(() => undefined))
}

function errorText(error: unknown): string {
  if (error instanceof Error && error.message) return error.message
  return 'Could not update stonk recaps. Try again.'
}

export function PushRecapToggle({
  baseUrl: configuredBaseUrl = AppConfig.snapshotBaseUrl,
  notifications: injectedNotifications,
}: { baseUrl?: string | null; notifications?: NotificationsModule } = {}) {
  const [loaded, setLoaded] = useState(false)
  const [enabled, setEnabled] = useState(false)
  const [token, setToken] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<Notice>(null)

  useEffect(() => {
    let mounted = true
    function sync(saved: SavedRegistration) {
      setEnabled(saved.enabled)
      setToken(saved.token)
      setNotice(null)
    }
    subscribers.add(sync)
    void (async () => {
      const saved = parseSaved(await AsyncStorage.getItem(STORAGE_KEY))
      if (!mounted) return
      setEnabled(saved.enabled)
      setToken(saved.token)
      setLoaded(true)
    })()
    return () => {
      subscribers.delete(sync)
      mounted = false
    }
  }, [])

  if (Platform.OS !== 'android') return null

  async function saveRegistration(next: SavedRegistration) {
    await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(next))
    subscribers.forEach((sync) => sync(next))
  }

  async function enableRecaps() {
    setBusy(true)
    setNotice(null)
    try {
      const baseUrl = configuredBaseUrl
      if (!baseUrl) throw new Error('This build is not connected to the Stonklana service, so recaps are unavailable.')
      const Notifications = injectedNotifications ?? loadNotifications()
      let permission = await Notifications.getPermissionsAsync()
      if (!permission.granted) permission = await Notifications.requestPermissionsAsync({ android: {} })
      if (!permission.granted) {
        setNotice({ kind: 'denied', text: DENIED_TEXT })
        return
      }
      const id = projectId()
      if (!id) throw new Error('This build does not have an Expo project id yet, so recaps are unavailable.')
      await Notifications.setNotificationChannelAsync(CHANNEL_ID, {
        name: 'Stonk recaps',
        importance: Notifications.AndroidImportance.DEFAULT,
      })
      const pushToken = (await Notifications.getExpoPushTokenAsync({ projectId: id })).data
      await subscribePushToken(baseUrl, pushToken)
      await saveRegistration({ enabled: true, token: pushToken })
      setNotice({ kind: 'info', text: 'Recaps are on. They are occasional and informational, never advice.' })
    } catch (error) {
      setNotice({ kind: 'error', text: errorText(error) })
    } finally {
      setBusy(false)
    }
  }

  async function disableRecaps() {
    setBusy(true)
    setNotice(null)
    try {
      const baseUrl = configuredBaseUrl
      if (token && baseUrl) await unsubscribePushToken(baseUrl, token)
      await saveRegistration({ enabled: false, token: null })
      setNotice({ kind: 'info', text: 'Recaps are off. This device token has been unregistered.' })
    } catch (error) {
      setNotice({ kind: 'error', text: `Could not unregister this device yet. ${errorText(error)}` })
    } finally {
      setBusy(false)
    }
  }

  return (
    <View style={s.card}>
      <View style={[ui.row, { gap: 14 }]}>
        <View style={{ flex: 1, gap: 7 }}>
          <Text style={s.title}>Get stonk recaps</Text>
          <Text style={[ui.body, { fontSize: 13, lineHeight: 19 }]}>
            One occasional recap when a stock leads paired-meme volume. No account; only this device&apos;s push token
            and its timestamps are stored. Information, not advice.
          </Text>
        </View>
        <Switch
          accessibilityLabel="Get stonk recaps"
          disabled={!loaded || busy}
          onValueChange={(next) => void (next ? enableRecaps() : disableRecaps())}
          thumbColor={enabled ? colors.lime : colors.dim}
          trackColor={{ false: colors.raised, true: colors.limeDark }}
          value={enabled}
        />
      </View>
      {notice && (
        <View style={{ gap: 10 }}>
          <Text
            style={[
              s.notice,
              notice.kind === 'error' && { color: colors.red },
              notice.kind === 'denied' && { color: colors.amber },
            ]}
          >
            {notice.text}
          </Text>
          {notice.kind === 'denied' && (
            <Pressable accessibilityRole="button" onPress={openNotificationSettings} style={s.settingsButton}>
              <Text style={s.settingsText}>Open notification settings</Text>
            </Pressable>
          )}
        </View>
      )}
    </View>
  )
}

const s = StyleSheet.create({
  card: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 12,
    backgroundColor: colors.raised,
    padding: 14,
    gap: 12,
  },
  title: { color: colors.text, fontSize: 15, fontWeight: '700' },
  notice: { color: colors.muted, fontSize: 12, lineHeight: 18 },
  settingsButton: {
    alignSelf: 'flex-start',
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: 13,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: colors.border,
  },
  settingsText: { color: colors.lime, fontSize: 12, fontWeight: '600' },
})
