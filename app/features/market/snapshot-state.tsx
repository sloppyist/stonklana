import type { UseQueryResult } from '@tanstack/react-query'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { colors, ui } from '@/constants/theme'
import type { Coverage, Envelope } from '@/features/snapshot/types'
import { Action, Icon } from './ui'

/**
 * Spec §5.3 / §8.1, revised by UX audit U-02. The stale badge shows when either
 *  - a scheduled refresh was missed: `generatedAt` is older than twice the published refresh
 *    interval (or this fixed age when the snapshot does not say), or
 *  - a source stopped updating inside on-time builds: `observedFrom` is older than
 *    `sourceStaleAfterMs` — a generous bound, because the oldest source reading is minutes old even
 *    in a snapshot built on time, and badging that read as "broken" on every first load.
 * Without `generatedAt` it falls back to `observedFrom` against `STALE_AFTER_MS`-style bounds.
 */
export const STALE_AFTER_MS = 120_000

/** Floor for the source-age bound: slow sources legitimately lag the build by a few minutes. */
export const SOURCE_STALE_FLOOR_MS = 10 * 60_000

/** The age past which a snapshot refreshed every `refreshIntervalMs` counts as stale. */
export function staleAfterMs(refreshIntervalMs: number | undefined): number {
  return refreshIntervalMs !== undefined && refreshIntervalMs > 0 ? 2 * refreshIntervalMs : STALE_AFTER_MS
}

/** The oldest-source-reading age past which a source counts as stopped (see `STALE_AFTER_MS`). */
export function sourceStaleAfterMs(refreshIntervalMs: number | undefined): number {
  return Math.max((5 * staleAfterMs(refreshIntervalMs)) / 2, SOURCE_STALE_FLOOR_MS)
}

/** How often the provenance line re-evaluates age. Staleness is driven by this clock, never by fetches. */
const TICK_MS = 1_000

/**
 * Wall clock for the provenance line. `null` until mounted: the static export pre-renders in Node
 * (and in another time zone), so nothing clock- or locale-dependent may render on the first pass.
 */
export function useNow(intervalMs = TICK_MS): number | null {
  const [now, setNow] = useState<number | null>(null)
  useEffect(() => {
    setNow(Date.now())
    const id = setInterval(() => setNow(Date.now()), intervalMs)
    return () => clearInterval(id)
  }, [intervalMs])
  return now
}

export type Freshness =
  | { kind: 'fresh'; observedAt: number; ageMs: number }
  | { kind: 'stale'; observedAt: number; ageMs: number }
  | { kind: 'unknown' }

/** Age of a snapshot against `now`. A `null` or unparseable `observedFrom` is unknown, never fresh. */
export function freshness(observedFrom: string | null, now: number, staleAfter = STALE_AFTER_MS): Freshness {
  const observedAt = observedFrom === null ? Number.NaN : Date.parse(observedFrom)
  if (Number.isNaN(observedAt)) return { kind: 'unknown' }
  const ageMs = Math.max(now - observedAt, 0)
  return { kind: ageMs > staleAfter ? 'stale' : 'fresh', observedAt, ageMs }
}

export function formatClock(timestamp: number): string {
  const date = new Date(timestamp)
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
}

export function formatAge(ageMs: number): string {
  const minutes = Math.floor(ageMs / 60_000)
  if (minutes < 1) return `${Math.max(Math.floor(ageMs / 1000), 0)}s old`
  if (minutes < 60) return `${minutes}m old`
  const hours = Math.floor(minutes / 60)
  return hours < 24 ? `${hours}h old` : `${Math.floor(hours / 24)}d old`
}

/**
 * The §8.1 state machine over a snapshot query, independent of which endpoint it is.
 *
 * - `loading`: nothing cached and a request is pending (a skeleton, never a bare spinner).
 * - `error`: nothing cached and the request failed (full error state).
 * - `ready`: a snapshot is present. `refreshError` is set when the latest refresh failed; the
 *   snapshot and its original `observedFrom` are kept, so staleness keeps advancing.
 *
 * An empty list inside a successful snapshot is `ready` — the screen decides what empty means.
 */
export type SnapshotView<T> =
  | { phase: 'loading' }
  | { phase: 'error'; error: unknown; retry: () => void; retrying: boolean }
  | {
      phase: 'ready'
      snapshot: Envelope<T>
      refreshError: unknown
      /** Epoch ms of the last successful fetch; `null` if the data was only ever a pre-rendered seed. */
      lastSucceededAt: number | null
      dismissStrip: () => void
      retry: () => void
      retrying: boolean
    }

export function useSnapshotView<T>(query: UseQueryResult<Envelope<T>>): {
  view: SnapshotView<T>
  /** Props for `AppFrame`: pull-to-refresh runs an explicit refetch. */
  pull: { onRefresh: () => Promise<void>; refreshing: boolean }
} {
  const { data, error, isError, isFetching, dataUpdatedAt, errorUpdatedAt, refetch } = query
  const [refreshing, setRefreshing] = useState(false)
  const [dismissedAt, setDismissedAt] = useState(0)
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  const retry = useCallback(() => {
    void refetch()
  }, [refetch])
  const onRefresh = useCallback(async () => {
    setRefreshing(true)
    try {
      await refetch()
    } finally {
      if (mounted.current) setRefreshing(false)
    }
  }, [refetch])
  const pull = { onRefresh, refreshing }

  if (!data) {
    if (isError) return { view: { phase: 'error', error, retry, retrying: isFetching }, pull }
    return { view: { phase: 'loading' }, pull }
  }
  // A failure is current only if it is newer than the last success and has not been dismissed.
  const failed = isError && errorUpdatedAt > dataUpdatedAt && errorUpdatedAt > dismissedAt
  return {
    view: {
      phase: 'ready',
      snapshot: data,
      refreshError: failed ? error : null,
      lastSucceededAt: dataUpdatedAt > 0 ? dataUpdatedAt : null,
      dismissStrip: () => setDismissedAt(errorUpdatedAt),
      retry,
      retrying: isFetching,
    },
    pull,
  }
}

/**
 * "As of HH:MM" from the oldest source observation, with a stale badge past `staleAfter` (see
 * `staleAfterMs`) and an explicit unknown-age label. Owns its own ticking clock so only this line
 * re-renders each second.
 */
export function ProvenanceLine({
  observedFrom,
  generatedAt,
  staleAfter = STALE_AFTER_MS,
  sourceStaleAfter = SOURCE_STALE_FLOOR_MS,
  now: injected,
}: {
  observedFrom: string | null
  /** When the snapshot was built; with it, staleness follows `STALE_AFTER_MS`'s two rules. */
  generatedAt?: string | null
  staleAfter?: number
  /** Bound on the oldest source reading's age when `generatedAt` is given. */
  sourceStaleAfter?: number
  now?: number
}) {
  const ticking = useNow()
  const now = injected ?? ticking
  const state = now === null ? null : provenanceState(observedFrom, generatedAt, now, staleAfter, sourceStaleAfter)
  return (
    <View style={[ui.row, s.provenance]} accessibilityLiveRegion="polite" testID="provenance">
      {state === null ? (
        // Pre-render / first paint: no clock yet, so nothing time-dependent is claimed.
        <Text style={s.asOf}>As of …</Text>
      ) : state.kind === 'unknown' ? (
        <>
          <Text style={s.asOf}>Data age unknown</Text>
          <Badge label="AGE UNKNOWN" />
        </>
      ) : (
        <>
          <Text style={s.asOf}>As of {formatClock(state.observedAt)}</Text>
          {state.kind === 'stale' && <Badge label={`STALE · ${formatAge(state.ageMs).toUpperCase()}`} />}
        </>
      )}
    </View>
  )
}

/** Freshness for the provenance line: see `STALE_AFTER_MS` for the two rules. */
export function provenanceState(
  observedFrom: string | null,
  generatedAt: string | null | undefined,
  now: number,
  staleAfter = STALE_AFTER_MS,
  sourceStaleAfter = SOURCE_STALE_FLOOR_MS,
): Freshness {
  const observed = freshness(observedFrom, now, generatedAt ? sourceStaleAfter : staleAfter)
  const built = generatedAt ? freshness(generatedAt, now, staleAfter) : null
  if (observed.kind === 'unknown' || built === null || built.kind === 'unknown') return observed
  if (observed.kind === 'stale') return observed // a source stopped: its own age is the honest one
  if (built.kind === 'stale') return { ...observed, kind: 'stale', ageMs: built.ageMs }
  return observed
}

function Badge({ label }: { label: string }) {
  return (
    <View style={s.badge} accessibilityLabel={label}>
      <Text style={s.badgeText}>{label}</Text>
    </View>
  )
}

/**
 * Coverage summary, only when coverage is incomplete. One neutral line by default (not a warning:
 * partial coverage is the normal state, UX audit U-04); pressing it discloses every note verbatim
 * (spec §5.3 / §8).
 */
export function CoverageNotes({ coverage }: { coverage: Coverage }) {
  const [expanded, setExpanded] = useState(false)
  if (coverage.complete) return null
  const count = coverage.notes.length
  const summary = [
    'Partial coverage',
    ...(count > 0 ? [`${count} ${count === 1 ? 'note' : 'notes'}`] : []),
    ...(coverage.unverifiedPairings > 0 ? [`${coverage.unverifiedPairings} unverified`] : []),
  ].join(' · ')
  return (
    <View style={s.coverage} testID="coverage-notes">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${summary}. ${expanded ? 'Hide' : 'Show'} coverage notes`}
        accessibilityState={{ expanded }}
        onPress={() => setExpanded((value) => !value)}
        style={s.coverageHeader}
      >
        <Icon name="info" size={14} color={colors.muted} />
        <Text style={s.coverageSummary} numberOfLines={1}>
          {summary}
        </Text>
        <View style={{ transform: [{ rotate: expanded ? '-90deg' : '90deg' }] }}>
          <Icon name="chevron" size={14} color={colors.muted} />
        </View>
      </Pressable>
      {expanded && (
        <View style={s.coverageNotes}>
          {coverage.notes.map((note, index) => (
            <Text key={index} style={s.coverageNote}>
              {note}
            </Text>
          ))}
        </View>
      )}
    </View>
  )
}

/** Provenance line and coverage notes together — the block that sits beside every screen's totals. */
export function Provenance({ snapshot }: { snapshot: Envelope<unknown> }) {
  return (
    <View style={{ gap: 10 }}>
      <ProvenanceLine
        observedFrom={snapshot.observedFrom}
        generatedAt={snapshot.generatedAt}
        staleAfter={staleAfterMs(snapshot.refreshIntervalMs)}
        sourceStaleAfter={sourceStaleAfterMs(snapshot.refreshIntervalMs)}
      />
      <CoverageNotes coverage={snapshot.coverage} />
    </View>
  )
}

/** A failed refresh over retained rows: what failed, when it last succeeded, retry and dismiss. */
export function RefreshFailedStrip({
  what,
  lastSucceededAt,
  asOf,
  onRetry,
  onDismiss,
  retrying,
}: {
  what: string
  lastSucceededAt: number | null
  /** Fallback when no fetch ever succeeded (the rows were only a pre-rendered seed). */
  asOf: string | null
  onRetry: () => void
  onDismiss: () => void
  retrying: boolean
}) {
  const since = lastSucceededAt === null ? null : formatClock(lastSucceededAt)
  const fallback = asOf !== null && !Number.isNaN(Date.parse(asOf)) ? formatClock(Date.parse(asOf)) : null
  return (
    <View style={s.strip} accessibilityRole="alert" testID="refresh-failed-strip">
      <Icon name="info" size={16} color={colors.red} />
      <View style={{ flex: 1, minWidth: 180, gap: 3 }}>
        <Text style={s.stripTitle}>Couldn’t refresh {what}.</Text>
        <Text style={s.stripBody}>
          {since
            ? `Showing the last good data, last updated at ${since}.`
            : fallback
              ? `Showing the data as of ${fallback}; no refresh has succeeded yet.`
              : 'Showing the last good data; no refresh has succeeded yet.'}
        </Text>
      </View>
      <View style={[ui.row, { gap: 8 }]}>
        <Pressable accessibilityRole="button" accessibilityLabel="Retry" onPress={onRetry} style={s.stripButton}>
          <Text style={s.stripButtonText}>{retrying ? 'Retrying…' : 'Retry'}</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Dismiss"
          onPress={onDismiss}
          style={[s.stripButton, { minWidth: 44 }]}
        >
          <Icon name="close" size={14} />
        </Pressable>
      </View>
    </View>
  )
}

/** Nothing cached and the request failed: the screen's whole content, with retry. Navigation stays in the frame. */
export function ErrorState({ what, onRetry, retrying }: { what: string; onRetry: () => void; retrying: boolean }) {
  return (
    <View style={s.errorBox} accessibilityRole="alert" testID="error-state">
      <Icon name="info" size={28} color={colors.red} />
      <Text accessibilityRole="header" style={[ui.title, { textAlign: 'center' }]}>
        Couldn’t load {what}.
      </Text>
      <Text style={[ui.body, { textAlign: 'center', maxWidth: 380 }]}>
        We couldn’t reach the data service. Check your connection and try again.
      </Text>
      <Action onPress={onRetry}>{retrying ? 'Retrying…' : 'Try again'}</Action>
    </View>
  )
}

/** A valid empty result — distinct from an error and from "no filter matches". */
export function EmptyState({ title, body }: { title: string; body: string }) {
  return (
    <View style={s.emptyBox} testID="empty-state">
      <Icon name="layers" size={26} color={colors.lime} />
      <Text style={ui.title}>{title}</Text>
      <Text style={[ui.body, { textAlign: 'center', maxWidth: 380 }]}>{body}</Text>
    </View>
  )
}

/** A grey placeholder block. */
export function SkeletonBlock({
  width,
  height,
  radius = 6,
}: {
  width: number | `${number}%`
  height: number
  radius?: number
}) {
  return <View style={{ width, height, borderRadius: radius, backgroundColor: colors.raised }} />
}

/**
 * Placeholder rows at the real row height (`rowHeight` includes the 1px top border the real rows
 * draw), so nothing reflows when data arrives. `count` is 6–8 per spec §8.1.
 */
export function SkeletonRows({
  rowHeight,
  count = 7,
  compact,
}: {
  rowHeight: number
  count?: number
  compact: boolean
}) {
  return (
    <View testID="skeleton-rows" accessibilityLabel="Loading" accessibilityState={{ busy: true }}>
      {Array.from({ length: count }, (_, index) => (
        <View
          key={index}
          testID="skeleton-row"
          style={[s.skeletonRow, { height: rowHeight, paddingHorizontal: compact ? 12 : 22 }]}
        >
          <SkeletonBlock width={compact ? 36 : 42} height={compact ? 36 : 42} radius={compact ? 18 : 21} />
          <View style={{ flex: 1, gap: 8 }}>
            <SkeletonBlock width="45%" height={12} />
            <SkeletonBlock width="25%" height={9} />
          </View>
          <View style={{ alignItems: 'flex-end', gap: 8 }}>
            <SkeletonBlock width={compact ? 56 : 90} height={12} />
            <SkeletonBlock width={compact ? 40 : 60} height={9} />
          </View>
        </View>
      ))}
    </View>
  )
}

const s = StyleSheet.create({
  provenance: { gap: 10, flexWrap: 'wrap' },
  asOf: { color: colors.muted, fontSize: 11, fontVariant: ['tabular-nums'] },
  badge: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#5B4D22',
    backgroundColor: '#2A2412',
  },
  badgeText: { color: colors.amber, fontSize: 11, fontWeight: '700', letterSpacing: 0.8 },
  coverage: {
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: 'transparent',
    borderRadius: 10,
  },
  coverageHeader: {
    flexDirection: 'row',
    gap: 8,
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 9,
    minHeight: 36,
  },
  coverageSummary: { flex: 1, color: colors.muted, fontSize: 12, fontWeight: '500' },
  coverageNotes: { gap: 6, paddingHorizontal: 12, paddingBottom: 12 },
  coverageNote: { color: colors.muted, fontSize: 11, lineHeight: 17 },
  strip: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 12,
    padding: 12,
    marginBottom: 20,
    borderWidth: 1,
    borderColor: '#5A2F29',
    backgroundColor: '#241613',
    borderRadius: 10,
  },
  stripTitle: { color: colors.text, fontSize: 12, fontWeight: '600' },
  stripBody: { color: colors.muted, fontSize: 11 },
  stripButton: {
    minHeight: 44,
    paddingHorizontal: 14,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 8,
    backgroundColor: colors.raised,
  },
  stripButtonText: { color: colors.text, fontSize: 12, fontWeight: '600' },
  errorBox: { alignItems: 'center', justifyContent: 'center', gap: 18, paddingVertical: 96, paddingHorizontal: 20 },
  emptyBox: { alignItems: 'center', gap: 14, paddingVertical: 56, paddingHorizontal: 24 },
  skeletonRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 13,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
})
