import { render, screen } from '@testing-library/react-native'
import { afterEach, expect, it, vi } from 'vitest'
import { CommunityCard } from './community-card'

const flags = vi.hoisted(() => ({ community: true, latestWeek: '2027-q1-w1' as string | null }))
vi.mock('@/features/snapshot/flags', () => ({ useFlags: () => flags }))
afterEach(() => {
  vi.useRealTimers()
})

it('stays hidden unless the community accounts are enabled', async () => {
  flags.community = false
  await render(<CommunityCard />)
  expect(screen.queryByText('Community')).toBeNull()
})
it.each([
  ['2027-01-04', '2027-q1-w1', false],
  ['2027-01-11', null, false],
  ['2027-01-11', '../bad', false],
  ['2027-01-11', '2026-q4-w10', false],
  ['2027-01-11', '2027-q1-w1', true],
] as const)('checks publication on %s with latest week %s', async (date, id, visible) => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(date))
  flags.community = true
  flags.latestWeek = id
  await render(<CommunityCard />)
  expect(screen.getByLabelText('r/stonklana')).toBeTruthy()
  expect(screen.getByLabelText('@stonklana')).toBeTruthy()
  expect(Boolean(screen.queryByLabelText('Weekly archive'))).toBe(visible)
  expect(Boolean(screen.queryByLabelText(/The Stonk Week/))).toBe(visible)
})
