import { Text, View } from 'react-native'
import { colors, ui } from '@/constants/theme'
import { archiveEligible } from '../../../proxy/shared/week'
import { PushRecapToggle } from '@/features/push/push-recap-toggle'
import { useFlags } from '@/features/snapshot/flags'
import { ExternalLink } from './external-link'

function visibleWeek(id: string | null) {
  try {
    return id && archiveEligible(id, new Date()) ? id : null
  } catch {
    return null
  }
}

export function CommunityCard() {
  const { community, latestWeek } = useFlags()
  if (!community) return null
  const week = visibleWeek(latestWeek)
  const links = [
    ...(week
      ? [
          [`The Stonk Week on Solana · ${week}`, `https://stonklana.com/week/${week}`],
          ['Weekly archive', 'https://stonklana.com/weeks'],
        ]
      : []),
    ['r/stonklana', 'https://www.reddit.com/r/stonklana/'],
    ['@stonklana', 'https://x.com/stonklana'],
  ]
  return (
    <View style={{ backgroundColor: colors.panel, borderRadius: 18, marginTop: 24, padding: 20 }}>
      <Text accessibilityRole="header" style={ui.label}>
        Community
      </Text>
      <Text style={ui.body}>Share your memes. Tell r/stonklana what fans did — and who it helped.</Text>
      {links.map(([label, url]) => (
        <ExternalLink key={url} label={label} url={url} style={{ minHeight: 48, justifyContent: 'center' }}>
          <Text style={{ color: colors.lime, fontWeight: '600' }}>{label} ↗</Text>
        </ExternalLink>
      ))}
      <PushRecapToggle />
    </View>
  )
}
