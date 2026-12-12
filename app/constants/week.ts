const DAY = 86_400_000
const WEEK = DAY * 7
export const FIRST_WEEK = '2027-q1-w1'

function firstMonday(year: number, quarter: number) {
  const first = Date.UTC(year, (quarter - 1) * 3, 1)
  return first + ((8 - new Date(first).getUTCDay()) % 7) * DAY
}

/** Weeks start Monday UTC. Week 1 starts on the quarter's first Monday.
 * Earlier days finish the previous quarter's last week. */
export function weekId(date: Date) {
  if (!Number.isFinite(date.getTime())) throw new Error('Invalid date')
  const monday = new Date(date.getTime() - ((date.getUTCDay() + 6) % 7) * DAY)
  const year = monday.getUTCFullYear()
  const quarter = Math.floor(monday.getUTCMonth() / 3) + 1
  const week = 1 + Math.floor((monday.getTime() - firstMonday(year, quarter)) / WEEK)
  return `${year}-q${quarter}-w${week}`
}

export function weekWindow(id: string) {
  const match = /^([1-9]\d{3})-q([1-4])-w([1-9]\d?)$/.exec(id)
  if (!match) throw new Error('Invalid week id')
  const start = firstMonday(Number(match[1]), Number(match[2])) + (Number(match[3]) - 1) * WEEK
  if (weekId(new Date(start)) !== id) throw new Error('Invalid week id')
  return { start: new Date(start).toISOString(), end: new Date(start + WEEK - 1000).toISOString() }
}

export function archiveEligible(id: string, now: Date) {
  const { start, end } = weekWindow(id)
  return start >= weekWindow(FIRST_WEEK).start && Date.parse(end) + 1000 <= now.getTime()
}
