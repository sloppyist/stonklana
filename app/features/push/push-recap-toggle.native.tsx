import { readRegistration, subscribers, register, unregister, type SavedRegistration } from './registration'
import { useEffect, useState } from 'react'
import { Linking, Platform, Pressable, StyleSheet, Switch, Text, View } from 'react-native'
import { AppConfig } from '@/constants/app-config'
import { colors, ui } from '@/constants/theme'

const CHANNEL_ID = 'stonk-recaps'

type Notice = { kind: 'error' | 'denied' | 'info'; text: string } | null

const DENIED_TEXT =
  'Android did not allow notifications. Turn them on in Android Settings, then come back and switch recaps on.'

const UNAVAILABLE_TEXT = 'Recaps are not available right now.'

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
  const [legacy, setLegacy] = useState(false)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<Notice>(null)

  useEffect(() => {
    let mounted = true
    function sync(saved: SavedRegistration) {
      setLegacy(saved.enabled && !saved.watchlist)
      setEnabled(saved.enabled)
      setToken(saved.token)
      setNotice(null)
    }
    subscribers.add(sync)
    void (async () => {
      const saved = await readRegistration()
      if (!mounted) return
      setLegacy(saved.enabled && !saved.watchlist)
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
  // A build that cannot register for push offers no switch at all, rather than one that fails with
  // a build-internal message (UX audit U-01). Someone already opted in still sees it, to switch off:
  // unregistering needs neither the project id nor a new token.
  const available = !!configuredBaseUrl && projectId() !== null
  if (!available && !(loaded && enabled)) return null

  async function enableRecaps() {
    setBusy(true)
    setNotice(null)
    try {
      const baseUrl = configuredBaseUrl
      if (!baseUrl) throw new Error(UNAVAILABLE_TEXT)
      const Notifications = injectedNotifications ?? loadNotifications()
      let permission = await Notifications.getPermissionsAsync()
      if (!permission.granted) permission = await Notifications.requestPermissionsAsync({ android: {} })
      if (!permission.granted) {
        setNotice({ kind: 'denied', text: DENIED_TEXT })
        return
      }
      const id = projectId()
      if (!id) throw new Error(UNAVAILABLE_TEXT)
      await Notifications.setNotificationChannelAsync(CHANNEL_ID, {
        name: 'Stonk recaps',
        importance: Notifications.AndroidImportance.DEFAULT,
      })
      const pushToken = (await Notifications.getExpoPushTokenAsync({ projectId: id })).data
      await register(baseUrl, pushToken)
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
      await unregister(baseUrl, token)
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
            Weekly highlights from your stars, or the overall board leader if you have none. Turning this on shares your
            device token and starred asset IDs with Stonklana. Information only.
            {legacy && ' You currently get overall recaps. Switch off and back on to include your stars.'}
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
