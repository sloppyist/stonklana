import { useState } from 'react'
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native'
import { colors, ui } from '@/constants/theme'
import { ExternalLink, openExternal } from '@/features/market/external-link'

type Props = { capture: () => Promise<string>; caption: string }
type Action = 'save' | 'reddit' | 'x'

async function savePng(uri: string) {
  if (Platform.OS === 'web') {
    const link = document.createElement('a')
    link.href = uri
    link.download = 'stonklana.png'
    link.click()
    return
  }

  // Use the app-owned MediaStore write path. Gallery behavior still needs a physical Seeker test.
  const { File } = await import('expo-file-system')
  try {
    const { Asset } = await import('expo-media-library')
    await Asset.create(uri)
  } finally {
    try {
      new File(uri).delete()
    } catch {
      // Best effort. The capture is in the app cache, distinct from the gallery copy.
    }
  }
}

async function copyCaption(text: string) {
  if (Platform.OS === 'web') return navigator.clipboard.writeText(text)
  const { default: Clipboard } = await import('@react-native-clipboard/clipboard')
  Clipboard.setString(text)
}

// Until the Seeker receiving apps have been tested, use the manual attachment flow.
export function ShareActions({ capture, caption }: Props) {
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [retry, setRetry] = useState<{ url: string; caption: string } | null>(null)
  const web = Platform.OS === 'web'

  async function run(action: Action) {
    setBusy(true)
    setRetry(null)
    setNotice('Preparing image…')
    try {
      await savePng(await capture())
      if (action === 'save') {
        setNotice(web ? 'Download started.' : 'Image saved to your gallery.')
        return
      }

      const text = action === 'x' ? [caption.trim(), 'via @stonklana'].filter(Boolean).join(' ') : caption.trim()
      const prefix =
        action === 'x' ? 'https://x.com/intent/tweet?text=' : 'https://www.reddit.com/r/stonklana/submit?title='
      const url = prefix + encodeURIComponent(text)
      let message = ''
      if (text) {
        try {
          await copyCaption(text)
          message = 'Caption copied. '
        } catch {
          message = 'Couldn’t copy the caption. '
        }
      }
      setNotice(message + 'Attach the saved image before posting.')
      try {
        if (web) {
          const tab = window.open('about:blank', '_blank')
          if (!tab) {
            setRetry({ url, caption })
            return
          }
          tab.opener = null
          tab.location.replace(url)
        } else {
          await openExternal(url)
        }
      } catch {
        setRetry({ url, caption })
      }
    } catch {
      setNotice('Couldn’t save the image. Check your storage and try again.')
    } finally {
      setBusy(false)
    }
  }

  function button(action: Action, label: string) {
    const primary = action === 'save'
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        disabled={busy}
        onPress={() => run(action)}
        style={({ pressed }) => [
          styles.button,
          primary ? styles.primary : styles.secondary,
          (pressed || busy) && styles.dim,
        ]}
      >
        <Text style={[styles.label, primary && styles.dark]}>{label}</Text>
      </Pressable>
    )
  }

  return (
    <View style={styles.actions}>
      {button('save', 'Save image')}
      <View style={styles.row}>
        {button('reddit', 'Post to r/stonklana')}
        {button('x', 'Post on X')}
      </View>
      <Text style={ui.body} accessibilityLiveRegion="polite">
        {notice || 'Post buttons save the image, copy your caption and open a draft. Attach the saved image there.'}
      </Text>
      {retry?.caption === caption && (
        <ExternalLink label="Open composer" url={retry.url} style={styles.button}>
          <Text style={styles.label}>Open composer</Text>
        </ExternalLink>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  actions: { gap: 8 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  button: { minHeight: 48, padding: 10, borderRadius: 12, justifyContent: 'center', alignItems: 'center' },
  primary: { backgroundColor: colors.lime },
  secondary: { flexGrow: 1, borderWidth: 1, borderColor: colors.border },
  dim: { opacity: 0.6 },
  label: { color: colors.lime, fontSize: 14, fontWeight: '700', textAlign: 'center' },
  dark: { color: colors.ink },
})
