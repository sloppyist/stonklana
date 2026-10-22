/**
 * Null-safe numeric helpers shared by the market screens (spec §8.2).
 *
 * Convention: a metric is "missing" when it is `null`, `undefined` or not a finite number.
 */
export type Maybe<T> = T | null | undefined

export function isMissing(value: Maybe<number>): value is null | undefined {
  return value == null || !Number.isFinite(value)
}

/** Sort direction: 'desc' puts the largest value first. */
export type SortDirection = 'asc' | 'desc'

/**
 * Returns a new array ordered by `getKey`, with items whose key is missing partitioned out and
 * appended last in their original relative order. Array#sort is stable, so ties also keep input
 * order, and sorting the same list twice gives the same result. Never mutates `items`.
 */
export function sortNullsLast<T>(
  items: readonly T[],
  getKey: (item: T) => Maybe<number>,
  direction: SortDirection = 'desc',
): T[] {
  const present: { item: T; key: number }[] = []
  const missing: T[] = []
  for (const item of items) {
    const key = getKey(item)
    if (isMissing(key)) missing.push(item)
    else present.push({ item, key })
  }
  const sign = direction === 'desc' ? -1 : 1
  present.sort((a, b) => (a.key < b.key ? -sign : a.key > b.key ? sign : 0))
  return [...present.map((entry) => entry.item), ...missing]
}

/** Sums the known values; `null` when none are known (never coerces missing to zero). */
export function sumKnown(values: readonly Maybe<number>[]): number | null {
  let total = 0
  let any = false
  for (const value of values) {
    if (isMissing(value)) continue
    total += value
    any = true
  }
  return any ? total : null
}

/** Case-insensitive substring match over optional identity fields; missing fields are skipped. */
export function matchesQuery(query: string, ...fields: Maybe<string>[]): boolean {
  const needle = query.toLowerCase().trim()
  if (!needle) return true
  return fields
    .filter((field): field is string => typeof field === 'string')
    .join(' ')
    .toLowerCase()
    .includes(needle)
}

/** Direction of a change: `null` when the value is missing, so callers never colour it. */
export function isGain(value: Maybe<number>): boolean | null {
  return isMissing(value) ? null : value >= 0
}
