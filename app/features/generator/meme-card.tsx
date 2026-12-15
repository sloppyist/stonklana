import type { Ref } from 'react'
import { View } from 'react-native'
import Svg, { G, Rect, Path, Text } from 'react-native-svg'
import { Scene } from './scenes'
import { credit, type Stat } from './stats'
import { captionLines, type Template } from './templates'

export const memeSize = { width: 1200, height: 1460 }
const ink = '#17141d'
export function MemeCard({
  ref,
  stat,
  asset,
  caption,
  template,
}: {
  ref: Ref<Svg>
  stat: Stat | null
  asset: string
  caption: string
  template: Template
}) {
  const [first, ...rest] = caption.split('\n')
  const top = captionLines(first)
  const bottom = captionLines(rest.join(' '))
  const header = stat?.asset ?? asset
  const text = (line: string, y: number, max: number, width = 1080) => (
    <Text
      x={60}
      y={y}
      fill={ink}
      fontFamily="sans-serif"
      fontWeight="bold"
      fontSize={Math.min(max, width / (0.69 * Math.max(Array.from(line).length, 1)))}
    >
      {line}
    </Text>
  )
  function block(lines: string[], center: number) {
    const step = Math.min(76, 174 / Math.max(1, lines.length))
    return lines.map((line, i) => (
      <G key={i}>{text(line, center + (i - (lines.length - 1) / 2) * step + step * 0.32, step * 0.93)}</G>
    ))
  }
  return (
    <View
      accessible
      accessibilityLabel={[header, template.name, caption, stat?.label, stat?.value, stat?.window].join(', ')}
      style={{ width: '100%', aspectRatio: memeSize.width / memeSize.height }}
    >
      <Svg ref={ref} viewBox="0 0 1200 1460" width="100%" height="100%">
        <Rect width={1200} height={1460} fill="#cbb6fe" />
        {text('stonklana.', 88, 64)}
        <Rect x={540} y={26} width={600} height={80} rx={14} fill={ink} />
        <Text
          x={840}
          y={81}
          textAnchor="middle"
          fill="white"
          fontWeight="bold"
          fontSize={Math.min(48, 670 / header.length)}
        >
          {header}
        </Text>
        <Path d="M60 130H1140M60 1210H1140M60 1322H1140" stroke={ink} strokeWidth={5} />
        {block(top, 228)}
        <Rect x={60} y={325} width={1080} height={642} rx={16} fill="white" />
        <G transform="translate(60 325) scale(2.673)">
          <Scene name={template.name} />
        </G>
        {block(bottom, 1060)}
        {stat ? (
          <>
            {text(stat.label, 1190, 42)}
            {text(stat.value, 1289, 76)}
            {text(stat.window, 1375, 38)}
            {text(credit(stat), 1430, 36)}
          </>
        ) : (
          text(header, 1289, 62)
        )}
      </Svg>
    </View>
  )
}
