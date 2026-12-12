const DAY = 86_400_000
const WEEK = DAY * 7
export const FIRST_WEEK = '2027-q1-w1'

function quarterStart(year: number, quarter: number) {
  return Date.UTC(year, (quarter - 1) * 3, 1)
}

/** Weeks are 7-day blocks counted from the quarter's first day (Q1 week 1 = Jan 1-7).
 * A week exists only if it fits inside its quarter, so the 1-6 leftover days at the end of a quarter
 * belong to no recap week. That keeps every week exactly 168 hourly candles. */
export function weekId(date: Date) {
  if (!Number.isFinite(date.getTime())) throw new Error('Invalid date')
  const year = date.getUTCFullYear()
  const quarter = Math.floor(date.getUTCMonth() / 3) + 1
  const week = 1 + Math.floor((date.getTime() - quarterStart(year, quarter)) / WEEK)
  const id = `${year}-q${quarter}-w${week}`
  weekWindow(id)
  return id
}

export function weekWindow(id: string) {
  const match = /^([1-9]\d{3})-q([1-4])-w([1-9]\d?)$/.exec(id)
  if (!match) throw new Error('Invalid week id')
  const year = Number(match[1])
  const quarter = Number(match[2])
  const start = quarterStart(year, quarter) + (Number(match[3]) - 1) * WEEK
  if (start + WEEK > quarterStart(year, quarter + 1)) throw new Error('Invalid week id')
  return { start: new Date(start).toISOString(), end: new Date(start + WEEK - 1000).toISOString() }
}

export function archiveEligible(id: string, now: Date) {
  const { start, end } = weekWindow(id)
  return start >= weekWindow(FIRST_WEEK).start && Date.parse(end) + 1000 <= now.getTime()
}
