import { PropsWithChildren, ReactNode, useId } from 'react'
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native'
import Svg, { Circle, Defs, LinearGradient, Path, Stop } from 'react-native-svg'
import { isGain } from '@/features/market/numbers'
import { colors, isFlat, mono, percent, UNAVAILABLE, ui } from '@/constants/theme'

const iconPaths = {
  arrow: 'M5 12h14m-5-5 5 5-5 5',
  back: 'M19 12H5m5-5-5 5 5 5',
  external: 'M14 4h6v6m0-6L10 14M10 4H5a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-5',
  search: 'M16 16l5 5M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0',
  chart: 'M3 17l6-6 4 3 8-10m-6 0h6v6',
  stocks: 'M4 20V10h4v10m4 0V4h4v16m4 0V8h3v12',
  close: 'M6 6l12 12M6 18 18 6',
  chevron: 'M9 5l7 7-7 7',
  down: 'm6 9 6 6 6-6',
  layers: 'm12 3 10 5-10 5L2 8l10-5Zm-10 9 10 5 10-5M2 16l10 5 10-5',
  info: 'M12 11v6m0-10v.1M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0',
  link: 'm9 15 6-6m-8 3-2 2a4 4 0 0 0 6 6l3-3m3-5 2-2a4 4 0 0 0-6-6l-3 3',
}

export function Icon({
  name,
  size = 20,
  color = colors.muted,
}: {
  name: keyof typeof iconPaths
  size?: number
  color?: string
}) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path d={iconPaths[name]} stroke={color} strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  )
}

export function BrandMark({ size = 32 }: { size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 36 36" fill="none">
      <Path
        d="M4 25 13 16l6 6L31 9M21 9h10v10"
        stroke={colors.lime}
        strokeWidth={5}
        strokeLinecap="square"
        strokeLinejoin="miter"
      />
      <Path d="M4 11h8M4 17h3" stroke={colors.lime} strokeWidth={3} />
    </Svg>
  )
}

export function SolanaMark() {
  return (
    <Svg width={15} height={14} viewBox="0 0 20 16">
      <Path d="m4 1 15 0-3 3H1Zm-3 5h15l3 3H4Zm3 5h15l-3 3H1Z" fill={colors.lime} />
    </Svg>
  )
}

export function XMark({ size = 16, color = colors.text }: { size?: number; color?: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path
        d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z"
        fill={color}
      />
    </Svg>
  )
}

export function RedditMark({ size = 17, color = colors.text }: { size?: number; color?: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path
        d="M12 22c5.523 0 10-4.477 10-10S17.523 2 12 2 2 6.477 2 12s4.477 10 10 10Z"
        stroke={color}
        strokeWidth={1.6}
      />
      <Path
        d="M17.4 12.1c.6 0 1.1.5 1.1 1.1 0 .5-.3.9-.7 1.05.03.18.05.36.05.55 0 2.32-2.62 4.2-5.85 4.2s-5.85-1.88-5.85-4.2c0-.19.02-.37.05-.55a1.1 1.1 0 0 1-.7-1.05c0-.6.5-1.1 1.1-1.1.3 0 .58.12.78.32 1.02-.7 2.4-1.14 3.92-1.2l.84-3.78a.35.35 0 0 1 .42-.27l2.63.56a.85.85 0 1 1-.16.71l-2.25-.48-.68 3.12c1.46.08 2.78.52 3.76 1.2.2-.2.48-.32.78-.32Z"
        fill={color}
      />
      <Circle cx={9.8} cy={13.7} r={0.95} fill={colors.bg} />
      <Circle cx={14.2} cy={13.7} r={0.95} fill={colors.bg} />
      <Path
        d="M9.6 16.2c.65.5 1.5.75 2.4.75s1.75-.25 2.4-.75"
        stroke={colors.bg}
        strokeWidth={1.2}
        strokeLinecap="round"
      />
    </Svg>
  )
}

export function Sparkline({
  data,
  positive = true,
  color,
  fill = false,
  height = 40,
}: {
  data: readonly number[]
  /** `null` means the direction is unknown: the line is drawn dim, never green or red. */
  positive?: boolean | null
  color?: string
  fill?: boolean
  height?: number
}) {
  const id = useId().replaceAll(':', '')
  const series = data.filter((value) => Number.isFinite(value))
  const stroke = color ?? (positive === null ? colors.dim : positive ? colors.green : colors.red)
  if (series.length < 2) {
    return (
      <Svg width="100%" height={height} viewBox="0 0 200 64" preserveAspectRatio="none">
        <Path d="M0,32 L200,32" stroke={colors.dim} strokeWidth={2} fill="none" vectorEffect="non-scaling-stroke" />
      </Svg>
    )
  }
  const min = Math.min(...series)
  const span = Math.max(...series) - min
  // Scale to the series itself; a constant series sits on the centre line.
  const y = (value: number) => (span === 0 ? 32 : 60 - ((value - min) / span) * 56)
  const path = `M${series.map((value, index) => `${(index / (series.length - 1)) * 200},${y(value)}`).join(' L')}`
  return (
    <Svg width="100%" height={height} viewBox="0 0 200 64" preserveAspectRatio="none">
      <Defs>
        <LinearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor={stroke} stopOpacity={0.22} />
          <Stop offset="1" stopColor={stroke} stopOpacity={0} />
        </LinearGradient>
      </Defs>
      {fill && <Path d={`${path} L200,64 L0,64 Z`} fill={`url(#${id})`} />}
      <Path
        d={path}
        stroke={stroke}
        strokeWidth={2}
        fill="none"
        strokeLinecap="round"
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
      />
    </Svg>
  )
}

export function TokenMark({
  mark,
  color,
  ink,
  size = 42,
  round = false,
}: {
  mark: string
  color: string
  ink: string
  size?: number
  round?: boolean
}) {
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: round ? size / 2 : size * 0.29,
        backgroundColor: color,
        alignItems: 'center',
        justifyContent: 'center',
        flexShrink: 0,
      }}
    >
      <Text style={{ color: ink, fontSize: size * 0.49, fontWeight: '800', letterSpacing: -1 }}>{mark}</Text>
    </View>
  )
}

export function Change({ value, small = false }: { value: number | null | undefined; small?: boolean }) {
  const gain = isGain(value)
  const flat = gain !== null && isFlat(value as number)
  return (
    <Text
      style={{
        color: gain === null ? colors.dim : flat ? colors.muted : gain ? colors.green : colors.red,
        fontFamily: mono,
        fontSize: small ? 11 : 13,
        fontWeight: '500',
      }}
    >
      {percent(value)}
    </Text>
  )
}

export function Pill({ children, accent = false }: PropsWithChildren<{ accent?: boolean }>) {
  return (
    <View style={[s.pill, accent && { backgroundColor: colors.limeDark, borderColor: '#3D4E2B' }]}>
      <Text style={{ fontSize: 11, color: accent ? colors.lime : colors.muted, fontWeight: '600', letterSpacing: 0.4 }}>
        {children}
      </Text>
    </View>
  )
}

export function Metric({
  label,
  value,
  note,
  light = false,
  loading = false,
}: {
  label: string
  value: string
  note?: string
  light?: boolean
  /** Shows a placeholder bar instead of a value while the first snapshot is in flight. */
  loading?: boolean
}) {
  return (
    <View style={{ gap: 8, flex: 1 }}>
      <Text style={[ui.label, light && { color: '#4B6034' }]}>{label}</Text>
      {loading ? (
        <View style={{ height: 32, justifyContent: 'center' }}>
          <View style={{ width: '60%', height: 18, borderRadius: 5, backgroundColor: colors.raised }} />
        </View>
      ) : (
        <Text style={[s.metric, light && { color: colors.ink }, value === UNAVAILABLE && { color: colors.dim }]}>
          {value}
        </Text>
      )}
      {note && <Text style={{ color: light ? '#4B6034' : colors.dim, fontSize: 11 }}>{note}</Text>}
    </View>
  )
}

export function SearchField({
  value,
  onChangeText,
  placeholder,
}: {
  value: string
  onChangeText: (text: string) => void
  placeholder: string
}) {
  return (
    <View style={s.search}>
      <Icon name="search" size={17} />
      <TextInput
        accessibilityLabel={placeholder}
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={colors.dim}
        autoCapitalize="none"
        autoCorrect={false}
        selectionColor={colors.lime}
        style={s.searchInput}
      />
      {value.length > 0 && (
        <Pressable
          accessibilityLabel="Clear search"
          accessibilityRole="button"
          onPress={() => onChangeText('')}
          hitSlop={10}
          style={s.clear}
        >
          <Icon name="close" size={16} />
        </Pressable>
      )}
    </View>
  )
}

export function Chips({
  options,
  value,
  onChange,
}: {
  options: string[]
  value: string
  onChange: (value: string) => void
}) {
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
      <View accessibilityRole="tablist" style={{ flexDirection: 'row', gap: 6 }}>
        {options.map((option) => (
          <Pressable
            key={option}
            accessibilityRole="tab"
            accessibilityState={{ selected: option === value }}
            onPress={() => onChange(option)}
            style={[s.chip, option === value && s.chipActive]}
          >
            <Text style={{ fontSize: 12, fontWeight: '500', color: option === value ? colors.text : colors.muted }}>
              {option}
            </Text>
          </Pressable>
        ))}
      </View>
    </ScrollView>
  )
}

export function Action({
  children,
  onPress,
  quiet = false,
}: PropsWithChildren<{ onPress: () => void; quiet?: boolean }>) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      style={({ pressed }) => [s.action, quiet && { backgroundColor: colors.raised }, pressed && { opacity: 0.8 }]}
    >
      <Text style={{ color: quiet ? colors.text : colors.ink, fontWeight: '700', fontSize: 13 }}>{children}</Text>
      <Icon name="arrow" size={17} color={quiet ? colors.text : colors.ink} />
    </Pressable>
  )
}

export function EmptyResults({ onReset }: { onReset: () => void }) {
  return (
    <View style={s.empty}>
      <Icon name="search" size={28} color={colors.lime} />
      <Text style={ui.title}>Nothing in this corner.</Text>
      <Text style={[ui.body, { textAlign: 'center' }]}>Try another name or ticker.</Text>
      <Action quiet onPress={onReset}>
        Reset filters
      </Action>
    </View>
  )
}

/**
 * A centred dialog. `footer` stays pinned below the scrolling body, so a primary action is never
 * pushed under the on-screen keyboard (UX audit U-06): Android resizes the modal window for the
 * keyboard, iOS needs the KeyboardAvoidingView.
 */
export function Sheet({
  title,
  kicker,
  children,
  footer,
  onClose,
}: PropsWithChildren<{ title: string; kicker: string; footer?: ReactNode; onClose: () => void }>) {
  return (
    <Modal transparent visible animationType="fade" onRequestClose={onClose}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={s.overlay}>
        <Pressable accessibilityLabel="Dismiss dialog" onPress={onClose} style={StyleSheet.absoluteFill} />
        <View accessibilityViewIsModal style={s.sheet}>
          <View style={ui.between}>
            <Text style={[ui.label, { color: colors.lime }]}>{kicker}</Text>
            <Pressable accessibilityRole="button" accessibilityLabel="Close dialog" onPress={onClose} style={s.close}>
              <Icon name="close" />
            </Pressable>
          </View>
          <ScrollView
            style={s.sheetBody}
            contentContainerStyle={s.sheetBodyContent}
            keyboardShouldPersistTaps="handled"
          >
            <Text accessibilityRole="header" style={[ui.title, { fontSize: 30 }]}>
              {title}
            </Text>
            {children}
          </ScrollView>
          {footer != null && <View style={s.sheetFooter}>{footer}</View>}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  )
}

export function OrbitArtwork() {
  return (
    <Svg width="100%" height="100%" viewBox="0 0 270 200" fill="none">
      <Circle cx="147" cy="109" r="83" stroke="#526A36" strokeOpacity={0.23} />
      <Circle cx="147" cy="109" r="58" stroke="#526A36" strokeOpacity={0.3} />
      <Circle cx="147" cy="109" r="32" fill="#C0E773" />
      <Path d="M15 160 86 89l43 35L235 21M195 21h40v40" stroke={colors.ink} strokeWidth={14} strokeLinecap="square" />
      <Circle cx="86" cy="89" r="6" fill={colors.lime} />
      <Circle cx="129" cy="124" r="6" fill={colors.lime} />
      <Path d="M218 137v16m-8-8h16M42 32v10m-5-5h10" stroke="#526A36" strokeWidth={2} />
      <Circle cx="199" cy="186" r="3" fill="#526A36" />
    </Svg>
  )
}

const s = StyleSheet.create({
  pill: {
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 6,
    backgroundColor: colors.raised,
    borderWidth: 1,
    borderColor: colors.border,
    alignSelf: 'flex-start',
  },
  metric: { color: colors.text, fontSize: 27, fontWeight: '500', letterSpacing: -1, fontVariant: ['tabular-nums'] },
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: colors.panel,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 9,
    paddingLeft: 13,
    minHeight: 44,
  },
  searchInput: { flex: 1, minWidth: 0, color: colors.text, fontSize: 12, paddingVertical: 12, paddingRight: 12 },
  clear: { minWidth: 40, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  chip: {
    minHeight: 44,
    paddingHorizontal: 15,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: 'transparent',
  },
  chipActive: { backgroundColor: colors.raised, borderColor: '#414938' },
  action: {
    minHeight: 46,
    paddingHorizontal: 18,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 16,
    backgroundColor: colors.lime,
    borderRadius: 9,
  },
  empty: { paddingVertical: 50, paddingHorizontal: 24, alignItems: 'center', gap: 18 },
  overlay: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0,0,0,0.72)',
    padding: 22,
  },
  sheet: {
    width: '100%',
    maxWidth: 430,
    maxHeight: '100%',
    borderRadius: 22,
    padding: 26,
    backgroundColor: colors.panel,
    borderWidth: 1,
    borderColor: '#424C38',
    gap: 20,
  },
  sheetBody: { flexGrow: 0, flexShrink: 1 },
  sheetBodyContent: { gap: 20 },
  sheetFooter: { gap: 10 },
  close: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 22,
    backgroundColor: colors.raised,
  },
})
