import type { Ref } from 'react'
import { Platform, View } from 'react-native'
import Svg, { Circle, Image, Path, Rect, Text } from 'react-native-svg'
import { colors, mono } from '@/constants/theme'
import { captionLines, valueSize } from './templates'
import { credit, type Stat } from './stats'

const size = { width: 1200, height: 1000 }

export async function capturePng(svg: Svg | null, dimensions = size) {
  if (!svg) throw new Error('Preview unavailable')
  const png = await new Promise<string>((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('Image export timed out')), 10000)
    svg.toDataURL((data) => {
      clearTimeout(timeout)
      resolve(data)
    }, dimensions)
  })
  if (Platform.OS === 'web') return `data:image/png;base64,${png}`
  const { File, Paths } = await import('expo-file-system')
  const file = new File(Paths.cache, `stonklana-${Date.now()}.png`)
  file.write(png, { encoding: 'base64' })
  return file.uri
}

type Props = {
  ref: Ref<Svg>
  stat: Stat | null
  asset: string
  caption: string
  image?: string | number
  onLoad: () => void
}

export function ImageCard({ ref, stat, asset, caption, image, onLoad }: Props) {
  const lines = captionLines(caption)
  const offset = (4 - lines.length) * 41
  const accent = stat?.value.startsWith('-') ? colors.red : colors.lime
  const subject = Array.from(stat?.asset ?? asset)
  const label = subject.length > 29 ? subject.slice(0, 28).join('') + '…' : (stat?.asset ?? asset)
  return (
    <View
      accessible
      accessibilityLabel={
        stat ? `${stat.asset}, ${stat.label}, ${stat.value}, ${stat.window}, ${caption}` : `${asset}, ${caption}`
      }
      style={{ aspectRatio: 1.2, width: '100%' }}
    >
      <Svg ref={ref} viewBox="0 0 1200 1000" width="100%" height="100%">
        <Rect width={1200} height={1000} fill={colors.bg} />
        <Circle cx={1040} cy={-40} r={470} fill={colors.limeDark} />
        <Circle cx={1040} cy={-40} r={535} fill="none" stroke="#36422B" strokeWidth={3} />
        <Text fontFamily="sans-serif" x={62} y={96} fontSize={36} fill={colors.text} fontWeight="700">
          {label}
        </Text>
        {stat && (
          <Text fontFamily="sans-serif" x={62} y={195 + offset} fontSize={42} fill={colors.muted}>
            {stat.label}
          </Text>
        )}
        {image !== undefined && (
          <Image
            href={image}
            x={625}
            y={135 + offset}
            width={510}
            height={365}
            preserveAspectRatio="xMidYMid meet"
            onLoad={onLoad}
          />
        )}
        {stat && (
          <Text
            x={54}
            y={407 + offset}
            fontSize={valueSize(stat.value, image !== undefined)}
            fontWeight="700"
            fontFamily={mono}
            fill={accent}
          >
            {stat.value}
          </Text>
        )}
        <Path d={`M64 ${522 + offset} H186`} stroke={accent} strokeWidth={9} />
        {lines.map((line, i) => (
          <Text fontFamily="sans-serif" key={i} x={62} y={593 + offset + 58 * i} fontSize={44} fill={colors.text}>
            {line}
          </Text>
        ))}
        <Path d="M62 825 H1138" stroke={colors.border} strokeWidth={3} />
        {stat && (
          <Text
            fontFamily="sans-serif"
            x={62}
            y={892}
            fontSize={Math.min(35, 1520 / stat.window.length)}
            fill={colors.muted}
          >
            {stat.window}
          </Text>
        )}
        <Text fontFamily="sans-serif" x={62} y={953} fontSize={33} fill={colors.lime} fontWeight="700">
          stonklana
        </Text>
        {stat && (
          <Text
            fontFamily="sans-serif"
            x={1138}
            y={953}
            textAnchor="end"
            fontSize={Math.min(32, 1220 / credit(stat).length)}
            fill={colors.text}
          >
            {credit(stat)}
          </Text>
        )}
      </Svg>
    </View>
  )
}
